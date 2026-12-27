/*
 * The co-op relay: one Durable Object per room code, holding up to four
 * WebSockets and passing each player's messages to the others. It knows rooms,
 * peer ids and who a frame is for, and nothing about the game: the host's
 * browser still owns the world, and `src/net.js` in the game says what a
 * message means.
 *
 * Wire, as JSON text frames:
 *   server → client  {k:'welcome', self, peers:[id]}   once, on connect
 *                    {k:'join', id} / {k:'leave', id}   others coming and going
 *                    {k:'msg', from, m}                  a message for this peer
 *   client → server  {to?, m}                            `to` an id or a list of
 *                                                        them; absent, everyone else
 * A full room closes the new socket with 4001.
 *
 * Deploy from this folder with `npx wrangler@latest deploy`; try it locally with
 * `npx wrangler@latest dev` (port 8787).
 */
import { DurableObject } from 'cloudflare:workers';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 6;
const MAX_PLAYERS = 4;
/** The game splits anything bigger into parts well under this. */
const MAX_FRAME_CHARS = 512 * 1024;
/** Twelve poses and ten mob lists a second leave plenty of room under this. */
const MAX_FRAMES_PER_SECOND = 200;
const ROOM_FULL = 4001;
const TOO_MUCH = 4002;

const ALLOWED_ORIGINS = new Set([
  'https://etownson.github.io',
  'https://voxelverse.lamest.games'
]);
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

function originAllowed(origin) {
  return Boolean(origin) && (ALLOWED_ORIGINS.has(origin) || LOCAL_ORIGIN.test(origin));
}

function validCode(code) {
  if (code.length !== ROOM_CODE_LENGTH) return false;
  for (const ch of code) if (!CODE_ALPHABET.includes(ch)) return false;
  return true;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const match = /^\/room\/([A-Z0-9]+)$/.exec(url.pathname);
    if (!match || !validCode(match[1])) return new Response('Not found', { status: 404 });
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected a WebSocket', { status: 426 });
    }
    if (!originAllowed(request.headers.get('Origin'))) {
      return new Response('Forbidden', { status: 403 });
    }
    const room = env.ROOMS.get(env.ROOMS.idFromName(match[1]));
    return room.fetch(request);
  }
};

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // Pings answered without waking the room, so a quiet room can hibernate.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    // Frame counts per socket; lost on hibernation, which only forgives a burst.
    this.rates = new Map();
  }

  /** Every open socket with its peer id. */
  members() {
    const out = [];
    for (const ws of this.ctx.getWebSockets()) {
      const tag = ws.deserializeAttachment();
      if (tag && tag.id && !tag.left) out.push({ ws, id: tag.id });
    }
    return out;
  }

  async fetch() {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const members = this.members();

    if (members.length >= MAX_PLAYERS) {
      server.accept();
      server.close(ROOM_FULL, 'room-full');
      return new Response(null, { status: 101, webSocket: client });
    }

    const id = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ id });
    server.send(JSON.stringify({ k: 'welcome', self: id, peers: members.map((m) => m.id) }));
    const joined = JSON.stringify({ k: 'join', id });
    for (const m of members) safeSend(m.ws, joined);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, text) {
    const tag = ws.deserializeAttachment();
    if (!tag || !tag.id) return;
    if (typeof text !== 'string' || text.length > MAX_FRAME_CHARS) {
      return this.drop(ws, TOO_MUCH, 'frame-too-large');
    }
    const now = Date.now();
    const rate = this.rates.get(tag.id);
    if (!rate || now - rate.since >= 1000) {
      this.rates.set(tag.id, { since: now, count: 1 });
    } else if (++rate.count > MAX_FRAMES_PER_SECOND) {
      return this.drop(ws, TOO_MUCH, 'too-many-frames');
    }

    let frame;
    try {
      frame = JSON.parse(text);
    } catch (err) {
      return;
    }
    if (!frame || typeof frame !== 'object' || !('m' in frame)) return;
    const targets = frame.to == null ? null : new Set([].concat(frame.to));
    const out = JSON.stringify({ k: 'msg', from: tag.id, m: frame.m });
    for (const m of this.members()) {
      if (m.ws === ws) continue;
      if (targets && !targets.has(m.id)) continue;
      safeSend(m.ws, out);
    }
  }

  async webSocketClose(ws, code) {
    this.gone(ws, code);
  }

  async webSocketError(ws) {
    this.gone(ws, 1011);
  }

  drop(ws, code, reason) {
    try { ws.close(code, reason); } catch (err) {}
    this.gone(ws, code);
  }

  gone(ws, code) {
    const tag = ws.deserializeAttachment();
    // Answer the close (only 1000 and the 3000s and 4000s may be sent back) and
    // forget the peer once.
    try { ws.close(code >= 3000 && code < 5000 ? code : 1000); } catch (err) {}
    if (!tag || !tag.id || tag.left) return;
    ws.serializeAttachment({ id: tag.id, left: true });
    this.rates.delete(tag.id);
    const left = JSON.stringify({ k: 'leave', id: tag.id });
    for (const m of this.members()) if (m.ws !== ws) safeSend(m.ws, left);
  }
}

function safeSend(ws, text) {
  try {
    ws.send(text);
  } catch (err) {}
}
