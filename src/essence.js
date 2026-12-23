/*
 * Essence: the fuel the beacons want, paid by the enemies and, a little, by
 * the animals. It is not an item — it never sits in a slot, never spills
 * from a pack and never burns in a furnace. It is a running total the
 * walker carries, and the only way it moves is by walking through the
 * bubbles a killed mob leaves behind.
 *
 * The bubbles keep their own manners, and they are deliberately worse behaved
 * than item drops. They take a beat to arrive, so the fight that made them
 * cannot end before the player starts moving through the aftermath; they are
 * claimed by intersecting with one, not by a magnet reaching out from the pack;
 * and they fade away on a clock, because essence that is not collected is
 * essence that is lost, which is the whole design of an action economy.
 *
 * The running total belongs to this file and to nothing else: the save puts a
 * number in and asks for one back, the page paints it through the painter it
 * hands over at bootstrap, and the debug shelf grants it the way it grants
 * items. What it is spent on is the beacon layer's story: a monument takes
 * its price out of this purse, through the one door below.
 *
 * In co-op the purse is the room's, not the walker's. Every move it makes here
 * is told to whoever registered with `setEssenceShare`: the co-op layer, which
 * passes a guest's gains and spends to the host and the host's total to
 * everyone. Outside a room nobody is listening and the purse is the walker's.
 */

import * as THREE from 'three';
import { BLOCKS } from './blocks.js';
import { markWorldDirty, world } from './chunks.js';
import { playEssenceSound } from './audio.js';
import { spawnBurstParticles } from './fx.js';
import { createCanvas } from './icons.js';
import { player } from './player.js';
import { scene } from './render.js';

/**
 * Seconds a bubble takes to appear after the kill. The delay is the point:
 * it puts a beat between dying things and collecting them, so a player who
 * kills with their back turned loses the essence and knows it was a choice.
 */
const BUBBLE_APPEAR_DELAY = 0.6;
/**
 * A bubble's whole life, appear delay included. Past this it has gone: the
 * design treats uncollected essence as lost, not waiting.
 */
const BUBBLE_LIFETIME = 14;
/** The last seconds of that life, spent going translucent before vanishing. */
const BUBBLE_FADE = 3;
/**
 * How close a bubble has to sit to the body to be claimed: within this
 * horizontal reach, and anywhere along the body's height. Deliberately not
 * the item drop's 2.5-block magnet — essence must be run over.
 */
const BUBBLE_REACH = 0.9;
const BUBBLE_REACH_BELOW = 0.4;
const BUBBLE_REACH_ABOVE = 2.2;
/** A bubble's drawn size, in world units. A quarter block across. */
const BUBBLE_SCALE = 0.105;

/* ---------- The running total ---------- */

let essenceTotal = 0;

/* The number's picture, handed over by the page at bootstrap the way the
   hearts and the food bar are. Until then the total simply changes quietly. */
let paintEssence = () => {};

/** The page says where the total is shown. */
export function setEssencePainter(paint) { paintEssence = paint; }

/* Who keeps the books on the bubbles: `claimed(amount, source)` when one is run
   over, with source 'kill' or 'mined', and `faded(amount)` when one is lost.
   The playtest log is the only listener; without one the bubbles go
   unrecorded and behave exactly the same. */
const essenceLedger = { claimed: () => {}, faded: () => {} };
export function setEssenceLedger(books) { Object.assign(essenceLedger, books); }

/* Who else keeps this purse: `moved(delta)` after every change, with the
   amount gained (positive) or spent (negative), or null when the total was set
   outright. Without a listener the purse is nobody's but this browser's. */
let essenceMoved = () => {};
export function setEssenceShare(moved) { essenceMoved = moved; }

/** What the walker carries right now. */
export function essenceCount() { return essenceTotal; }

/** Puts essence in hand — a kill, a debug grant — and repaints. */
export function grantEssence(amount) {
  const added = Math.trunc(Number(amount) || 0);
  if (added <= 0) return essenceTotal;
  essenceTotal += added;
  markWorldDirty();
  paintEssence();
  essenceMoved(added);
  return essenceTotal;
}

/** Sets the total outright, the way a save puts a number back. */
export function setEssence(value) {
  essenceTotal = Math.max(0, Math.trunc(Number(value) || 0));
  paintEssence();
  essenceMoved(null);
  return essenceTotal;
}

/**
 * Spends essence, answering whether the purse was deep enough. The beacons
 * are what ask for this, one monument price at a time; nothing else gets to
 * reach in, which is the point of keeping the door here rather than letting
 * every caller add and subtract freely.
 */
export function spendEssence(amount) {
  const wanted = Math.trunc(Number(amount) || 0);
  if (wanted <= 0 || wanted > essenceTotal) return false;
  essenceTotal -= wanted;
  markWorldDirty();
  paintEssence();
  essenceMoved(-wanted);
  return true;
}

/**
 * Takes a share of the purse away, rounded down, and answers how much went.
 * A death is what asks: unlike a beacon's price it is never refused, it only
 * ever takes what is there.
 */
export function forfeitEssence(fraction) {
  const lost = Math.floor(essenceTotal * Math.max(0, Math.min(1, Number(fraction) || 0)));
  if (lost <= 0) return 0;
  essenceTotal -= lost;
  markWorldDirty();
  paintEssence();
  essenceMoved(-lost);
  return lost;
}

/* ---------- The bubbles ---------- */

export const essenceEntities = [];
let essenceEntitySerial = 0;
let bubbleMaterial = null;

/**
 * The bubble itself: a soft glowing sphere, teal-white at the heart and
 * edged with a rim, painted once onto a canvas and shared by every bubble
 * the world ever drops.
 */
function bubbleTexture() {
  const canvas = createCanvas(32);
  const ctx = canvas.getContext('2d');
  // Soft outer luminous aura so dropped essence pops cleanly at dusk and night.
  const aura = ctx.createRadialGradient(16, 16, 2, 16, 16, 15.5);
  aura.addColorStop(0, 'rgba(240, 254, 255, 1.0)');
  aura.addColorStop(0.28, 'rgba(148, 236, 252, 0.92)');
  aura.addColorStop(0.55, 'rgba(66, 186, 224, 0.52)');
  aura.addColorStop(0.82, 'rgba(42, 132, 186, 0.18)');
  aura.addColorStop(1, 'rgba(30, 90, 140, 0)');
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(16, 16, 15.5, 0, Math.PI * 2);
  ctx.fill();
  // Crisp crystalline catch-light arc at the upper left.
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(16, 16, 8.2, Math.PI * 1.08, Math.PI * 1.48);
  ctx.stroke();
  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  return texture;
}

function sharedBubbleMaterial() {
  if (!bubbleMaterial) {
    bubbleMaterial = new THREE.SpriteMaterial({
      map: bubbleTexture(),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
  }
  // Each bubble fades on its own clock, and a shared material cannot fade
  // alone, so every entity gets its own copy of the one texture.
  return bubbleMaterial.clone();
}

/**
 * Drops one bubble's worth of essence at a point. With `scatter` it gets the
 * small pop item drops get, so a burst of three settles apart rather than
 * stacked on one another; without it the pop is straight up, so the bubble
 * lands back where it was dropped from.
 */
function spawnEssenceBubble(amount, x, y, z, scatter = true) {
  if (amount <= 0) return null;
  const material = sharedBubbleMaterial();
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(BUBBLE_SCALE, BUBBLE_SCALE, 1);
  sprite.visible = false;

  const entity = {
    serial: essenceEntitySerial++,
    amount,
    pos: new THREE.Vector3(x, y, z),
    vel: new THREE.Vector3(
      scatter ? (Math.random() - 0.5) * 1.6 : 0,
      2.2 + Math.random() * 1.2,
      scatter ? (Math.random() - 0.5) * 1.6 : 0
    ),
    age: 0,
    // A scattered burst is a kill's; one dropped in place is a broken ore's.
    source: scatter ? 'kill' : 'mined',
    settled: false,
    phase: Math.random() * Math.PI * 2,
    mesh: sprite
  };
  sprite.position.copy(entity.pos);
  scene.add(sprite);
  essenceEntities.push(entity);
  return entity;
}

/**
 * The way the mob layer pays: one total for the kill, broken into a few
 * bubbles scattered within a pace or two of where the enemy fell. More than
 * one bubble because one is scenery and three are a decision about which to
 * chase. A mined block asks for the opposite: `scatter` off puts every bubble
 * on the block's own spot, so the reward reads as the block's and there is
 * nowhere to look for it.
 */
export function spawnEssenceBurst(total, x, y, z, scatter = true) {
  const amount = Math.trunc(Number(total) || 0);
  if (amount <= 0) return [];
  const bubbles = Math.min(amount, 1 + Math.floor(Math.random() * 3));
  const entities = [];
  for (let i = 0; i < bubbles; i++) {
    // Share the total out, giving the last bubble whatever rounding left over.
    const share = Math.floor(amount / bubbles) + (i === bubbles - 1 ? amount % bubbles : 0);
    const angle = Math.random() * Math.PI * 2;
    const radius = scatter ? 0.4 + Math.random() * 1.8 : 0;
    entities.push(spawnEssenceBubble(
      share,
      x + Math.cos(angle) * radius,
      y,
      z + Math.sin(angle) * radius,
      scatter
    ));
  }
  return entities;
}

function removeEssenceEntity(index) {
  const entity = essenceEntities[index];
  if (!entity) return;
  scene.remove(entity.mesh);
  entity.mesh.material.dispose();
  essenceEntities.splice(index, 1);
}

/** The body's claim on a bubble: it is inside the bubble, not near it. */
function bodyOverlaps(entity) {
  const dx = entity.pos.x - player.pos.x;
  const dz = entity.pos.z - player.pos.z;
  const dy = entity.pos.y - player.pos.y;
  return Math.hypot(dx, dz) <= BUBBLE_REACH &&
    dy >= -BUBBLE_REACH_BELOW && dy <= BUBBLE_REACH_ABOVE;
}

export function updateEssenceBubbles(dt) {
  if (dt <= 0) return;

  for (let i = essenceEntities.length - 1; i >= 0; i--) {
    const entity = essenceEntities[i];
    entity.age += dt;

    if (entity.age >= BUBBLE_LIFETIME) {
      essenceLedger.faded(entity.amount);
      removeEssenceEntity(i);
      continue;
    }

    // Only an arrived bubble can be claimed or fade; before the delay it is
    // not even drawn.
    const arrived = entity.age >= BUBBLE_APPEAR_DELAY;

    if (arrived && !player.dead && bodyOverlaps(entity)) {
      grantEssence(entity.amount);
      essenceLedger.claimed(entity.amount, entity.source);
      playEssenceSound();
      spawnBurstParticles(entity.pos.x, entity.pos.y + 0.3, entity.pos.z, 0x78d8eb, 8, 3.2);
      removeEssenceEntity(i);
      continue;
    }

    if (!arrived) continue;

    // Bubbles fall like anything else until the ground stops them, then they
    // ride just above it, bobbing — a bubble should not sit flat on the dirt.
    if (!entity.settled) {
      entity.vel.y -= 14 * dt;
      const nx = entity.pos.x + entity.vel.x * dt;
      const ny = entity.pos.y + entity.vel.y * dt;
      const nz = entity.pos.z + entity.vel.z * dt;
      if (BLOCKS[world.getBlock(Math.floor(nx), Math.floor(ny), Math.floor(nz))].solid) {
        if (entity.vel.y < 0) {
          entity.pos.set(nx, Math.floor(ny) + 1.3, nz);
          entity.vel.set(0, 0, 0);
          entity.settled = true;
        }
      } else {
        entity.pos.set(nx, ny, nz);
        if (entity.pos.y < 1) {
          entity.pos.y = 1;
          entity.vel.y = 0;
          entity.settled = true;
        }
      }
    }

    const arriving = Math.min(1, (entity.age - BUBBLE_APPEAR_DELAY) / 0.3);
    const fading = Math.min(1, (BUBBLE_LIFETIME - entity.age) / BUBBLE_FADE);
    entity.mesh.visible = true;
    entity.mesh.material.opacity = arriving * fading;
    const pulse = 1 + 0.14 * Math.sin(entity.age * 4.5 + entity.phase);
    const scale = BUBBLE_SCALE * 1.45 * arriving * pulse;
    entity.mesh.scale.set(scale, scale, 1);
    entity.mesh.position.set(
      entity.pos.x,
      entity.pos.y + 0.15 + Math.sin(entity.age * 2.4 + entity.phase) * 0.1,
      entity.pos.z
    );
  }
}
