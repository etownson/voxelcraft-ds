/*
 * The satchel charge: gunpowder packed in wool and sewn into leather, wound
 * up and thrown by hand. Holding the use button winds the arm back over half
 * a second; letting go throws the charge as hard as it was wound. It flies in
 * an arc at a third of an arrow's speed, bounces and rolls where it lands, and
 * goes off when its fuse runs down, wherever it has got to by then.
 *
 * The blast is bigger than the explosive arrow's and breaks nothing: power 3
 * over five blocks, forty to a mob at its heart. It hurts every player in
 * reach as TNT does, the thrower included, so a short throw costs health.
 *
 * In co-op every browser takes its own share of the one blast. The thrower's
 * says where it went off; every browser hurts only its own walker by it, and
 * the host alone hurts the mobs, which are the host's, with the kills paid to
 * the thrower. A charge someone else threw is only a picture here: it flies
 * and hisses and is gone when its fuse is, and the thrower's word brings the
 * bang.
 */

import * as THREE from 'three';
import { aimAllowed } from './aim.js';
import { playCreeperHiss } from './audio.js';
import { BLOCKS, ITEMS } from './blocks.js';
import { world } from './chunks.js';
import { getSelectedStack, consumeSelectedItem } from './inventory.js';
import { explode } from './mob.js';
import { aimOrigin, player } from './player.js';
import { camera, scene } from './render.js';

export const SATCHEL_CHARGE = 'satchel_charge';

/** Seconds of holding the button that wind up a full throw. */
export const CHARGE_WINDUP_SECONDS = 0.5;
/** A wind-up shorter than this share of a full one lets go without throwing. */
const CHARGE_MIN_POWER = 0.15;
/** Blocks per second a full throw leaves the hand at: a third of an arrow's 42. */
const CHARGE_THROW_SPEED = 14;
/** Seconds from the throw to the bang: TNT's fuse. */
export const CHARGE_FUSE = 1.55;
const CHARGE_GRAVITY = 20;
const CHARGE_DRAG = 0.2;
/** A charge in water slows hard, as anything thrown into it does. */
const CHARGE_WATER_DRAG = 3;
/** How much of its speed a charge keeps off a wall or the ground. */
const CHARGE_BOUNCE = 0.35;
/** How fast a charge rolling along the ground loses its speed, per second. */
const CHARGE_ROLL_FRICTION = 4;
/** Half the charge's size, so it rests on a face rather than inside a block. */
const CHARGE_RADIUS = 0.15;
const CHARGE_STEP = 0.2;

/**
 * The blast: power 3 like TNT, reaching five blocks. Mobs take forty at its
 * heart, against the explosive arrow's 24; players take TNT's fourteen.
 */
export const CHARGE_BLAST_POWER = 3;
export const CHARGE_BLAST_REACH = 5;
export const CHARGE_BLAST_MOB_DAMAGE = 40;
export const CHARGE_BLAST_DAMAGE = 14;

let chargeThrown = null;
let chargeBlasted = null;
let hurtsMobsHere = () => true;

/**
 * The page says who hears of a throw or a blast (co-op passes them on) and
 * whether the mobs here are this browser's to hurt (a guest's are only
 * pictures of the host's).
 */
export function setSatchelWorld(host) {
  chargeThrown = host.thrown ?? null;
  chargeBlasted = host.blasted ?? null;
  hurtsMobsHere = host.hurtsMobs ?? (() => true);
}

export const charges = [];

const bodyGeometry = new THREE.BoxGeometry(0.3, 0.22, 0.24);
const bandGeometry = new THREE.BoxGeometry(0.32, 0.06, 0.26);
const fuseGeometry = new THREE.BoxGeometry(0.04, 0.1, 0.04);
const bodyMaterial = new THREE.MeshLambertMaterial({ color: 0x96682f });
const bandMaterial = new THREE.MeshLambertMaterial({ color: 0xf2f0e6 });
const fuseMaterial = new THREE.MeshBasicMaterial({ color: 0xffb040 });

function createChargeMesh() {
  const group = new THREE.Group();
  group.add(new THREE.Mesh(bodyGeometry, bodyMaterial));
  group.add(new THREE.Mesh(bandGeometry, bandMaterial));
  const fuse = new THREE.Mesh(fuseGeometry, fuseMaterial);
  fuse.position.y = 0.15;
  group.add(fuse);
  return group;
}

/**
 * Puts one charge in the air. `picture` is one someone else threw: it flies
 * the same way but never goes off here.
 */
export function launchCharge(x, y, z, vx, vy, vz, { picture = false, fuse = CHARGE_FUSE } = {}) {
  const mesh = createChargeMesh();
  const charge = {
    pos: new THREE.Vector3(x, y, z),
    vel: new THREE.Vector3(vx, vy, vz),
    fuse,
    picture,
    spin: (Math.random() - 0.5) * 12,
    mesh
  };
  mesh.position.copy(charge.pos);
  scene.add(mesh);
  charges.push(charge);
  playCreeperHiss(x, y, z);
  if (!picture && chargeThrown) chargeThrown(x, y, z, vx, vy, vz, fuse);
  return charge;
}

function removeCharge(index) {
  scene.remove(charges[index].mesh);
  charges.splice(index, 1);
}

/** Takes every charge out of the world, for a new world or a test. */
export function clearCharges() {
  for (let i = charges.length - 1; i >= 0; i--) removeCharge(i);
}

function solidAt(x, y, z) {
  const block = BLOCKS[world.getBlock(Math.floor(x), Math.floor(y), Math.floor(z))];
  return !!(block && block.solid && !block.liquid);
}

function liquidAt(x, y, z) {
  const block = BLOCKS[world.getBlock(Math.floor(x), Math.floor(y), Math.floor(z))];
  return !!(block && block.liquid);
}

/* Moves the charge along one axis, bouncing it off whatever is in the way.
   Returns true when it met something. */
function moveAxis(charge, axis, delta) {
  if (delta === 0) return false;
  const next = charge.pos.clone();
  next[axis] += delta;
  const lead = next.clone();
  lead[axis] += Math.sign(delta) * CHARGE_RADIUS;
  if (!solidAt(lead.x, lead.y, lead.z)) {
    charge.pos.copy(next);
    return false;
  }
  charge.vel[axis] = -charge.vel[axis] * CHARGE_BOUNCE;
  return true;
}

function flyCharge(charge, dt) {
  const travel = charge.vel.length() * dt;
  const steps = Math.max(1, Math.ceil(travel / CHARGE_STEP));
  const step = dt / steps;
  for (let i = 0; i < steps; i++) {
    const wet = liquidAt(charge.pos.x, charge.pos.y, charge.pos.z);
    charge.vel.y -= CHARGE_GRAVITY * step * (wet ? 0.3 : 1);
    charge.vel.multiplyScalar(Math.exp(-(wet ? CHARGE_WATER_DRAG : CHARGE_DRAG) * step));
    moveAxis(charge, 'x', charge.vel.x * step);
    moveAxis(charge, 'z', charge.vel.z * step);
    const falling = charge.vel.y <= 0;
    if (moveAxis(charge, 'y', charge.vel.y * step) && falling) {
      // On the ground: a small hop dies away and the roll slows.
      if (Math.abs(charge.vel.y) < 1) charge.vel.y = 0;
      const keep = Math.exp(-CHARGE_ROLL_FRICTION * step);
      charge.vel.x *= keep;
      charge.vel.z *= keep;
      charge.spin *= keep;
    }
  }
  charge.mesh.position.copy(charge.pos);
  charge.mesh.rotation.y += charge.spin * dt;
}

/**
 * A satchel charge goes off at (x, y, z). Every browser runs this for every
 * blast: each walker is hurt only by their own browser, and the mobs only
 * where `hurtMobs` says they are this browser's. `owner` is the co-op player
 * whose kills they are.
 */
export function satchelBlast(x, y, z, { owner = null, hurtMobs = true } = {}) {
  explode(x, y, z, {
    power: CHARGE_BLAST_POWER,
    reach: CHARGE_BLAST_REACH,
    damage: CHARGE_BLAST_DAMAGE,
    mobDamage: CHARGE_BLAST_MOB_DAMAGE,
    cause: 'satchel',
    owner,
    breakBlocks: false,
    hurtWalkers: true,
    localWalkerOnly: true,
    announce: false,
    hurtMobs
  });
}

/* ---------- The walker's throw ---------- */

/* Seconds the throw has been wound up for, or -1 while it is not. */
let windTime = -1;

function holdingCharge() {
  const stack = getSelectedStack();
  return !!stack && stack.id === SATCHEL_CHARGE && !!ITEMS.get(SATCHEL_CHARGE);
}

/** How far the throw is wound up, 0 to 1. */
export function chargeWindup() {
  return windTime < 0 ? 0 : Math.min(1, windTime / CHARGE_WINDUP_SECONDS);
}

/**
 * The use button coming down. With a charge in hand it starts the wind-up;
 * anything else in hand is not this layer's business, and the answer is false.
 */
export function beginChargeThrow() {
  if (!holdingCharge()) return false;
  if (player.dead || !aimAllowed()) return true;
  if (windTime < 0) windTime = 0;
  return true;
}

/** Lowers the arm without throwing, when the hand or the view is taken away. */
export function cancelChargeThrow() {
  windTime = -1;
}

/**
 * The use button coming up: throws the charge as hard as it was wound.
 * `full` winds it all the way at once, for a click with no hold behind it.
 */
export function releaseChargeThrow(options = {}) {
  if (windTime < 0) return false;
  const power = options.full ? 1 : chargeWindup();
  windTime = -1;
  if (power < CHARGE_MIN_POWER || !holdingCharge() || player.dead || !aimAllowed()) return false;
  consumeSelectedItem(1);
  const origin = aimOrigin();
  const direction = new THREE.Vector3();
  camera.getWorldDirection(direction);
  const speed = CHARGE_THROW_SPEED * power;
  launchCharge(
    origin.x + direction.x * 0.4, origin.y + direction.y * 0.4 - 0.1, origin.z + direction.z * 0.4,
    player.vel.x + direction.x * speed,
    direction.y * speed + 2,
    player.vel.z + direction.z * speed
  );
  return true;
}

/** One frame of satchel charges: the wind-up keeps winding and every charge flies. */
export function updateSatchels(dt) {
  if (dt <= 0) return;
  if (windTime >= 0) {
    if (!holdingCharge() || player.dead || !aimAllowed()) windTime = -1;
    else windTime += dt;
  }
  for (let i = charges.length - 1; i >= 0; i--) {
    const charge = charges[i];
    flyCharge(charge, dt);
    charge.fuse -= dt;
    if (charge.fuse > 0 && charge.pos.y > -4) continue;
    const { x, y, z } = charge.pos;
    removeCharge(i);
    if (charge.picture || y <= -4) continue;
    satchelBlast(x, y, z, { hurtMobs: hurtsMobsHere() });
    if (chargeBlasted) chargeBlasted(x, y, z);
  }
}
