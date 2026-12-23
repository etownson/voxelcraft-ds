/*
 * The mission's bones: spawn point 0 (SP0), the five beacon monuments that
 * stand between SP0 and the far edge of the world, and the progress of lighting
 * them one by one.
 *
 * SP0 is the column the walker first touched down on, and everything the design
 * measures is measured from it: where the monuments stand, what essence each
 * one wants, and how mean the enemies out that way have gotten. Because the
 * world streams in and out of memory, the monuments cannot be placed by
 * walking over to a spot and building: their positions are a pure function of
 * the seed and SP0 — the same kind of answer world generation gives — and they
 * are laid down as stored edits, the very ones the save keeps, so every chunk
 * that ever regenerates puts them back exactly where they were planted. The
 * search for a column refuses water, cliffs, trees and cave mouths, which is
 * what the design means by positions that "make sense".
 *
 * Lighting is this layer's whole verb. A right-click on a dark monument asks
 * the essence purse for the beacon's price — about thirty kills' worth on
 * the ground of the beacon before it —
 * and pays it: the block swaps to its lit id, a beam rises off it into the
 * sky, the recipes of the next transmission land in the journal, and the page
 * is handed the transmission's words and the next beacon's price. The
 * order is the mission: beacon 2 will not answer until beacon 1 runs.
 */

import * as THREE from 'three';
import { BLOCKS } from './blocks.js';
import { markWorldDirty, world } from './chunks.js';
import { setRecipesTransmitted } from './crafting.js';
import {
  B, BEACON_COLORS, BEACON_COUNT, BEACON_ESSENCE_PER_BLOCK, BEACON_KILLS_TO_LIGHT,
  BEACON_OUTWARD_BEARING, DIFFICULTY_ESSENCE_SCALE, HOSTILE_ESSENCE_AVERAGE,
  BEACON_TARGET_HOPS, CHUNK_SIZE,
  BEACON_DIFFICULTY, DIFFICULTY_MAX, DIFFICULTY_Y_STEP, SEA_LEVEL, WORLD_HEIGHT,
  WORLD_SEED, blockIndex, clamp
} from './config.js';
import { essenceCount, spendEssence } from './essence.js';
import { spawnBurstParticles } from './fx.js';
import { hash3i, mulberry32 } from './noise.js';
import { scene } from './render.js';
import { say } from './say.js';
import { caveCarvesAt, sampleColumn, treeAt } from './worldgen.js';
import { playBeaconSound } from './audio.js';

/**
 * The bubble that meets the walker at SP0, before any beacon has been found:
 * the mission, told spotty, because the line is bad rather than the sender.
 *
 * The sender's feelings are spelled with emoji, sparingly: one per line at
 * most, on the words that carry the weight — the apology, the promise, the
 * thanks. They are picked from the astral planes (each one two halves of a
 * character in a JavaScript string), and `hud.js` types them a cluster at a
 * time so they land whole rather than as the boxes an emoji split down the
 * middle makes. The line noise never touches them either: it swaps letters
 * inside runs of A-Z only.
 */
export const SPAWN_TRANSMISSION = [
  'Can you hear me? 📡 The teleport held. Good.',
  'You are disoriented. That is the teleport. It fades. Listen instead.',
  'You were sent here to bring the beacons back online. All of them.',
  'One stands near where you fell. Find it. That is the first step.',
  'This is urgent. I cannot say why. Go.'
];

/**
 * What each activation carries over the air, one block per beacon, in the
 * order the design writes the transmissions down. The story arrives spotty;
 * the essentials do not. `transmissions.js` keeps the same words whole for the
 * journal's second page, which is why these are the mission's own record and
 * not the panel's.
 */
export const TRANSMISSIONS = [
  [
    'You lit it. 💠 The grid stirs. I have recipes queued — they are in your journal now.',
    'I am sorry. 💔 You are flesh in that world: it will want feeding, and it can be hurt.',
    'The creatures are worst after dark and grow stronger the further you venture. Do not hide from them. Essence is what they pay.',
    'Find the second beacon. It is half a day\'s walk out, so you will sleep on the road. Build a shelter there before you light it. Promise me. 🤝',
    'And watch the sun. 🌙 Before it sets, have torches lit, a door hung and something cooked to eat. Night comes faster than you think.'
  ],
  [
    'Two of five. 🌄 The world is waking past this valley.',
    'The chaos you see has a history. It was made, not born. More of it once you are ready.',
    'You will want to farm: sow seeds on tilled soil beside water, and the wheat will rise.',
    'More recipes are in the journal. The next beacon is another long day out. Pack the base and bring it. Be brave. 💪'
  ],
  [
    'Three. The far grid hums now, and the creatures with it.',
    'Where I come from, this was the part that went wrong. We are out of second chances. 🕯',
    'Iron will carry you farther than wood ever did. More is in the journal.',
    'The next beacon stands at the edge of everything I can see for you.'
  ],
  [
    'Four! One left, and it is the farthest. Listen.',
    'This time will be different for this world. I have staked everything on it.',
    'Diamond cuts whatever the last valley holds between you and the finish. 💎',
    'Find it. Finish it. 🔥'
  ],
  [
    'Five! All five! 🎉🎉🎉🎉!',
    'The teleport lattice is whole. You can go home a hero, and the way stays open.',
    'Or stay. Finish the base. Make it ready for the colonizers behind you. 🏠',
    'Whatever you choose: thank you. 🙏'
  ]
];

/* ---------- SP0 and the five columns ---------- */

/* The column the walker landed on, and the monuments measured from it. Both
   are set once at bootstrap — from the save when there is one, from the chosen
   spawn when there is not — and the save keeps them, because a world whose
   SP0 moves is a different world. */
let spawnPoint0 = { x: 0, z: 0 };
let sites = null;
/* The difficulty ramp's knots, [distance from SP0, difficulty], SP0 first and
   then one per monument. Built with the sites, from where they really stand. */
let knots = null;
let beaconsActivated = 0;

/** The mission readout's place on the page, painted through this at bootstrap. */
let paintMission = () => {};

/** The page says where the beacon readout is drawn. */
export function setBeaconPainter(paint) { paintMission = paint; }

/* A transmission is a block of lines (or a promise of one), not a single toast.
   Whoever shows the page takes the whole message at bootstrap; until then the
   words are said a line at a time, which still carries them. */
let deliverTransmission = (lines) => {
  if (Array.isArray(lines)) { for (const line of lines) say(line); }
};

/** The page says how a transmission is delivered. */
export function setTransmissionDeliverer(deliver) { deliverTransmission = deliver; }

/* Which lines beacon `index` speaks. Defaults to the canonical TRANSMISSIONS
   table; the story layer can register a resolver that returns generated or
   reactive lines (or a promise of them). */
let resolveTransmission = (index) => TRANSMISSIONS[index];

/** The page says where beacon `index`'s transmission lines come from. */
export function setTransmissionResolver(resolve) {
  resolveTransmission = typeof resolve === 'function' ? resolve : ((index) => TRANSMISSIONS[index]);
}

/* Who hears that a beacon was lit here, by the walker in this browser. Co-op
   passes it on, so every player's mission moves together. */
let beaconLit = () => {};
export function setBeaconLitListener(listener) { beaconLit = listener; }

/* Who may light a monument in this browser. Co-op says a guest may not: the
   mission is the host's world's, so the host lights each beacon and every
   player hears the transmission. The gate answers null to let the walker try,
   or the line to say instead. Without one, anyone may. */
let beaconRefusal = () => null;
export function setBeaconGate(gate) { beaconRefusal = gate; }

/** Whether a column can hold a monument: dry, flat, treeless and cave-tight. */
function monumentGround(x, z) {
  const column = sampleColumn(x, z);
  if (column.height <= SEA_LEVEL + 1) return null;
  if (column.height > WORLD_HEIGHT - 16) return null;

  // A shallow step in the ground is fine; a shelf the platform overhangs is not.
  for (let dz = -2; dz <= 2; dz++) {
    for (let dx = -2; dx <= 2; dx++) {
      if (Math.abs(sampleColumn(x + dx, z + dz).height - column.height) > 2) return null;
    }
  }
  // Canopies would swallow the monument, and cave mouths leave the platform
  // standing over a hole.
  for (let dz = -3; dz <= 3; dz++) {
    for (let dx = -3; dx <= 3; dx++) {
      if (treeAt(x + dx, z + dz)) return null;
    }
  }
  for (let y = column.height - 4; y <= column.height; y++) {
    if (caveCarvesAt(x, y, z)) return null;
  }
  return column;
}

/**
 * One monument column per beacon, a pure function of the seed, SP0 and the
 * beacon number. The mission is a chain of legs: beacon 1 stands its hop from
 * SP0, and each monument after it stands its hop from the one before. The
 * bearing starts at random and swings no more than BEACON_OUTWARD_BEARING off
 * the direction the chain is already heading, so the line of monuments runs
 * outward instead of curling back over ground the walker has worked.
 */
function chooseMonumentColumns() {
  const chosen = [];
  let from = { x: spawnPoint0.x, z: spawnPoint0.z };
  let bearing = null;

  for (let index = 0; index < BEACON_COUNT; index++) {
    const rand = mulberry32(hash3i(
      spawnPoint0.x, index, spawnPoint0.z, (WORLD_SEED ^ 0xBEA90001) >>> 0
    ));
    const hop = BEACON_TARGET_HOPS[index];
    const jitter = (rand() - 0.5) * BEACON_OUTWARD_BEARING * 2;
    if (bearing === null) bearing = rand() * Math.PI * 2;
    const base = bearing + jitter;

    let placed = null;
    // Walk the rings out from the leg's length: one step nearer, one farther,
    // and so on, six blocks at a time, sampling each ring every quarter turn or
    // so. The samples drift by the ring number so a ring the ground refuses
    // does not keep offering the same four columns.
    for (let ring = 0; ring < 28 && !placed; ring++) {
      const radius = hop + (ring % 2 === 0 ? -1 : 1) * Math.ceil(ring / 2) * 6;
      if (radius < 12) continue;
      const samples = Math.max(12, Math.round(radius / 3));
      for (let i = 0; i < samples && !placed; i++) {
        const angle = base + (i / samples) * Math.PI * 2 + ring * 0.7;
        const x = Math.round(from.x + Math.cos(angle) * radius);
        const z = Math.round(from.z + Math.sin(angle) * radius);
        const ground = monumentGround(x, z);
        if (!ground) continue;
        placed = monumentColumn(index, from, x, z, ground.height);
      }
    }
    // A seed that refuses every column cannot stop the mission: fall back to
    // the exact leg length on the chosen bearing, and accept wet ground before
    // the platform fails to exist at all.
    if (!placed) {
      for (let step = 0; step < 8 && !placed; step++) {
        const radius = hop + (step === 0 ? 0 : (step % 2 === 0 ? -1 : 1) * step * 12);
        const x = Math.round(from.x + Math.cos(base) * radius);
        const z = Math.round(from.z + Math.sin(base) * radius);
        const ground = step < 5 ? monumentGround(x, z) : sampleColumn(x, z);
        if (!ground) continue;
        placed = monumentColumn(index, from, x, z, Math.max(ground.height, SEA_LEVEL + 1));
      }
    }
    chosen.push(placed);
    // The chain keeps its heading: the next leg leaves from this monument,
    // pointed the way the last one travelled.
    bearing = Math.atan2(placed.z - from.z, placed.x - from.x);
    from = { x: placed.x, z: placed.z };
  }
  return chosen;
}

/** Where a monument stands, and the leg that reaches it. */
function monumentColumn(index, from, x, z, height) {
  const hop = Math.round(Math.hypot(x - from.x, z - from.z));
  const distance = Math.round(Math.hypot(x - spawnPoint0.x, z - spawnPoint0.z));
  return { index, x, z, y: height, hop, distance };
}

/**
 * The price asked at each monument, once every column stands and the
 * difficulty ramp is drawn through them. Beacon 1 asks for its distance from
 * SP0, which is what the purse opens with. Every later beacon asks for about
 * `BEACON_KILLS_TO_LIGHT` kills' essence on the surface where the one before
 * it stands, so each is the same hunt in the zone the walker has just
 * unlocked, however far apart the monuments fall.
 */
function priceMonuments(columns) {
  return columns.map((column, index) => {
    let cost;
    if (index === 0) {
      cost = Math.max(4, Math.round(column.distance / BEACON_ESSENCE_PER_BLOCK));
    } else {
      const from = columns[index - 1];
      cost = Math.round(BEACON_KILLS_TO_LIGHT * killEssenceAt(from.x, from.z));
    }
    return { ...column, cost };
  });
}

/**
 * The ramp's knots: SP0 at 0, then each monument at its BEACON_DIFFICULTY
 * entry. The chain runs outward, but its bearing wobbles, so a knot nearer SP0
 * than the one before it would fold the ramp; each distance is kept at least a
 * block past the last.
 */
function buildKnots(columns) {
  const table = [[0, 0]];
  for (const column of columns) {
    const last = table[table.length - 1][0];
    table.push([Math.max(column.distance, last + 1), BEACON_DIFFICULTY[column.index]]);
  }
  return table;
}

/* The X/Z part of difficulty at a distance from SP0, read off the knots. */
function rampDifficulty(distance) {
  if (!knots) beaconSites();
  for (let i = 1; i < knots.length; i++) {
    const [d1, v1] = knots[i];
    if (distance <= d1) {
      const [d0, v0] = knots[i - 1];
      return v0 + (v1 - v0) * (distance - d0) / (d1 - d0);
    }
  }
  // Past the last monument the last leg's slope carries on to the cap.
  const [d0, v0] = knots[knots.length - 2];
  const [d1, v1] = knots[knots.length - 1];
  return v1 + (v1 - v0) * (distance - d1) / (d1 - d0);
}

/* An average hostile kill's essence on the surface at a column. */
function killEssenceAt(x, z) {
  return HOSTILE_ESSENCE_AVERAGE *
    (1 + DIFFICULTY_ESSENCE_SCALE * difficultyAt(x, SEA_LEVEL, z));
}

/**
 * About `kills` hostile kills' essence on the ground of the most recently lit
 * beacon, or on SP0's while none is lit. The enchanting table's price.
 */
export function frontierKillEssence(kills) {
  const lit = beaconsActivated > 0 ? beaconSites()[beaconsActivated - 1] : spawnPoint0;
  return Math.max(1, Math.round(kills * killEssenceAt(lit.x, lit.z)));
}

/** The five monument columns, computed once per world. */
export function beaconSites() {
  if (!sites) {
    const columns = chooseMonumentColumns();
    knots = buildKnots(columns);
    sites = priceMonuments(columns);
  }
  return sites;
}

/** Where the walker first fell. Enemy difficulty and every beacon lean on this. */
export function spawnPoint() { return { ...spawnPoint0 }; }

/** Records SP0 and resets the site lookup around it. */
export function setSpawnPoint0(sp) {
  spawnPoint0 = { x: Math.trunc(sp.x) || 0, z: Math.trunc(sp.z) || 0 };
  sites = null;
  knots = null;
}

/**
 * The difficulty the ground at a point asks for: X and Z travel from SP0
 * always, along the ramp the monuments set (each beacon's ground asks for its
 * BEACON_DIFFICULTY entry, rising steadily between them), and depth below sea
 * level only after the walker has gone under it, one unit per step. Capped, so
 * the far corners stay survivable.
 */
export function difficultyAt(x, y, z) {
  const horiz = rampDifficulty(Math.hypot(x - spawnPoint0.x, z - spawnPoint0.z));
  const depth = y < SEA_LEVEL ? (SEA_LEVEL - y) / DIFFICULTY_Y_STEP : 0;
  return clamp(horiz + depth, 0, DIFFICULTY_MAX);
}

/* ---------- Planting the monuments ---------- */

/**
 * Lay every monument into the override tables, the way a save edit lands:
 * chunks regenerate them forever, and nothing has to be built while loaded.
 * A cell the world already remembers keeps its memory — a lit beacon stays
 * lit across a reseed.
 */
export function plantBeaconMonuments() {
  for (const site of beaconSites()) {
    const blocks = [];
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        blocks.push([site.x + dx, site.y, site.z + dz, B.COBBLESTONE]);
      }
    }
    // Replace the centre's plinth stone with the machine standing on it.
    blocks.push([site.x, site.y + 1, site.z,
      beaconsActivated > site.index ? B.BEACON_ACTIVE : B.BEACON]);
    for (const [x, y, z, id] of blocks) {
      const key = x + ',' + y + ',' + z;
      if (world.overrides.has(key)) continue;
      const cx = Math.floor(x / CHUNK_SIZE);
      const cz = Math.floor(z / CHUNK_SIZE);
      const lx = x - cx * CHUNK_SIZE;
      const lz = z - cz * CHUNK_SIZE;
      world.loadSavedOverride(cx, cz, blockIndex(lx, y, lz), id);
    }
  }
  // The plinth under the beacon is cobblestone either way; only the beacon
  // cell itself cares about the progress count, and it reads the count as it
  // was when the monument was planted. A later activation is a real edit.
}

/* ---------- Lighting ---------- */

/** The site whose beacon block stands at this cell, or -1 for none. */
export function beaconSiteAt(x, y, z) {
  const id = world.getBlock(x, y, z);
  if (!BLOCKS[id] || BLOCKS[id].beacon === null) return -1;
  for (const site of beaconSites()) {
    if (site.x === x && site.y + 1 === y && site.z === z) return site.index;
  }
  return -1;
}

/** How many monuments are running. */
export function beaconsActivatedCount() { return beaconsActivated; }

/** The beacon the mission is on next, or null when the last one already runs. */
export function nextBeacon() {
  const sitesNow = beaconSites();
  return beaconsActivated < sitesNow.length ? sitesNow[beaconsActivated] : null;
}

/**
 * Threat zones belong to the beacons: zone 0 is SP0's ground, zone 1 beacon
 * 1's, and so on, each running halfway to its neighbours so the beacon stands
 * in the middle of its own zone; the last runs on past the final monument.
 * Distance is the same difficulty the mobs use, so going below sea level
 * pushes the walker outward too.
 */
export function threatZoneAt(x, y, z) {
  const here = difficultyAt(x, y, z);
  let zone = 0;
  let previous = 0; // SP0's difficulty
  for (const site of beaconSites()) {
    const next = difficultyAt(site.x, site.y + 1, site.z);
    if (here < (previous + next) / 2) break;
    zone++;
    previous = next;
  }
  return zone;
}

/** How many threat zones there are: SP0's and one per beacon. */
export function threatZoneCount() { return beaconSites().length + 1; }

/** The zone the mission has reached: the most recently lit beacon's, or SP0's. */
export function frontierZone() { return beaconsActivated; }

/**
 * The starting purse, for a world that has not had a kill yet: the design
 * says the walker begins with just enough for one activation — beacon 1's.
 */
export function startingEssence() { return beaconSites()[0].cost; }

/**
 * Right-click on a beacon cell. Every refusal still answers true — the click
 * reached a beacon and the beacon spoke — so the click never also places the
 * held block against the transmitter's machine.
 */
export function tryLightBeacon(x, y, z) {
  const index = beaconSiteAt(x, y, z);
  if (index < 0) return false;
  const site = beaconSites()[index];

  if (world.getBlock(x, y, z) === B.BEACON_ACTIVE) {
    say('This beacon is already lit. It answers.');
    return true;
  }
  if (index !== beaconsActivated) {
    say('Dark and quiet. The transmission wants a different beacon.');
    return true;
  }
  const refusal = beaconRefusal(index);
  if (refusal) {
    say(refusal);
    return true;
  }

  const carried = essenceCount();
  if (carried < site.cost) {
    say('This beacon wants ' + site.cost + ' essence. You carry ' + carried + '.');
    return true;
  }

  spendEssence(site.cost);
  world.setBlock(x, y, z, B.BEACON_ACTIVE);
  beaconsActivated = index + 1;
  setRecipesTransmitted(beaconsActivated);
  markWorldDirty();

  raiseBeaconBeam(site, true);
  spawnBurstParticles(x + 0.5, y + 1.2, z + 0.5, beaconColor(site.index), 28, 4.6);
  playBeaconSound();

  beaconLit(index);
  deliverTransmission(resolveTransmission(index));
  const next = nextBeacon();
  if (next) {
    // No coordinates: the HUD arrow points the way, and the menu's mission
    // page keeps the price.
    say('The next beacon wants ' + next.cost + ' essence. Follow the arrow.');
  }
  paintMission();
  return true;
}

/**
 * The host lit beacon `index`. The machine's block arrives with the
 * shared edits; this moves the mission along here as if it had been lit in
 * front of this walker, words and all, without spending anyone's essence.
 */
export function acceptRemoteBeacon(index, remoteLines = null) {
  index = Math.trunc(Number(index));
  if (!(index >= 0 && index < BEACON_COUNT) || index < beaconsActivated) return false;
  const lighting = [];
  for (let i = beaconsActivated; i <= index; i++) lighting.push(i);
  beaconsActivated = index + 1;
  setRecipesTransmitted(beaconsActivated);
  markWorldDirty();
  for (const i of lighting) raiseBeaconBeam(beaconSites()[i], i === index);
  const site = beaconSites()[index];
  spawnBurstParticles(site.x + 0.5, site.y + 1.2, site.z + 0.5, beaconColor(site.index), 28, 4.6);
  playBeaconSound();
  deliverTransmission(remoteLines || resolveTransmission(index));
  paintMission();
  return true;
}

/**
 * Put the mission back the way a save left it: the count, and a beam on every
 * monument the count says is running. The blocks themselves come back with the
 * saved edits.
 */
export function restoreBeaconProgress(activated) {
  beaconsActivated = clamp(Math.trunc(Number(activated) || 0), 0, BEACON_COUNT);
  setRecipesTransmitted(beaconsActivated);
  for (const site of beaconSites()) {
    if (site.index < beaconsActivated) raiseBeaconBeam(site, false);
  }
  syncDormantMarkers();
  paintMission();
}

/* ---------- The beams & ancient-relic orbitals ---------- */

/* A lit beacon puts a column of light up out of itself, drawn here rather than
   in any chunk: its position is known whether or not the monument's column is
   in memory, and a beam the renderer only sees when the ground is loaded
   would be a beam that flickers on a long walk home. */
/* The colour this monument wears when it runs. A mission with more monuments
   than there are colours keeps the original teal rather than going colourless. */
function beaconColor(index) {
  return BEACON_COLORS[index] ?? 0x8fe8f2;
}

const beams = new Map();
const dormantMarkers = new Map();
const shockwaves = [];
const beamMaterials = new Map();
let beamGeometries = null;
let beaconVisualTime = 0;
let beaconEnhanced = true;

const BEAM_VERTEX_SHADER = `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    vUv = uv;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vNormal = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - worldPos.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const BEAM_FRAGMENT_SHADER = `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uStrength;
  uniform float uSpeed;
  uniform float uEnhanced;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    float baseFade = smoothstep(0.0, 0.04, vUv.y) * (1.0 - smoothstep(0.76, 1.0, vUv.y));
    if (uEnhanced < 0.5) {
      gl_FragColor = vec4(uColor, uStrength * baseFade);
      return;
    }
    float edge = pow(abs(dot(normalize(vNormal), normalize(vViewDir))), 0.65);
    float bandA = 0.5 + 0.5 * sin(vUv.y * 42.0 - uTime * uSpeed);
    float bandB = 0.5 + 0.5 * sin(vUv.y * 15.0 - uTime * (uSpeed * 0.55) + 1.8);
    float pulse = 0.72 + 0.28 * (bandA * 0.65 + bandB * 0.35);
    vec3 hot = mix(uColor, vec3(1.0, 0.98, 0.92), 0.18 * bandA);
    float alpha = uStrength * edge * pulse * baseFade;
    gl_FragColor = vec4(hot, clamp(alpha, 0.0, 0.92));
  }
`;

function beamMaterialsFor(color) {
  const cached = beamMaterials.get(color);
  if (cached) return cached;
  const col = new THREE.Color(color);
  const pair = {
    glow: new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: col.clone() },
        uTime: { value: 0 },
        uStrength: { value: 0.42 },
        uSpeed: { value: 3.6 },
        uEnhanced: { value: beaconEnhanced ? 1 : 0 }
      },
      vertexShader: BEAM_VERTEX_SHADER,
      fragmentShader: BEAM_FRAGMENT_SHADER,
      transparent: true, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false
    }),
    core: new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: col.clone() },
        uTime: { value: 0 },
        uStrength: { value: 0.78 },
        uSpeed: { value: 5.4 },
        uEnhanced: { value: beaconEnhanced ? 1 : 0 }
      },
      vertexShader: BEAM_VERTEX_SHADER,
      fragmentShader: BEAM_FRAGMENT_SHADER,
      transparent: true, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.NormalBlending, fog: false
    }),
    ring: new THREE.MeshBasicMaterial({
      color: col.clone().lerp(new THREE.Color(0xf4d06f), 0.35),
      transparent: true, opacity: 0.85, fog: false
    }),
    halo: new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.34, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false
    })
  };
  beamMaterials.set(color, pair);
  return pair;
}

function ensureBeamGeometries() {
  if (beamGeometries) return;
  beamGeometries = {
    glow: new THREE.CylinderGeometry(0.56, 0.48, WORLD_HEIGHT, 12, 1, true),
    core: new THREE.CylinderGeometry(0.24, 0.24, WORLD_HEIGHT, 10, 1, true),
    outerRing: new THREE.TorusGeometry(1.18, 0.045, 6, 16),
    innerRing: new THREE.TorusGeometry(0.82, 0.035, 6, 12),
    baseHalo: new THREE.RingGeometry(0.45, 1.85, 24),
    dormantCore: new THREE.OctahedronGeometry(0.22, 0),
    shockRing: new THREE.RingGeometry(0.7, 1.0, 32)
  };
  beamGeometries.baseHalo.rotateX(-Math.PI / 2);
  beamGeometries.shockRing.rotateX(-Math.PI / 2);
}

const dormantMaterial = new THREE.MeshBasicMaterial({
  color: 0x7fe3ef, transparent: true, opacity: 0.52,
  depthWrite: false, blending: THREE.AdditiveBlending
});

/** Keep subtle hovering crystal glints over monuments that have not been woken yet. */
function syncDormantMarkers() {
  if (!sites) return;
  ensureBeamGeometries();
  for (const site of sites) {
    const key = site.x + ',' + site.z;
    const isLit = site.index < beaconsActivated;
    const existing = dormantMarkers.get(key);
    if (isLit) {
      if (existing) {
        scene.remove(existing.mesh);
        dormantMarkers.delete(key);
      }
      continue;
    }
    if (!existing) {
      const mesh = new THREE.Mesh(beamGeometries.dormantCore, dormantMaterial);
      mesh.position.set(site.x + 0.5, site.y + 2.35, site.z + 0.5);
      mesh.visible = beaconEnhanced;
      scene.add(mesh);
      dormantMarkers.set(key, { mesh, baseY: site.y + 2.35, phase: site.index * 1.37 });
    }
  }
}

function spawnBeaconShockwave(site) {
  if (!beaconEnhanced) return;
  ensureBeamGeometries();
  const mat = new THREE.MeshBasicMaterial({
    color: beaconColor(site.index),
    transparent: true, opacity: 0.85, side: THREE.DoubleSide,
    depthWrite: false, blending: THREE.AdditiveBlending, fog: false
  });
  const mesh = new THREE.Mesh(beamGeometries.shockRing, mat);
  mesh.position.set(site.x + 0.5, site.y + 1.25, site.z + 0.5);
  mesh.renderOrder = 3;
  scene.add(mesh);
  shockwaves.push({ mesh, mat, age: 0, maxAge: 1.45 });
}

function raiseBeaconBeam(site, ignite = false) {
  const key = site.x + ',' + site.z;
  if (beams.has(key)) return;
  ensureBeamGeometries();
  const materials = beamMaterialsFor(beaconColor(site.index));
  const beam = new THREE.Group();
  const glow = new THREE.Mesh(beamGeometries.glow, materials.glow);
  const core = new THREE.Mesh(beamGeometries.core, materials.core);
  glow.position.y = WORLD_HEIGHT / 2;
  core.position.y = WORLD_HEIGHT / 2;
  glow.renderOrder = 1;
  core.renderOrder = 2;

  // Ancient-relic orbital rings and plinth halo hover just above the monument.
  const outerRing = new THREE.Mesh(beamGeometries.outerRing, materials.ring);
  const innerRing = new THREE.Mesh(beamGeometries.innerRing, materials.ring);
  outerRing.position.y = 1.65;
  innerRing.position.y = 1.65;
  outerRing.rotation.x = 0.58;
  innerRing.rotation.x = -0.74;
  outerRing.visible = beaconEnhanced;
  innerRing.visible = beaconEnhanced;

  const baseHalo = new THREE.Mesh(beamGeometries.baseHalo, materials.halo);
  baseHalo.position.y = 0.08;
  baseHalo.visible = beaconEnhanced;
  baseHalo.renderOrder = 1;

  beam.add(glow, core, outerRing, innerRing, baseHalo);
  beam.position.set(site.x + 0.5, site.y + 1, site.z + 0.5);
  beam.userData = { outerRing, innerRing, baseHalo, phase: site.index * 1.1 };
  scene.add(beam);
  beams.set(key, beam);

  const dormant = dormantMarkers.get(key);
  if (dormant) {
    scene.remove(dormant.mesh);
    dormantMarkers.delete(key);
  }
  if (ignite) spawnBeaconShockwave(site);
}

/** Animate beacon energy bands, counter-rotating orbital rings, dormant crystals and shockwaves. */
export function updateBeaconVisuals(dt) {
  if (dt <= 0) return;
  beaconVisualTime += dt;
  syncDormantMarkers();

  for (const pair of beamMaterials.values()) {
    pair.glow.uniforms.uTime.value = beaconVisualTime;
    pair.core.uniforms.uTime.value = beaconVisualTime;
  }

  for (const beam of beams.values()) {
    const { outerRing, innerRing, baseHalo, phase } = beam.userData;
    if (!outerRing) continue;
    outerRing.visible = beaconEnhanced;
    innerRing.visible = beaconEnhanced;
    baseHalo.visible = beaconEnhanced;
    if (!beaconEnhanced) continue;
    outerRing.rotation.z = beaconVisualTime * 0.65 + phase;
    outerRing.rotation.y = beaconVisualTime * 0.42 + phase;
    innerRing.rotation.z = -beaconVisualTime * 1.1 - phase;
    innerRing.rotation.y = -beaconVisualTime * 0.55;
    const hover = Math.sin(beaconVisualTime * 1.8 + phase) * 0.12;
    outerRing.position.y = 1.65 + hover;
    innerRing.position.y = 1.65 - hover * 0.7;
    const haloScale = 1 + 0.08 * Math.sin(beaconVisualTime * 2.6 + phase);
    baseHalo.scale.setScalar(haloScale);
  }

  for (const marker of dormantMarkers.values()) {
    marker.mesh.visible = beaconEnhanced;
    if (!beaconEnhanced) continue;
    marker.mesh.position.y = marker.baseY + Math.sin(beaconVisualTime * 2.1 + marker.phase) * 0.16;
    marker.mesh.rotation.y = beaconVisualTime * 1.1 + marker.phase;
    marker.mesh.rotation.x = Math.sin(beaconVisualTime * 0.9 + marker.phase) * 0.35;
  }

  for (let i = shockwaves.length - 1; i >= 0; i--) {
    const wave = shockwaves[i];
    wave.age += dt;
    const t = wave.age / wave.maxAge;
    if (t >= 1) {
      scene.remove(wave.mesh);
      wave.mat.dispose();
      shockwaves.splice(i, 1);
      continue;
    }
    const ease = 1 - Math.pow(1 - t, 3);
    wave.mesh.scale.setScalar(1 + ease * 19);
    wave.mat.opacity = 0.85 * (1 - t) * (1 - t);
  }
}

/** Switch beacon visuals between High (animated orbitals & plasma bands) and Classic. */
export function setBeaconVisualsEnhanced(on) {
  beaconEnhanced = !!on;
  const val = beaconEnhanced ? 1 : 0;
  for (const pair of beamMaterials.values()) {
    pair.glow.uniforms.uEnhanced.value = val;
    pair.core.uniforms.uEnhanced.value = val;
  }
}

/** Take every beam down again, for a debug rewind of the mission count. */
export function clearBeaconBeams() {
  for (const beam of beams.values()) scene.remove(beam);
  beams.clear();
  for (const marker of dormantMarkers.values()) scene.remove(marker.mesh);
  dormantMarkers.clear();
}

/** The mission's picture, for the debug hook and the page's readout. */
export function beaconReport() {
  return {
    sp0: { ...spawnPoint0 },
    activated: beaconsActivated,
    sites: beaconSites().map((site) => ({
      index: site.index,
      at: [site.x, site.y + 1, site.z],
      hop: site.hop,
      distance: site.distance,
      cost: site.cost,
      lit: site.index < beaconsActivated
    })),
    next: nextBeacon() ? {
      at: [nextBeacon().x, nextBeacon().y + 1, nextBeacon().z],
      cost: nextBeacon().cost
    } : null
  };
}
