/*
 * The viewer's own display preferences: things that belong to the screen in
 * front of them rather than to the world they are walking. They live in their
 * own localStorage keys, outside the save, so a new world keeps them and a
 * saved world never carries them to somebody else's browser.
 *
 * Storage can be missing or refuse a write (a private window, blocked site
 * data), and then a preference simply lasts for the session.
 */

const SETTINGS_KEY = 'voxelcraft:settings';

function storageGet(key) {
  try { return window.localStorage.getItem(key); } catch (unavailable) { return null; }
}

function storageSet(key, value) {
  try { window.localStorage.setItem(key, value); } catch (unavailable) {}
}

let showFps = storageGet(SETTINGS_KEY + ':fps') === '1';
const listeners = new Set();

/** Whether the frame-rate counter is on the HUD. Off unless asked for. */
export function fpsShown() { return showFps; }

export function setFpsShown(on) {
  showFps = !!on;
  storageSet(SETTINGS_KEY + ':fps', showFps ? '1' : '0');
  for (const listener of listeners) listener();
}

/* The walker's block position on the HUD. Off unless asked for, because the
   mission is found by the waypoint arrow, not by numbers; some players still
   want them, to plan a build or to tell a friend where they are. */
let showCoords = storageGet(SETTINGS_KEY + ':coords') === '1';

/** Whether the player's XYZ readout is on the HUD. */
export function coordsShown() { return showCoords; }

export function setCoordsShown(on) {
  showCoords = !!on;
  storageSet(SETTINGS_KEY + ':coords', showCoords ? '1' : '0');
  for (const listener of listeners) listener();
}

/* Graphics preset: 'high' enables the full Atmospheric Frontier look (coloured
   lighting, living sky & clouds, reflective water, biome palettes, swaying
   flora and subtle bloom); 'classic' reverts to the original flat shader path
   for older GPUs or side-by-side comparison. */
const storedGraphics = storageGet(SETTINGS_KEY + ':graphics');
let graphicsMode = storedGraphics === 'classic' ? 'classic' : 'high';

/** Active graphics preset: 'high' or 'classic'. */
export function graphicsQuality() { return graphicsMode; }

/** True when the enhanced visual pipeline is active. */
export function enhancedGraphics() { return graphicsMode !== 'classic'; }

export function setGraphicsQuality(mode) {
  graphicsMode = mode === 'classic' ? 'classic' : 'high';
  storageSet(SETTINGS_KEY + ':graphics', graphicsMode);
  for (const listener of listeners) listener();
}

/** Whoever paints a preference hears when one changes. */
export function onSettingsChanged(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/* The name the other players see over this player's head in co-op. It belongs
   to the person, not to any world, so it lives out here with the screen's own
   preferences. */
let coopNameValue = (storageGet(SETTINGS_KEY + ':coopName') || '').slice(0, 24);

/** The co-op display name, or '' when none was given. */
export function coopName() { return coopNameValue; }

export function setCoopName(name) {
  coopNameValue = String(name || '').trim().slice(0, 24);
  storageSet(SETTINGS_KEY + ':coopName', coopNameValue);
}

/* Gamepad stick dead zone: ignores small off-centre tilt so a worn controller
   (like an old Xbox 360 pad) stops drifting, while leaving tight controllers
   untouched. Saved per controller id once one is connected, with a fallback
   default when no physical controller is attached. */
export const DEFAULT_PAD_DEADZONE = 0.16;
export const MIN_PAD_DEADZONE = 0;
export const MAX_PAD_DEADZONE = 0.5;
const MAX_SAVED_PAD_DEADZONES = 32;

function normalizeDeadzone(value) {
  if (value === null || value === undefined || value === '') return DEFAULT_PAD_DEADZONE;
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_PAD_DEADZONE;
  return Math.round(Math.min(MAX_PAD_DEADZONE, Math.max(MIN_PAD_DEADZONE, n)) * 100) / 100;
}

function normalizePadId(padId) {
  return typeof padId === 'string' ? padId.trim().slice(0, 200) : '';
}

function readPadDeadzones() {
  const raw = storageGet(SETTINGS_KEY + ':padDeadzones');
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out = {};
    let count = 0;
    for (const [id, value] of Object.entries(parsed)) {
      const key = normalizePadId(id);
      if (!key) continue;
      if (value === null || value === undefined || value === '') continue;
      const n = Number(value);
      if (!Number.isFinite(n)) continue;
      out[key] = normalizeDeadzone(n);
      if (++count >= MAX_SAVED_PAD_DEADZONES) break;
    }
    return out;
  } catch (bad) {
    return {};
  }
}

const storedPadDeadzone = storageGet(SETTINGS_KEY + ':padDeadzone');
let defaultPadDeadzone = storedPadDeadzone === null
  ? DEFAULT_PAD_DEADZONE
  : normalizeDeadzone(storedPadDeadzone);
const padDeadzones = readPadDeadzones();

/** Stick dead zone (0..0.5) for this controller id, or the fallback default. */
export function padDeadzone(padId = '') {
  const key = normalizePadId(padId);
  if (key && Object.prototype.hasOwnProperty.call(padDeadzones, key)) {
    return padDeadzones[key];
  }
  return defaultPadDeadzone;
}

/** Saves a stick dead zone (0..0.5) for `padId`, or as the fallback default when empty. */
export function setPadDeadzone(value, padId = '') {
  const next = normalizeDeadzone(value);
  const key = normalizePadId(padId);
  if (key) {
    if (next === defaultPadDeadzone && defaultPadDeadzone === DEFAULT_PAD_DEADZONE) {
      delete padDeadzones[key];
    } else {
      padDeadzones[key] = next;
      const keys = Object.keys(padDeadzones);
      while (keys.length > MAX_SAVED_PAD_DEADZONES) delete padDeadzones[keys.shift()];
    }
    storageSet(SETTINGS_KEY + ':padDeadzones', JSON.stringify(padDeadzones));
  } else {
    defaultPadDeadzone = next;
    storageSet(SETTINGS_KEY + ':padDeadzone', String(defaultPadDeadzone));
  }
  for (const listener of listeners) listener();
  return next;
}

/* Camera assist, for a pad player who finds the right stick hard to work
   while steering: the view follows the walk and levels its tilt (see
   src/camera-assist.js). It belongs to the person holding the pad, not to the
   world, so it lives here. Off unless asked for. */
let cameraAssistOn = storageGet(SETTINGS_KEY + ':cameraAssist') === '1';

/** Whether the camera assist turns the view for the pad. */
export function cameraAssist() { return cameraAssistOn; }

export function setCameraAssist(on) {
  cameraAssistOn = !!on;
  storageSet(SETTINGS_KEY + ':cameraAssist', cameraAssistOn ? '1' : '0');
  for (const listener of listeners) listener();
}

/* Lock-on assist: the view leaning onto a hostile close ahead, so a swing
   lands without fine aiming. It used to come with the camera assist and is now
   its own switch, either one working without the other; a browser that never
   set it starts where its camera assist stands, so turning the two apart
   takes nothing away from anyone who had the camera assist on. */
const storedLockOn = storageGet(SETTINGS_KEY + ':lockOnAssist');
let lockOnAssistOn = storedLockOn === null ? cameraAssistOn : storedLockOn === '1';

/** Whether the pad's view leans onto a hostile close ahead. */
export function lockOnAssist() { return lockOnAssistOn; }

export function setLockOnAssist(on) {
  lockOnAssistOn = !!on;
  storageSet(SETTINGS_KEY + ':lockOnAssist', lockOnAssistOn ? '1' : '0');
  for (const listener of listeners) listener();
}

/* Auto-jump: walking into a ledge a jump would clear jumps it, so a climb up
   a hillside needs no jump button. It is a matter of taste and of the hands
   on the controls, not of the world, so it lives here. Off unless asked for:
   a jump nobody pressed is a surprise to anyone who never chose it. */
let autoJumpOn = storageGet(SETTINGS_KEY + ':autoJump') === '1';

/** Whether pushing into a ledge a jump would clear jumps it. */
export function autoJump() { return autoJumpOn; }

export function setAutoJump(on) {
  autoJumpOn = !!on;
  storageSet(SETTINGS_KEY + ':autoJump', autoJumpOn ? '1' : '0');
  for (const listener of listeners) listener();
}

/* Story generator (BYOK): which LLM provider writes unique storylines for new
   worlds, and the credentials it talks to. Keys and endpoints belong strictly
   to this browser, never to any world save or co-op room. */
const STORY_PROVIDERS = new Set(['off', 'gemini', 'openai']);
const storedStoryProvider = storageGet(SETTINGS_KEY + ':storyProvider');
let storyProviderValue = STORY_PROVIDERS.has(storedStoryProvider) ? storedStoryProvider : 'off';
let storyApiKeyValue = (storageGet(SETTINGS_KEY + ':storyApiKey') || '').trim();
let storyModelValue = (storageGet(SETTINGS_KEY + ':storyModel') || '').trim().slice(0, 80);
let storyEndpointValue = (storageGet(SETTINGS_KEY + ':storyEndpoint') || '').trim().slice(0, 200);

/** Active story generator provider: 'off', 'gemini', or 'openai'. */
export function storyProvider() { return storyProviderValue; }

export function setStoryProvider(provider) {
  storyProviderValue = STORY_PROVIDERS.has(provider) ? provider : 'off';
  storageSet(SETTINGS_KEY + ':storyProvider', storyProviderValue);
  for (const listener of listeners) listener();
}

/** Browser-local API key for the selected story provider, or ''. */
export function storyApiKey() { return storyApiKeyValue; }

export function setStoryApiKey(key) {
  storyApiKeyValue = String(key == null ? '' : key).trim();
  storageSet(SETTINGS_KEY + ':storyApiKey', storyApiKeyValue);
  for (const listener of listeners) listener();
}

/** Optional model override, or '' to use the provider's default model. */
export function storyModel() { return storyModelValue; }

export function setStoryModel(model) {
  storyModelValue = String(model == null ? '' : model).trim().slice(0, 80);
  storageSet(SETTINGS_KEY + ':storyModel', storyModelValue);
  for (const listener of listeners) listener();
}

/** Optional base URL for OpenAI-compatible endpoints (e.g. OpenRouter, Ollama). */
export function storyEndpoint() { return storyEndpointValue; }

export function setStoryEndpoint(url) {
  storyEndpointValue = String(url == null ? '' : url).trim().slice(0, 200);
  storageSet(SETTINGS_KEY + ':storyEndpoint', storyEndpointValue);
  for (const listener of listeners) listener();
}

/** Whether a story provider is enabled and ready to call. Custom OpenAI-compatible endpoints (localhost, LAN, LM Studio, Ollama) need no key. */
export function storyConfigured() {
  if (storyProviderValue === 'off') return false;
  if (storyApiKeyValue.length > 0) return true;
  if (storyProviderValue === 'openai' && /^https?:\/\/[^/\s]+/i.test(storyEndpointValue)) {
    return true;
  }
  return false;
}
