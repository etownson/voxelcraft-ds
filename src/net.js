/*
 * The wire between browsers: who else is in this co-op room, which of them is
 * the host, and a way to hand any of them a small typed message. Nothing here
 * knows what a block or a zombie is. The co-op layer above names the message
 * types and decides what they mean; this file only carries them.
 *
 * Every player holds one WebSocket to the game's own relay, a Cloudflare
 * Durable Object per room code (`coop-server/`). The relay passes each message
 * to the peers it names and knows nothing else about the game, so the host's
 * tab still owns the world. A single-player session never opens the socket.
 * When the socket drops, it is opened again by itself, a little later each
 * time, and the room carries on.
 *
 * A room is a short code. The player who opens it is the host: their tab owns
 * the world. Everyone else is a guest.
 */

/** Bumped whenever a message changes shape, so mismatched builds refuse each other. */
export const NET_PROTOCOL = 5;

/** The game's relay. `?relay=ws://localhost:8787` points a test page at `wrangler dev`. */
const RELAY_URL = (() => {
  try {
    const wanted = new URLSearchParams(window.location.search).get('relay');
    if (wanted && /^wss?:\/\//.test(wanted)) return wanted.replace(/\/+$/, '');
  } catch (unavailable) {}
  return 'wss://voxelverse-coop.arturopius.workers.dev';
})();

/** Unambiguous letters and digits, so a code read aloud survives the trip. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;

/** How long the relay may take to say welcome before the attempt counts as failed. */
const WELCOME_MS = 10000;
/** Waits before each reconnect, in order; the last one repeats. */
const RECONNECT_MS = [1000, 2000, 4000, 8000, 15000];
/** A message longer than this travels in parts, so no frame nears the relay's limit. */
const PART_CHARS = 200 * 1024;
/** Close codes the relay sends. */
const ROOM_FULL = 4001;
const TOO_MUCH = 4002;
/** A closing tab, as opposed to a dropped line. */
const LEAVING = 1000;

const HOST_LEFT = 'The host left the game. Their world comes back when they do.';
const UNREACHABLE = 'Couldn’t reach the co-op server. Are you online?';
const RECONNECTING = 'Lost the connection to the co-op server. Reconnecting…';
const OTHER_BUILD = 'Someone in this room is on a different version of the game. Everyone should reload the page.';

const state = {
  mode: 'off', // 'off' | 'connecting' | 'host' | 'guest'
  role: null, // what this tab asked to be, kept across reconnects
  code: null,
  ws: null,
  selfId: null,
  hostId: null,
  name: 'Player',
  error: null,
  retries: 0,
  retryTimer: 0
};

/** peerId → { id, name, role, joinedAt } for every peer that has said hello. */
export const peers = new Map();

/** `${from}:${id}` → { n, parts } for a long message still arriving. */
const incoming = new Map();
let nextLongId = 1;

const handlers = new Map();
const peerListeners = new Set();
const statusListeners = new Set();

export function netMode() { return state.mode; }
export function inRoom() { return state.mode === 'host' || state.mode === 'guest'; }
export function isHost() { return state.mode === 'host'; }
export function isGuest() { return state.mode === 'guest'; }
export function roomCode() { return state.code; }
export function selfId() { return state.selfId; }
export function hostId() { return state.mode === 'host' ? state.selfId : state.hostId; }
export function netError() { return state.error; }
export function selfName() { return state.name; }

/** A fresh room code. */
export function makeRoomCode() {
  let code = '';
  const bytes = new Uint8Array(ROOM_CODE_LENGTH);
  crypto.getRandomValues(bytes);
  for (const byte of bytes) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  return code;
}

/** What a typed or pasted code means, or null when it cannot be one. */
export function normalizeRoomCode(text) {
  const code = String(text || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== ROOM_CODE_LENGTH) return null;
  for (const ch of code) if (!CODE_ALPHABET.includes(ch)) return null;
  return code;
}

/** `handler(data, peerId)` for every message of this type. One handler per type. */
export function onMessage(type, handler) { handlers.set(type, handler); }

/** `listener(kind, peer)` when a peer says hello ('join') or goes ('leave'). */
export function onPeers(listener) { peerListeners.add(listener); }

/** `listener()` whenever the mode, the code or the error changes. */
export function onNetStatus(listener) { statusListeners.add(listener); }

function announceStatus() {
  for (const listener of statusListeners) listener();
}

function announcePeer(kind, peer) {
  for (const listener of peerListeners) listener(kind, peer);
}

function sendFrame(to, m) {
  const ws = state.ws;
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  const text = JSON.stringify(to == null ? { m } : { to, m });
  if (text.length <= PART_CHARS) {
    ws.send(text);
    return;
  }
  // Too long for one frame (in practice only the world a guest asks for):
  // the message's own text goes in numbered parts and is put back together.
  const whole = JSON.stringify(m);
  const id = nextLongId++;
  const n = Math.ceil(whole.length / PART_CHARS);
  for (let i = 0; i < n; i++) {
    const part = { t: '_part', d: { id, i, n, s: whole.slice(i * PART_CHARS, (i + 1) * PART_CHARS) } };
    ws.send(JSON.stringify(to == null ? { m: part } : { to, m: part }));
  }
}

/**
 * Hands `data` to one peer, a list of them, or everyone (target omitted).
 * Quietly does nothing outside a room, so callers never have to ask first.
 */
export function send(type, data, target = null) {
  if (!state.ws) return;
  if (target != null && Array.isArray(target) && target.length === 0) return;
  sendFrame(target, { t: type, d: data });
}

/** Sends to the host only; on the host it does nothing. */
export function sendToHost(type, data) {
  if (state.mode !== 'guest' || !state.hostId) return;
  send(type, data, state.hostId);
}

/** Forgets every peer, as if each had left: the socket they came through is gone. */
function forgetPeers() {
  const gone = [...peers.values()];
  peers.clear();
  incoming.clear();
  for (const peer of gone) announcePeer('leave', peer);
}

async function openRoom(code, role, name) {
  if (state.ws || state.mode !== 'off') await leaveRoom();
  state.mode = 'connecting';
  state.role = role;
  state.code = code;
  state.name = name || 'Player';
  state.error = null;
  state.hostId = null;
  state.retries = 0;
  announceStatus();
  try {
    await connect();
  } catch (err) {
    if (state.code === code) {
      const reason = state.error || UNREACHABLE;
      await leaveRoom();
      fail(reason);
    }
    throw err;
  }
}

/**
 * Opens the socket for the room in `state` and resolves on the relay's
 * welcome. Every later drop schedules the next attempt by itself.
 */
function connect() {
  return new Promise((resolve, reject) => {
    let ws;
    try {
      ws = new WebSocket(RELAY_URL + '/room/' + state.code);
    } catch (err) {
      reject(err);
      return;
    }
    state.ws = ws;
    let welcomed = false;
    const timer = setTimeout(() => {
      if (welcomed) return;
      // Given up on: this socket's own close must not count for the room.
      ws.onclose = null;
      if (state.ws === ws) state.ws = null;
      try { ws.close(LEAVING); } catch (err) {}
      reject(new Error('timeout'));
    }, WELCOME_MS);

    ws.onmessage = (event) => {
      let frame;
      try {
        frame = JSON.parse(event.data);
      } catch (err) {
        return;
      }
      if (!frame || typeof frame !== 'object') return;
      if (frame.k === 'welcome') {
        welcomed = true;
        clearTimeout(timer);
        welcome(frame);
        resolve();
      } else if (frame.k === 'join') {
        send('hello', helloPayload(), frame.id);
      } else if (frame.k === 'leave') {
        peerLeft(frame.id);
      } else if (frame.k === 'msg') {
        receive(frame.m, frame.from);
      }
    };

    ws.onclose = (event) => {
      clearTimeout(timer);
      if (state.ws !== ws) return; // an old socket, already replaced or left
      state.ws = null;
      // Every peer comes back with a hello once the socket is open again.
      if (state.role === 'guest') state.hostId = null;
      forgetPeers();
      if (event.code === ROOM_FULL) {
        state.error = 'That room is full (4 players).';
      } else if (event.code === TOO_MUCH) {
        console.warn('Co-op: the relay dropped this tab for sending too much', event.reason);
      }
      if (!welcomed) {
        reject(new Error(event.code === ROOM_FULL ? 'room-full' : 'closed'));
        return;
      }
      if (event.code === ROOM_FULL) {
        leaveRoom().then(() => fail('That room is full (4 players).'));
        return;
      }
      reconnectLater();
    };
  });
}

function welcome(frame) {
  state.selfId = frame.self;
  state.mode = state.role;
  state.retries = 0;
  if (state.error === RECONNECTING) state.error = null;
  announceStatus();
  for (const id of frame.peers || []) send('hello', helloPayload(), id);
}

function reconnectLater() {
  state.error = RECONNECTING;
  announceStatus();
  const wait = RECONNECT_MS[Math.min(state.retries, RECONNECT_MS.length - 1)];
  state.retries++;
  clearTimeout(state.retryTimer);
  state.retryTimer = setTimeout(() => {
    if (state.mode === 'off' || state.ws) return;
    connect().catch((err) => {
      if (state.mode === 'off' || state.ws) return;
      if (err && err.message === 'room-full') {
        // Somebody took this tab's place while it was away.
        leaveRoom().then(() => fail('That room is full (4 players).'));
        return;
      }
      // A failed attempt's close only asks for the next one after a welcome;
      // before it, ask here.
      reconnectLater();
    });
  }, wait);
}

function receive(message, from) {
  if (!message || typeof message !== 'object') return;
  if (message.t === '_part') return receivePart(message.d, from);
  if (message.t === 'hello') return receiveHello(message.d, from);
  if (!peers.has(from)) return; // nobody who has not said hello is listened to
  const handler = handlers.get(message.t);
  if (handler) {
    try {
      handler(message.d, from);
    } catch (err) {
      console.warn('Co-op: handling ' + message.t + ' failed', err);
    }
  }
}

function receivePart(part, from) {
  if (!part || !Number.isInteger(part.n) || !Number.isInteger(part.i) || typeof part.s !== 'string') return;
  const key = from + ':' + part.id;
  let entry = incoming.get(key);
  if (!entry) {
    entry = { n: part.n, parts: new Array(part.n), have: 0 };
    incoming.set(key, entry);
  }
  if (part.i < 0 || part.i >= entry.n || entry.parts[part.i] != null) return;
  entry.parts[part.i] = part.s;
  if (++entry.have < entry.n) return;
  incoming.delete(key);
  let whole;
  try {
    whole = JSON.parse(entry.parts.join(''));
  } catch (err) {
    console.warn('Co-op: a long message arrived broken', err);
    return;
  }
  receive(whole, from);
}

function peerLeft(peerId) {
  const peer = peers.get(peerId);
  peers.delete(peerId);
  for (const key of incoming.keys()) if (key.startsWith(peerId + ':')) incoming.delete(key);
  if (peer) announcePeer('leave', peer);
  if (peerId === state.hostId && state.mode === 'guest') {
    state.hostId = null;
    fail(HOST_LEFT);
  }
}

function helloPayload() {
  return { v: NET_PROTOCOL, role: state.role === 'host' ? 'host' : 'guest', name: state.name };
}

function receiveHello(hello, from) {
  if (!hello || hello.v !== NET_PROTOCOL) {
    console.warn('Co-op: ignoring a peer on another version of the game');
    fail(OTHER_BUILD);
    return;
  }
  const role = hello.role === 'host' ? 'host' : 'guest';
  if (role === 'host' && state.role === 'host') {
    // Two hosts in one room means two worlds; the one who was there first keeps it.
    console.warn('Co-op: a second host tried to open this room');
    return;
  }
  const known = peers.has(from);
  const peer = { id: from, name: String(hello.name || 'Player').slice(0, 24), role, joinedAt: Date.now() };
  peers.set(from, peer);
  if (role === 'host') {
    state.hostId = from;
    // A host who reloaded is a host who came back.
    if (state.error === HOST_LEFT) {
      state.error = null;
      announceStatus();
    }
  }
  if (!known) {
    // Hellos cross in the air; whoever has not had ours yet gets it now.
    send('hello', helloPayload(), from);
    announcePeer('join', peer);
  }
}

function fail(message) {
  state.error = message;
  announceStatus();
}

/** Opens a room as its host. Resolves once the relay has let this tab in. */
export function hostRoom(code, name) {
  return openRoom(code, 'host', name);
}

/** Joins a room as a guest. Resolves once the room is open; the host may not have answered yet. */
export function joinRoom(code, name) {
  return openRoom(code, 'guest', name);
}

/** Resolves with the host's peer id once their hello arrives, or rejects after `ms`. */
export function waitForHost(ms = 25000) {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const tick = () => {
      if (state.hostId) return resolve(state.hostId);
      if (state.mode === 'off') return reject(new Error('left'));
      if (performance.now() - started > ms) return reject(new Error('timeout'));
      setTimeout(tick, 100);
    };
    tick();
  });
}

/**
 * Closes the socket at once, for a page that is going away: the relay tells
 * the others straight off, so a reload never leaves a ghost in the room.
 */
export function leaveRoomNow() {
  clearTimeout(state.retryTimer);
  const ws = state.ws;
  state.ws = null;
  if (ws) {
    try { ws.close(LEAVING, 'leaving'); } catch (err) {}
  }
}

/** Opens the socket again after `leaveRoomNow`, for a page the browser brought back from its cache. */
export function resumeRoom() {
  if (state.mode === 'off' || state.ws) return;
  state.retries = 0;
  reconnectLater();
}

/** Leaves the room, if there is one. */
export async function leaveRoom() {
  leaveRoomNow();
  state.mode = 'off';
  state.role = null;
  state.hostId = null;
  state.code = null;
  state.selfId = null;
  forgetPeers();
  announceStatus();
}

/** Everything the debug surface may say about the wire. */
export function netReport() {
  return {
    mode: state.mode,
    code: state.code,
    self: state.selfId,
    host: hostId(),
    name: state.name,
    error: state.error,
    relay: RELAY_URL,
    socket: state.ws ? ['connecting', 'open', 'closing', 'closed'][state.ws.readyState] : 'none',
    peers: [...peers.values()].map((p) => ({ id: p.id, name: p.name, role: p.role }))
  };
}
