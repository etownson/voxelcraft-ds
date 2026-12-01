/*
 * Lit TNT: the charges counting down, and the white flash over each one.
 *
 * A torch's left click or a blast reaching a TNT block lights it. The block
 * stays where it is while the fuse burns, so a save taken mid-fuse keeps an
 * unlit TNT rather than losing it, and mining the block away before it blows
 * puts the charge out. When the fuse runs down the cell is cleared and the
 * blast goes off through the exploder seam (the mob layer's `explode`), at a
 * creeper's power: TNT goes off like a creeper.
 *
 * In co-op only the host's charges blow. A guest's click is handed to the
 * host through the authority seam, and every browser is told of a lit charge
 * through `showLitTnt`, so the hiss and the flash play everywhere while the
 * crater itself arrives with the host's block edits.
 */

import * as THREE from 'three';
import { playCreeperHiss } from './audio.js';
import { world } from './chunks.js';
import { B } from './config.js';
import { scene } from './render.js';

/** A creeper's fuse, so a torch-lit charge gives the same second and a half. */
export const TNT_FUSE = 1.55;
/** A charge another blast reaches burns a shorter, uneven fuse, as Minecraft's does. */
const CHAIN_FUSE_MIN = 0.5;
const CHAIN_FUSE_SPAN = 1.0;
/** A creeper's blast: power 3 and fourteen at point blank. */
export const TNT_BLAST_POWER = 3;
export const TNT_BLAST_DAMAGE = 14;

const charges = [];

let exploder = null;
/** `fn(x, y, z, owner)` sets off a blast centred on the given point. */
export function setTntExploder(fn) { exploder = fn; }

/* A guest's lighting is the host's to do: `fn(x, y, z)` is handed the request
   instead. With nothing set this browser runs its own charges. */
let tntAuthority = null;
export function setTntAuthority(fn) { tntAuthority = fn; }

/* Word that a charge was lit, for co-op to pass on: `fn(x, y, z, fuse)`. */
let tntLitAnnouncer = null;
export function setTntLitAnnouncer(fn) { tntLitAnnouncer = fn; }

const flashGeometry = new THREE.BoxGeometry(1.02, 1.02, 1.02);

function chargeAt(x, y, z) {
  return charges.find((c) => c.x === x && c.y === y && c.z === z) || null;
}

function addCharge(x, y, z, fuse, owner, picture) {
  const material = new THREE.MeshBasicMaterial({
    color: 0xffffff, transparent: true, opacity: 0, depthWrite: false
  });
  const mesh = new THREE.Mesh(flashGeometry, material);
  mesh.position.set(x + 0.5, y + 0.5, z + 0.5);
  scene.add(mesh);
  const charge = { x, y, z, fuse, owner, picture, mesh };
  charges.push(charge);
  playCreeperHiss(x + 0.5, y + 0.5, z + 0.5);
  return charge;
}

function dropCharge(charge) {
  scene.remove(charge.mesh);
  charge.mesh.material.dispose();
  const index = charges.indexOf(charge);
  if (index >= 0) charges.splice(index, 1);
}

/**
 * Lights the TNT block at (x, y, z). `chained` means a blast reached it, which
 * gives the short, uneven fuse; `owner` is the co-op player whose kills the
 * blast pays. False when there is no TNT there.
 */
export function igniteTnt(x, y, z, { chained = false, owner = null } = {}) {
  if (world.getBlock(x, y, z) !== B.TNT) return false;
  if (tntAuthority) {
    tntAuthority(x, y, z);
    return true;
  }
  const fuse = chained ? CHAIN_FUSE_MIN + Math.random() * CHAIN_FUSE_SPAN : TNT_FUSE;
  const lit = chargeAt(x, y, z);
  if (lit) {
    // Already burning: a blast can only hurry it along.
    lit.fuse = Math.min(lit.fuse, fuse);
    return true;
  }
  addCharge(x, y, z, fuse, owner, false);
  if (tntLitAnnouncer) tntLitAnnouncer(x, y, z, fuse);
  return true;
}

/** A charge the host lit, shown here: the hiss and the flash, but no blast. */
export function showLitTnt(x, y, z, fuse) {
  if (chargeAt(x, y, z)) return;
  addCharge(x, y, z, fuse, null, true);
}

/** Every charge burning now, for the debug readout and checks. */
export function litTnt() {
  return charges.map(({ x, y, z, fuse, picture }) => ({ x, y, z, fuse, picture }));
}

export function updateTnt(dt) {
  const now = performance.now();
  for (const charge of [...charges]) {
    // Mined away, or broken by something else, before it went off: out.
    if (world.getBlock(charge.x, charge.y, charge.z) !== B.TNT) {
      dropCharge(charge);
      continue;
    }
    charge.fuse -= dt;
    // The creeper's own pulse, quickening a little as the fuse runs down.
    const pulse = (Math.sin(now * (0.028 + 0.02 * Math.max(0, 1 - charge.fuse))) + 1) / 2;
    charge.mesh.material.opacity = 0.15 + 0.5 * pulse;
    if (charge.fuse > 0) continue;
    dropCharge(charge);
    if (charge.picture) continue;
    world.setBlock(charge.x, charge.y, charge.z, B.AIR);
    if (exploder) exploder(charge.x + 0.5, charge.y + 0.5, charge.z + 0.5, charge.owner);
  }
}
