/*
 * Crafting from the recipe strip: pick a thing the beacons have taught, and if
 * the pack holds what it takes, it is folded straight from the pack without
 * laying the pattern out by hand. The grids still work as they always have;
 * this is the shortcut beside them for a walker who already knows the shape.
 *
 * The strip keeps the table rule: the pocket screen offers only what fits the
 * 2x2, and anything three cells across waits for a crafting table. It counts
 * only what is in the pack — a stack sitting in the grid is the player's own
 * work in progress and is left alone. Recipes that make the same thing (coal
 * or charcoal torches, either-handed shears, the mirrored bows) are one entry,
 * and the first way the pack can pay for is the one used.
 *
 * Why a craft was refused is said through `setAutocraftView`, which the page
 * fills at bootstrap; until then a refusal is silent.
 */

import { playCraftSound } from './audio.js';
import { ITEMS, freshStack } from './blocks.js';
import {
  CRAFT2_SIZE, receivedRecipes, recipeIngredients, recipeNeedsTable, timesAffordable
} from './crafting.js';
import { spawnItemDrop } from './drops.js';
import {
  addItemToInventory, countInventoryItem, inventoryHasRoom, paintPack, removeInventoryItem
} from './inventory.js';
import { player } from './player.js';

const autocraftView = { toast: () => {} };

export function setAutocraftView(coming) { Object.assign(autocraftView, coming); }

function itemName(id) {
  const def = ITEMS.get(id);
  return def ? def.name : id;
}

/** How many times over the pack could fold this recipe right now. */
function packAffords(recipe) {
  return timesAffordable(recipe, countInventoryItem);
}

/**
 * The strip for a grid of `size`: one entry per thing made, in table order,
 * each carrying every received recipe that makes it and how many times over
 * the pack could make it now.
 */
export function stripEntries(size) {
  const entries = new Map();
  for (const recipe of receivedRecipes()) {
    if (size <= CRAFT2_SIZE && recipeNeedsTable(recipe)) continue;
    const id = recipe.result.id;
    if (!entries.has(id)) entries.set(id, { result: recipe.result, variants: [] });
    entries.get(id).variants.push(recipe);
  }
  return [...entries.values()].map((entry) => ({
    ...entry,
    affordable: Math.max(0, ...entry.variants.map(packAffords))
  }));
}

/** What the cheapest-to-finish way of making an entry still lacks, as words. */
export function missingFor(entry) {
  let best = null;
  for (const recipe of entry.variants) {
    const lacking = [];
    for (const [id, need] of recipeIngredients(recipe)) {
      const short = need - countInventoryItem(id);
      if (short > 0) lacking.push([id, short]);
    }
    const total = lacking.reduce((sum, [, n]) => sum + n, 0);
    if (!best || total < best.total) best = { lacking, total };
  }
  if (!best || !best.lacking.length) return '';
  return best.lacking.map(([id, n]) => n + ' ' + itemName(id)).join(', ');
}

/**
 * Folds an entry up to `times` times from the pack and returns how many were
 * made. Each round takes the first variant the pack can still pay for. A
 * single craft whose result does not fit lands it at the walker's feet.
 */
export function craftFromPack(entry, times = 1) {
  if (!entry) return 0;
  let made = 0;
  let dropped = false;
  while (made < times) {
    const recipe = entry.variants.find((r) => packAffords(r) > 0);
    if (!recipe) break;
    // Crafting "all" stops once the pack is full rather than pouring the rest
    // on the ground; a single craft still goes through and drops the spare.
    if (made > 0 && !inventoryHasRoom(recipe.result.id, recipe.result.count)) break;
    for (const [id, need] of recipeIngredients(recipe)) removeInventoryItem(id, need);
    const produced = freshStack(recipe.result.id, recipe.result.count);
    const leftover = addItemToInventory(produced.id, produced.count, produced.dur);
    if (leftover > 0) {
      spawnItemDrop(
        produced.id, leftover,
        player.pos.x, player.pos.y + 1.2, player.pos.z, false, produced.dur
      );
      dropped = true;
    }
    made++;
  }

  if (made === 0) {
    const missing = missingFor(entry);
    autocraftView.toast(missing ? 'Missing ' + missing : 'Cannot craft that');
    return 0;
  }
  playCraftSound();
  paintPack();
  if (dropped) autocraftView.toast('Pack full · dropped at your feet');
  return made;
}
