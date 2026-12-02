/*
 * Optional LLM-generated storylines (BYOK + hybrid/reactive).
 *
 * By default every world plays the canonical transmissions in beacons.js. When
 * the player configures a Bring-Your-Own-Key provider in Settings and creates a
 * new world with unique stories enabled, this module generates a cohesive story
 * bible, arrival transmission, and five fallback beacon drafts upfront. Then,
 * as each beacon is lit during play, a reactive call runs during the 2.4 s
 * modem handshake to tailor that beacon's transmission to what actually
 * happened on the leg (time, nights, sleeps, deaths, kills, mining) while
 * keeping every mandatory survival signpost intact.
 *
 * If offline, unconfigured, or timed out, playback falls back silently to the
 * upfront draft (or to the canonical lines), so lighting a beacon never stalls.
 */

import { SPAWN_TRANSMISSION, TRANSMISSIONS } from './beacons.js';
import { BEACON_COUNT } from './config.js';
import {
  storyApiKey, storyConfigured, storyEndpoint, storyModel, storyProvider
} from './settings.js';
import { activeWorld, registerWorldKey, worldKey } from './worlds.js';

export const STORY_PENDING_BASE = 'voxelcraft:story:pending';
registerWorldKey(STORY_PENDING_BASE);

export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
export const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';
export const DEFAULT_OPENAI_ENDPOINT = 'https://api.openai.com/v1';

const INITIAL_TIMEOUT_MS = 90000;
const REACTIVE_TIMEOUT_MS = 25000;
const TEST_TIMEOUT_MS = 25000;
const MAX_LINE_CHARS = 220;

const CREATIVE_PERSONAS = [
  'a guilt-ridden cartographer watching from a failing relay',
  'a stranded archivist speaking across a flooded century',
  'a tired maintenance AI who was never meant to care',
  'an estranged sibling holding open a narrow dimensional seam',
  'a lighthouse keeper of a dying lattice of worlds',
  'a field botanist trapped in an orbital quarantine',
  'a former smuggler paying off an old debt to this world',
  'an apprentice engineer trying to undo a mentor’s mistake'
];

const CREATIVE_MYSTERIES = [
  'this world was built as a quarantine vault whose locks are waking up',
  'the creatures at night are corrupted fragments of the old caretakers',
  'the five beacons anchor time itself against an encroaching stillness',
  'an earlier expedition lit four beacons and deliberately left the fifth dark',
  'a colony fleet is already overhead in radio silence waiting for the signal',
  'the terrain was stitched together from remembered islands after a collapse',
  'the teleport lattice was sabotaged from the transmitter’s own side'
];

const CREATIVE_TONES = [
  'warm, wry, and quietly determined',
  'urgent, haunted, and spare',
  'dryly clinical at first, gradually softening into genuine care',
  'poetic, elegiac, and hopeful',
  'conspiratorial, brisk, and faintly humorous'
];

/** Mandatory gameplay beats that every generated transmission must preserve. */
const SPAWN_REQUIREMENTS = [
  'Confirm the walker was teleported into this world and is disoriented from the jump.',
  'Explain their mission: bring all five beacons back online.',
  'Tell them the first beacon stands nearby and to find it first.',
  'Convey urgency, while keeping the deeper reason cut off or withheld for now.'
];

const BEACON_REQUIREMENTS = [
  [
    'Acknowledge beacon 1 of 5 is lit and that survival recipes have been sent to their journal.',
    'Apologize/acknowledge that they are biological flesh here: they must eat (hunger) and can be hurt.',
    'Warn that creatures are worst at night and grow stronger farther out, and urge them to fight for essence rather than hide.',
    'Direct them to beacon 2 (half a day’s walk out) and urge them to build a shelter, light torches, hang a door, and cook food before nightfall.'
  ],
  [
    'Acknowledge beacon 2 of 5 is lit and deepen the world’s mystery slightly.',
    'Advise them to farm: till soil beside water and sow seeds to grow wheat for steady food.',
    'Mention new recipes in their journal and tell them to pack up their base for another long day’s march to beacon 3.'
  ],
  [
    'Acknowledge beacon 3 of 5 is lit and that the creatures are growing fiercer.',
    'Reveal a pivotal personal or historical clue about what went wrong before.',
    'Highlight that iron gear (new recipes in the journal) will carry them farther than wood ever could.',
    'Warn that the next beacon stands at the edge of what the transmitter can see.'
  ],
  [
    'Acknowledge beacon 4 of 5 is lit — only one beacon remains, the farthest of all.',
    'Raise the emotional stakes for the final stretch.',
    'Highlight that diamond gear will cut through whatever stands between them and the final beacon.',
    'Urge them to find it and finish the mission.'
  ],
  [
    'Celebrate that all five beacons are lit and the teleport lattice is whole.',
    'Tell them the way home is open if they want to return a hero.',
    'Offer the alternative: stay, finish their base, and make the world ready for whoever comes next.',
    'End with a heartfelt thank-you in the transmitter’s own voice.'
  ]
];

/* ---------- Active story state ---------- */

let activeRecord = null;
let storyChangedListener = () => {};

/** Registers a listener called whenever the active story is updated (e.g. after a reactive beat). */
export function setStoryChangedListener(listener) {
  storyChangedListener = typeof listener === 'function' ? listener : () => {};
}

/** The active world's generated story record, or null when using the canonical story. */
export function activeStory() {
  return activeRecord ? cloneStory(activeRecord) : null;
}

/** The active story's title, or null for the canonical story. */
export function storyTitle() {
  return activeRecord ? activeRecord.title : null;
}

/** Arrival lines for the current world (generated or canonical). */
export function spawnTransmissionLines() {
  return activeRecord ? activeRecord.spawn.slice() : SPAWN_TRANSMISSION;
}

/** Beacon `index` lines for the current world (generated or canonical). */
export function beaconTransmissionLines(index) {
  if (activeRecord && activeRecord.beacons[index]) return activeRecord.beacons[index].slice();
  return TRANSMISSIONS[index] || [];
}

/** Restores a validated story record into memory, or clears to canonical if null/invalid. */
export function restoreStory(record) {
  activeRecord = validateStoryRecord(record);
  return activeRecord != null;
}

/** Resets to the canonical built-in story. */
export function clearStory() {
  activeRecord = null;
}

/** Replaces one beacon's lines in the active story (e.g. reactive host beat or co-op sync). */
export function setBeaconLines(index, lines, reactive = true) {
  if (!(index >= 0 && index < BEACON_COUNT)) return false;
  const clean = sanitizeLines(lines);
  if (!clean) return false;
  if (!activeRecord) {
    // A co-op guest without a full story record can still accept host lines.
    activeRecord = {
      v: 1,
      title: 'Shared Transmission',
      theme: '',
      bible: { transmitter: '', premise: '', mystery: '', tone: '', beats: new Array(BEACON_COUNT).fill('') },
      spawn: SPAWN_TRANSMISSION.slice(),
      beacons: TRANSMISSIONS.map((b) => b.slice()),
      reactive: new Array(BEACON_COUNT).fill(false)
    };
  }
  activeRecord.beacons[index] = clean;
  activeRecord.reactive[index] = !!reactive;
  return true;
}

/* ---------- Pending story storage (between New World creation and first save) ---------- */

export function stagePendingStory(worldId, record) {
  const valid = validateStoryRecord(record);
  if (!valid) return false;
  try {
    window.localStorage.setItem(worldKey(STORY_PENDING_BASE, worldId), JSON.stringify(valid));
    return true;
  } catch (unavailable) {
    return false;
  }
}

export function loadPendingStory(worldId = activeWorld().id) {
  try {
    const raw = window.localStorage.getItem(worldKey(STORY_PENDING_BASE, worldId));
    if (!raw) return null;
    return validateStoryRecord(JSON.parse(raw));
  } catch (unavailable) {
    return null;
  }
}

export function clearPendingStory(worldId = activeWorld().id) {
  try {
    window.localStorage.removeItem(worldKey(STORY_PENDING_BASE, worldId));
  } catch (unavailable) {}
}

/* ---------- Sanitization & validation ---------- */

function cleanText(value, maxLen) {
  if (typeof value !== 'string') return '';
  let text = value.replace(/\r?\n+/g, ' ').replace(/\s+/g, ' ').trim();
  // Strip accidental markdown bullets or surrounding quotes from LLM output.
  text = text.replace(/^[-*•]\s+/, '').replace(/^["'“”]+|["'“”]+$/g, '').trim();
  if (text.length > maxLen) text = text.slice(0, maxLen - 1).trimEnd() + '…';
  return text;
}

function sanitizeLines(raw) {
  if (!Array.isArray(raw)) return null;
  const lines = [];
  for (const item of raw) {
    const cleaned = cleanText(item, MAX_LINE_CHARS);
    if (cleaned) lines.push(cleaned);
    if (lines.length >= 6) break;
  }
  return lines.length >= 2 ? lines : null;
}

export function validateStoryRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const title = cleanText(raw.title, 64) || 'Untitled Transmission';
  const theme = cleanText(raw.theme || '', 80);
  const spawn = sanitizeLines(raw.spawn);
  if (!spawn) return null;
  const beacons = [];
  for (let i = 0; i < BEACON_COUNT; i++) {
    const entry = Array.isArray(raw.beacons) ? raw.beacons[i] : null;
    beacons.push(entry ? sanitizeLines(entry) : null);
  }
  const b = raw.bible && typeof raw.bible === 'object' ? raw.bible : {};
  const beats = [];
  for (let i = 0; i < BEACON_COUNT; i++) {
    beats.push(cleanText(Array.isArray(b.beats) ? b.beats[i] : '', 200));
  }
  const reactive = [];
  for (let i = 0; i < BEACON_COUNT; i++) {
    reactive.push(!!(Array.isArray(raw.reactive) && raw.reactive[i]));
  }
  return {
    v: 1,
    title,
    theme,
    bible: {
      transmitter: cleanText(b.transmitter || '', 200),
      premise: cleanText(b.premise || '', 260),
      mystery: cleanText(b.mystery || '', 260),
      tone: cleanText(b.tone || '', 120),
      beats
    },
    spawn,
    beacons,
    reactive
  };
}

function cloneStory(record) {
  return {
    v: record.v,
    title: record.title,
    theme: record.theme,
    bible: {
      transmitter: record.bible.transmitter,
      premise: record.bible.premise,
      mystery: record.bible.mystery,
      tone: record.bible.tone,
      beats: record.bible.beats.slice()
    },
    spawn: record.spawn.slice(),
    beacons: record.beacons.map((b) => (b ? b.slice() : null)),
    reactive: record.reactive.slice()
  };
}

/* ---------- Provider adapters (BYOK) ---------- */

function activeModelName() {
  const override = storyModel();
  if (override) return override;
  return storyProvider() === 'gemini' ? DEFAULT_GEMINI_MODEL : DEFAULT_OPENAI_MODEL;
}

function extractJsonObject(text) {
  if (typeof text !== 'string') throw new Error('Empty response from model.');
  const trimmed = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  try { return JSON.parse(trimmed); } catch (directFail) {}
  // Handle models that wrap JSON in ```json ... ``` fences.
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try { return JSON.parse(fenced[1].trim()); } catch (fenceFail) {}
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    return JSON.parse(trimmed.slice(start, end + 1));
  }
  throw new Error('Model did not return valid JSON.');
}

async function callGeminiJson(systemPrompt, userPrompt, timeoutMs) {
  const key = storyApiKey();
  if (!key) throw new Error('Gemini API key is missing.');
  const model = activeModelName();
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' +
    encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(key);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: {
          temperature: 0.9,
          responseMimeType: 'application/json'
        }
      })
    });
    if (!res.ok) {
      let detail = 'HTTP ' + res.status;
      try {
        const err = await res.json();
        if (err && err.error && err.error.message) detail = err.error.message;
      } catch (unreadable) {}
      throw new Error('Gemini error: ' + detail);
    }
    const data = await res.json();
    const text = data && data.candidates && data.candidates[0] &&
      data.candidates[0].content && data.candidates[0].content.parts &&
      data.candidates[0].content.parts.map((p) => p.text || '').join('');
    return extractJsonObject(text);
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error('Story request timed out.');
    if (err && err.name === 'TypeError' && /fetch/i.test(err.message || '')) {
      throw new Error('Blocked by network or CORS — enable CORS in LM Studio / local server settings.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function resolveOpenAiUrl(endpoint) {
  const base = (endpoint || DEFAULT_OPENAI_ENDPOINT).trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(base)) return base;
  try {
    const parsed = new URL(base);
    // A bare origin like http://192.168.x.x:1234 (LM Studio / Ollama) serves OpenAI routes under /v1.
    if (!parsed.pathname || parsed.pathname === '/') return base + '/v1/chat/completions';
  } catch (invalid) {}
  return base + '/chat/completions';
}

function extractOpenAiText(data) {
  const msg = data && data.choices && data.choices[0] && data.choices[0].message;
  if (!msg) return '';
  let content = msg.content;
  if (Array.isArray(content)) {
    content = content.map((p) => (typeof p === 'string' ? p : (p && p.text) || '')).join('');
  }
  if (typeof content === 'string' && content.trim()) return content;
  // Reasoning models on LM Studio / llama.cpp sometimes place output in reasoning_content.
  const reasoning = msg.reasoning_content || msg.reasoning;
  if (typeof reasoning === 'string' && reasoning.trim()) return reasoning;
  return '';
}

function isLocalEndpoint(url) {
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(url);
}

async function callOpenAiJson(systemPrompt, userPrompt, timeoutMs) {
  const url = resolveOpenAiUrl(storyEndpoint());
  const model = activeModelName();
  const headers = { 'Content-Type': 'application/json' };
  const key = storyApiKey();
  if (key) headers.Authorization = 'Bearer ' + key;
  // Local servers (LM Studio / Ollama / llama.cpp) and reasoning models often stall or
  // return empty content when forced into response_format: json_object.
  const tryJsonMode = !isLocalEndpoint(url);

  async function post(withResponseFormat) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const payload = {
      model,
      temperature: 0.9,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ]
    };
    if (withResponseFormat) payload.response_format = { type: 'json_object' };
    try {
      return await fetch(url, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify(payload)
      });
    } finally {
      clearTimeout(timer);
    }
  }

  try {
    let res = await post(tryJsonMode);
    let data = null;
    let text = '';

    if (res.ok) {
      data = await res.json();
      text = extractOpenAiText(data);
    }

    if (tryJsonMode && (res.status === 400 || (res.ok && !text))) {
      const retry = await post(false);
      if (retry.ok) {
        res = retry;
        data = await res.json();
        text = extractOpenAiText(data);
      } else if (res.status === 400) {
        res = retry;
      }
    }

    if (!res.ok) {
      let detail = 'HTTP ' + res.status;
      try {
        const err = await res.json();
        if (err && err.error && err.error.message) detail = err.error.message;
        else if (err && typeof err.error === 'string') detail = err.error;
      } catch (unreadable) {}
      throw new Error('API error: ' + detail);
    }
    return extractJsonObject(text);
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error('Story request timed out.');
    if (err && err.name === 'TypeError' && /fetch/i.test(err.message || '')) {
      throw new Error('Blocked by network or CORS — enable CORS in LM Studio / local server settings.');
    }
    throw err;
  }
}

async function requestJson(systemPrompt, userPrompt, timeoutMs) {
  const provider = storyProvider();
  if (provider === 'gemini') return callGeminiJson(systemPrompt, userPrompt, timeoutMs);
  if (provider === 'openai') return callOpenAiJson(systemPrompt, userPrompt, timeoutMs);
  throw new Error('Story generator is turned off.');
}

/* ---------- Prompt builders ---------- */

function pickOne(list) {
  return list[Math.floor(Math.random() * list.length)];
}

const SYSTEM_PROMPT = [
  'You are the narrative writer for VoxelVerse, a voxel survival game where the player ("the walker") is teleported into a strange wilderness and must relight five ancient beacons in order.',
  'Storytelling is delivered exclusively as short, spotty radio transmissions over a 14.4k carrier line.',
  'Style rules:',
  '- Each transmission is 4 to 5 short, punchy lines (1–2 brief sentences per line, max 160 characters each).',
  '- Write in a vivid, grounded, human voice — never generic clichés or purple prose.',
  '- Use emoji sparingly (at most 1 emoji on 1–2 emotionally weighty lines per transmission, never on every line).',
  '- Plain text only: no markdown, no bullet characters, no speaker labels like "Transmitter:".',
  '- Every transmission MUST naturally include the required gameplay signposts for its stage so the player always learns the real mechanics.',
  '- Return strictly valid JSON matching the requested schema.'
].join('\n');

function buildInitialUserPrompt({ seed, worldName, theme }) {
  const cleanTheme = cleanText(theme || '', 80);
  const creativeBlock = cleanTheme
    ? 'Player-requested theme/premise: "' + cleanTheme + '".'
    : [
      'Creative inspiration (blend or twist freely so this playthrough feels one of a kind):',
      '- Transmitter persona: ' + pickOne(CREATIVE_PERSONAS),
      '- Underlying mystery: ' + pickOne(CREATIVE_MYSTERIES),
      '- Emotional tone: ' + pickOne(CREATIVE_TONES)
    ].join('\n');

  const reqs = SPAWN_REQUIREMENTS.map((r) => '  - ' + r).join('\n');

  return [
    'Create a concise story bible and arrival transmission for a new VoxelVerse playthrough (each of the 5 beacons will be written reactively later as the player lights them).',
    'World name: "' + cleanText(worldName || 'World', 32) + '", world seed: ' + seed + '.',
    creativeBlock,
    '',
    'Required gameplay signposts that MUST appear naturally in the arrival (spawn) lines:',
    reqs,
    '',
    'Keep every field brief. Return a single JSON object with this exact shape:',
    '{',
    '  "title": "Short 2-5 word story title",',
    '  "bible": {',
    '    "transmitter": "1 short sentence describing who is speaking and their voice",',
    '    "premise": "1 short sentence on why the walker was sent here",',
    '    "mystery": "1 short sentence on the hidden truth revealed across beacons 2-5",',
    '    "tone": "3-5 words describing the emotional tone",',
    '    "beats": ["1-line Beacon 1 beat", "1-line Beacon 2 beat", "1-line Beacon 3 beat", "1-line Beacon 4 beat", "1-line Beacon 5 finale beat"]',
    '  },',
    '  "spawn": ["4 to 5 short arrival transmission lines"]',
    '}'
  ].join('\n');
}

function summarizeTelemetry(telemetry) {
  if (!telemetry) return 'No leg telemetry recorded yet.';
  const parts = [];
  if (Number.isFinite(telemetry.minutes)) parts.push('time on this leg: ' + telemetry.minutes + ' min');
  if (telemetry.nights > 0) parts.push('nights endured: ' + telemetry.nights);
  if (telemetry.sleeps > 0) parts.push('nights slept through: ' + telemetry.sleeps);
  else if (telemetry.nights >= 2) parts.push('never slept through a night');
  if (telemetry.deaths > 0) parts.push('walker deaths: ' + telemetry.deaths);
  else parts.push('zero deaths on this leg');
  if (telemetry.hostileDeaths > 0) parts.push('hostiles slain: ' + telemetry.hostileDeaths);
  if (telemetry.essence) {
    if (telemetry.essence.kills > 0) parts.push('essence from kills: ' + telemetry.essence.kills);
    if (telemetry.essence.mined > 0) parts.push('essence mined from ore: ' + telemetry.essence.mined);
    if (telemetry.essence.faded > 0) parts.push('essence lost to fading: ' + telemetry.essence.faded);
  }
  if (telemetry.difficulty) parts.push('difficulty: ' + telemetry.difficulty);
  return parts.join('; ') + '.';
}

function buildReactiveUserPrompt(record, index, telemetry) {
  const prior = ['Arrival: ' + record.spawn.join(' / ')];
  for (let i = 0; i < index; i++) {
    const prev = record.beacons[i] || TRANSMISSIONS[i];
    prior.push('Beacon ' + (i + 1) + ': ' + prev.join(' / '));
  }
  const reqs = BEACON_REQUIREMENTS[index].map((r) => '- ' + r).join('\n');

  return [
    'The walker just lit Beacon ' + (index + 1) + ' of ' + BEACON_COUNT + '. Write this transmission live, reacting naturally to how their journey went.',
    '',
    'Story bible:',
    '- Title: ' + record.title,
    '- Transmitter: ' + record.bible.transmitter,
    '- Premise: ' + record.bible.premise,
    '- Mystery: ' + record.bible.mystery,
    '- Tone: ' + record.bible.tone,
    '- Planned story beat for Beacon ' + (index + 1) + ': ' + (record.bible.beats[index] || ''),
    '',
    'Transmissions already heard (keep continuity and voice):',
    ...prior,
    '',
    'What happened on the walker’s leg to Beacon ' + (index + 1) + ':',
    summarizeTelemetry(telemetry),
    'Weave 1 or 2 subtle, in-character observations from those events (e.g. surviving without dying, enduring hard losses, braving sleepless nights, or heavy mining/hunting) without reading out raw numbers like a spreadsheet.',
    '',
    'Required gameplay signposts that MUST appear naturally in these lines:',
    reqs,
    '',
    'Return strictly JSON: { "lines": ["4 to 5 short transmission lines"] }'
  ].join('\n');
}

/* ---------- Public generation API ---------- */

/**
 * Generates a brand-new story bible, arrival transmission, and 5 fallback
 * beacon transmissions for a new world.
 */
export async function generateInitialStory({ seed, worldName, theme = '' }) {
  if (!storyConfigured()) throw new Error('Configure a story provider in Settings first.');
  const raw = await requestJson(
    SYSTEM_PROMPT,
    buildInitialUserPrompt({ seed, worldName, theme }),
    INITIAL_TIMEOUT_MS
  );
  const record = validateStoryRecord({ ...raw, theme });
  if (!record) throw new Error('The model returned an incomplete storyline. Try again.');
  return record;
}

/**
 * Generates a reactive transmission for beacon `index` using the active story
 * bible and this leg's telemetry. Always resolves to a valid array of lines,
 * falling back silently to the upfront draft (or canonical text) on any error.
 */
export async function generateReactiveBeacon(index, telemetry) {
  const fallback = beaconTransmissionLines(index);
  if (!activeRecord || !storyConfigured() || !(index >= 0 && index < BEACON_COUNT)) {
    return fallback;
  }
  try {
    const raw = await requestJson(
      SYSTEM_PROMPT,
      buildReactiveUserPrompt(activeRecord, index, telemetry),
      REACTIVE_TIMEOUT_MS
    );
    const lines = sanitizeLines(raw && raw.lines);
    if (!lines) return fallback;
    activeRecord.beacons[index] = lines;
    activeRecord.reactive[index] = true;
    storyChangedListener(index, lines);
    return lines.slice();
  } catch (err) {
    console.warn('Reactive story beat fell back to upfront draft:', err && err.message ? err.message : err);
    return fallback;
  }
}

/** Tests the configured BYOK provider with a tiny JSON ping. */
export async function testStoryConnection() {
  if (!storyConfigured()) {
    return { ok: false, error: 'Pick a provider and enter an API key (or a local endpoint).' };
  }
  try {
    const raw = await requestJson(
      'Return strictly valid JSON: {"ok": true}',
      'Reply with {"ok": true}.',
      TEST_TIMEOUT_MS
    );
    if (!raw || typeof raw !== 'object') throw new Error('Unexpected response.');
    return { ok: true, model: activeModelName() };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : 'Connection failed.' };
  }
}

/** Story status summary for the debug hook (`window.__voxelcraft.story()`). */
export function storyReport() {
  return {
    provider: storyProvider(),
    configured: storyConfigured(),
    model: activeModelName(),
    active: activeRecord ? {
      title: activeRecord.title,
      theme: activeRecord.theme,
      bible: { ...activeRecord.bible, beats: activeRecord.bible.beats.slice() },
      reactive: activeRecord.reactive.slice()
    } : null
  };
}
