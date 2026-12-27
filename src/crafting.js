/*
 * What a crafting grid means: the recipes as patterns, the two grids they get
 * laid out on, and the matcher that reads one against the other. A pattern is
 * trimmed to its occupied box, so a recipe is found wherever it sits in the
 * grid; a '.' is a cell that must stay empty; and the matcher is exact, which is
 * why both diagonals of the shears are written down. A shapeless recipe cares
 * only which items are present and how many of each.
 *
 * Tools and armour are generated rather than copied out: Minecraft's own heads
 * and rings once each, crossed with the tiers and pieces blocks.js already
 * keeps. The grids are this module's own arrays and the screens fill them, so
 * nothing else holds a grid; which of the two is in front of the player — the
 * pocket 2x2 or the table's 3x3 — is a screen's business, so the page names the
 * grid and its width and `matchRecipe` says what those items have become.
 *
 * Recipes are not known until a beacon transmits them: each one carries the
 * beacon whose activation puts it in the journal, and the matcher ignores
 * anything not yet received. A new walker knows nothing — that is the whole
 * point of the mission — so the unlock count starts at zero and the beacon
 * layer raises it.
 */

import {
  ARMOR_MATERIALS, ARMOR_PIECES, DYE_COLORS, FLOWERS, ITEMS, blendDyeColors, makeStack
} from './blocks.js';

export const CRAFT2_SIZE = 2;
export const CRAFT3_SIZE = 3;
export const craft2 = new Array(CRAFT2_SIZE * CRAFT2_SIZE).fill(null);
export const craft3 = new Array(CRAFT3_SIZE * CRAFT3_SIZE).fill(null);

/**
 * Crafting recipes. Shaped patterns are matched anywhere inside the grid and
 * are trimmed to their occupied bounding box, so leading/trailing empty rows
 * and columns do not matter. A '.' means the cell must stay empty. `unlockedBy`
 * is the beacon that transmits the recipe, in the grouping the design writes
 * down: beacon 1 pays for the survival kit — the 2x2 basics, the furnace, the
 * chest, the door, the bed and the wooden tools; beacon 2 for farming, building and
 * stone; beacon 3 for iron; beacon 4 for diamond.
 */
export const RECIPES = [
  {
    id: 'planks', shapeless: ['log'], unlockedBy: 1,
    result: { id: 'planks', count: 4 }
  },
  {
    id: 'sticks', pattern: ['P', 'P'], key: { P: 'planks' }, unlockedBy: 1,
    result: { id: 'stick', count: 4 }
  },
  {
    id: 'crafting_table', pattern: ['PP', 'PP'], key: { P: 'planks' }, unlockedBy: 1,
    result: { id: 'crafting_table', count: 1 }
  },
  {
    id: 'torches', pattern: ['C', 'S'], key: { C: 'coal', S: 'stick' }, unlockedBy: 1,
    result: { id: 'torch', count: 4 }
  },
  {
    id: 'torches_charcoal', pattern: ['C', 'S'],
    key: { C: 'charcoal', S: 'stick' }, unlockedBy: 1,
    result: { id: 'torch', count: 4 }
  },
  {
    id: 'furnace', pattern: ['CCC', 'C.C', 'CCC'],
    key: { C: 'cobblestone' }, unlockedBy: 1,
    result: { id: 'furnace', count: 1 }
  },
  {
    // Cobblestone at the corners, planks on the edges and a lump of coal in
    // the middle: the table that enchants and mends gear for essence.
    id: 'enchanting_table', pattern: ['CPC', 'PXP', 'CPC'],
    key: { C: 'cobblestone', P: 'planks', X: 'coal' }, unlockedBy: 1,
    result: { id: 'enchanting_table', count: 1 }
  },
  {
    // Three ears laid side by side: bread needs the crafting table, not the
    // 2x2 grid carried in the inventory.
    id: 'bread', pattern: ['WWW'], key: { W: 'wheat' }, unlockedBy: 2,
    result: { id: 'bread', count: 1 }
  },
  {
    // Cooked meat between two ears of wheat: a crust folded round the filling.
    // Three cells across, so it wants the table like bread does.
    id: 'meat_pie', pattern: ['WMW'], key: { W: 'wheat', M: 'cooked_meat' }, unlockedBy: 3,
    result: { id: 'meat_pie', count: 1 }
  },
  {
    // An apple dropped in over cooked meat. Shaped rather than shapeless,
    // because the shapeless matcher does not count, and two apples would make
    // one stew. One cell wide, so the pocket grid folds it too. It arrives with
    // the furnace at beacon 1: the one meal that needs no farm.
    id: 'meat_stew', pattern: ['A', 'M'], key: { A: 'apple', M: 'cooked_meat' }, unlockedBy: 1,
    result: { id: 'meat_stew', count: 1 }
  },
  {
    // Two apples either side of an ear of wheat. Three across: table only.
    id: 'apple_pie', pattern: ['AWA'], key: { A: 'apple', W: 'wheat' }, unlockedBy: 2,
    result: { id: 'apple_pie', count: 1 }
  },
  {
    // Six planks in two columns, three leaves tall: Minecraft's own door
    // pattern, and three doors out of it like the original gives.
    id: 'door', pattern: ['PP', 'PP', 'PP'], key: { P: 'planks' }, unlockedBy: 1,
    result: { id: 'door', count: 3 }
  },
  {
    // Two ingots laid point to point: the shears glyph already carved into
    // the crafting table top finally earns its keep.
    id: 'shears', pattern: ['I.', '.I'], key: { I: 'iron_ingot' }, unlockedBy: 2,
    result: { id: 'shears', count: 1 }
  },
  {
    // The same shears from the other hand: the matcher is exact, so both
    // diagonals need listing.
    id: 'shears_alt', pattern: ['.I', 'I.'], key: { I: 'iron_ingot' }, unlockedBy: 2,
    result: { id: 'shears', count: 1 }
  },
  {
    // Blanket over boards: three wool laid across three planks, the table's
    // own pattern for a bed. It comes with beacon 1's survival kit: a killed
    // sheep pays its fleece, so the wool needs no shears.
    id: 'bed', pattern: ['WWW', 'PPP'], key: { W: 'wool', P: 'planks' }, unlockedBy: 1,
    result: { id: 'bed', count: 1 }
  },
  {
    // Three ingots in a V, which is the cup the finished bucket is drawn as.
    // Three ingots and no sticks: the pail is one bent sheet with a wire handle.
    // The V is three cells across, so like the bed it has to be folded at the
    // table rather than in the 2x2 grid carried in the inventory.
    id: 'bucket', pattern: ['I.I', '.I.'], key: { I: 'iron_ingot' }, unlockedBy: 2,
    result: { id: 'bucket', count: 1 }
  },
  {
    // Eight boards around an empty middle: the box is all walls and a lid, and
    // the hollow centre is the gap things are put through. Needs the table, the
    // same as the bucket and the bed, because the ring is three cells wide.
    id: 'chest', pattern: ['PPP', 'P.P', 'PPP'], key: { P: 'planks' }, unlockedBy: 1,
    result: { id: 'chest', count: 1 }
  },
  {
    // Six boards sawn into a staircase, and four stairs out of the six —
    // Minecraft's own pattern and its own numbers. The V is three cells
    // across, so the table folds this one too.
    id: 'oak_stairs', pattern: ['P..', 'PP.', 'PPP'], key: { P: 'planks' }, unlockedBy: 2,
    result: { id: 'oak_stairs', count: 4 }
  },
  {
    // The same staircase cut in cobblestone.
    id: 'cobblestone_stairs', pattern: ['C..', 'CC.', 'CCC'],
    key: { C: 'cobblestone' }, unlockedBy: 2,
    result: { id: 'cobblestone_stairs', count: 4 }
  },
  {
    // Seven sticks: two rails of three with a rung laid across each end and the
    // middle. Minecraft's pattern, and its own count of three ladders out of
    // the seven. Three cells wide, so it wants the table like the chest does.
    id: 'ladder', pattern: ['S.S', 'SSS', 'S.S'], key: { S: 'stick' }, unlockedBy: 2,
    result: { id: 'ladder', count: 3 }
  },
  {
    // Minecraft's bow: three sticks bent into the arc and three strings down
    // the open side. The matcher is exact, so the mirror is written out too.
    id: 'bow', pattern: ['.SX', 'S.X', '.SX'], key: { S: 'stick', X: 'string' },
    unlockedBy: 2, result: { id: 'bow', count: 1 }
  },
  {
    id: 'bow_alt', pattern: ['XS.', 'X.S', 'XS.'], key: { S: 'stick', X: 'string' },
    unlockedBy: 2, result: { id: 'bow', count: 1 }
  },
  // The iron and diamond bows are the same arc with the sticks swapped for
  // ingots or diamonds, transmitted with the rest of their tier.
  {
    id: 'iron_bow', pattern: ['.SX', 'S.X', '.SX'], key: { S: 'iron_ingot', X: 'string' },
    unlockedBy: 3, result: { id: 'iron_bow', count: 1 }
  },
  {
    id: 'iron_bow_alt', pattern: ['XS.', 'X.S', 'XS.'], key: { S: 'iron_ingot', X: 'string' },
    unlockedBy: 3, result: { id: 'iron_bow', count: 1 }
  },
  {
    id: 'diamond_bow', pattern: ['.SX', 'S.X', '.SX'], key: { S: 'diamond', X: 'string' },
    unlockedBy: 4, result: { id: 'diamond_bow', count: 1 }
  },
  {
    id: 'diamond_bow_alt', pattern: ['XS.', 'X.S', 'XS.'], key: { S: 'diamond', X: 'string' },
    unlockedBy: 4, result: { id: 'diamond_bow', count: 1 }
  },
  {
    // Minecraft tips an arrow with flint, and this world has no gravel to
    // knap it from, so a chip of cobblestone stands in: tip, shaft, feather.
    // Eight a craft, twice Minecraft's, so the bow's ammunition costs a
    // feather for every eight shots rather than every four.
    id: 'arrows', pattern: ['C', 'S', 'F'],
    key: { C: 'cobblestone', S: 'stick', F: 'feather' },
    unlockedBy: 2, result: { id: 'arrow', count: 8 }
  },
  {
    // Minecraft's TNT: five gunpowder in an X with sand in the gaps. The
    // gunpowder only comes from creepers killed before they blow.
    id: 'tnt', pattern: ['GSG', 'SGS', 'GSG'], key: { G: 'gunpowder', S: 'sand' },
    unlockedBy: 2, result: { id: 'tnt', count: 1 }
  },
  {
    // Four arrows round a TNT make eight explosive arrows: an eighth of a
    // charge on each, enough to burst among a crowd without breaking ground.
    id: 'explosive_arrows', pattern: ['.A.', 'ATA', '.A.'],
    key: { A: 'arrow', T: 'tnt' },
    unlockedBy: 3, result: { id: 'explosive_arrow', count: 8 }
  },
  {
    // Two hides sewn round two pinches of gunpowder, two fleeces packed
    // between: four satchel charges, thrown by hand.
    id: 'satchel_charge', pattern: ['LGL', 'WGW'],
    key: { L: 'leather', G: 'gunpowder', W: 'wool' },
    unlockedBy: 2, result: { id: 'satchel_charge', count: 4 }
  }
];

/**
 * Minecraft's tool shapes: a head of two or three material cells over a stick
 * handle. Generated for every tier rather than written out twenty times.
 */
const TOOL_SHAPES = {
  pickaxe: ['XXX', '.S.', '.S.'],
  sword: ['X', 'X', 'S'],
  axe: ['XX', 'XS', '.S'],
  shovel: ['X', 'S', 'S'],
  hoe: ['XX', '.S', '.S']
};
const TOOL_MATERIALS = {
  wood: 'planks', stone: 'cobblestone', iron: 'iron_ingot', diamond: 'diamond'
};
// The beacon whose transmission teaches each tier's patterns: wood arrives with
// the survival kit, and better rock and metal follow further out from SP0.
const TOOL_BEACONS = { wood: 1, stone: 2, iron: 3, diamond: 4 };

for (const [tier, material] of Object.entries(TOOL_MATERIALS)) {
  for (const [kind, shape] of Object.entries(TOOL_SHAPES)) {
    RECIPES.push({
      id: tier + '_' + kind,
      pattern: shape.slice(),
      key: { X: material, S: 'stick' },
      unlockedBy: TOOL_BEACONS[tier],
      result: { id: tier + '_' + kind, count: 1 }
    });
  }
}

/**
 * Armour patterns, borrowed straight from Minecraft: eight cells ring a
 * chestplate, five make a helmet, seven make leggings, four make boots.
 */
const ARMOR_SHAPES = {
  helmet: ['XXX', 'X.X'],
  chestplate: ['X.X', 'XXX', 'XXX'],
  leggings: ['XXX', 'X.X', 'X.X'],
  boots: ['X.X', 'X.X']
};

for (const [tier, stats] of Object.entries(ARMOR_MATERIALS)) {
  for (const piece of ARMOR_PIECES) {
    RECIPES.push({
      id: tier + '_' + piece.piece,
      pattern: ARMOR_SHAPES[piece.piece].slice(),
      key: { X: stats.material },
      // Leather armour is part of beacon 2's husbandry package; iron and
      // diamond arrive with the metal tiers that cut them.
      unlockedBy: tier === 'leather' ? 2 : tier === 'iron' ? 3 : 4,
      result: { id: tier + '_' + piece.piece, count: 1 }
    });
  }
}

// Flowers turned into dyes, charcoal into black dye, secondary dye blends,
// and dyed wool blocks. All fit in the 2x2 pocket grid and arrive with
// beacon 1 alongside the bed and the survival kit.
for (const flower of FLOWERS) {
  RECIPES.push({
    id: 'dye_from_' + flower.key,
    shapeless: [flower.key],
    unlockedBy: 1,
    result: { id: flower.dye, count: 1 }
  });
}
RECIPES.push({
  id: 'dye_from_charcoal',
  shapeless: ['charcoal'],
  unlockedBy: 1,
  result: { id: 'black_dye', count: 1 }
});

const DYE_MIXES = [
  ['orange_dye', ['red_dye', 'yellow_dye']],
  ['pink_dye', ['red_dye', 'white_dye']],
  ['purple_dye', ['red_dye', 'blue_dye']],
  ['green_dye', ['yellow_dye', 'blue_dye']],
  ['cyan_dye', ['blue_dye', 'green_dye']],
  ['light_blue_dye', ['blue_dye', 'white_dye']],
  ['lime_dye', ['green_dye', 'white_dye']]
];
for (const [out, pair] of DYE_MIXES) {
  RECIPES.push({
    id: 'mix_' + out,
    shapeless: pair,
    unlockedBy: 1,
    result: { id: out, count: 2 }
  });
}

for (const c of DYE_COLORS) {
  if (c.key === 'white') continue;
  RECIPES.push({
    id: c.woolId,
    shapeless: ['wool', c.key + '_dye'],
    unlockedBy: 1,
    result: { id: c.woolId, count: 1 }
  });
}

/* ---------- What the beacons have transmitted ---------- */

/* How many beacon activations' worth of recipes the walker holds. A new world
 * starts at zero — nothing is known until the first transmission lands — and
 * the beacon layer raises the count as each monument lights. */
let beaconsTransmitted = 0;

/** The number of beacon transmissions received so far. */
export function recipesTransmitted() { return beaconsTransmitted; }

/** Records that beacon `count` transmissions have landed, and nothing less. */
export function setRecipesTransmitted(count) {
  beaconsTransmitted = Math.max(beaconsTransmitted, Math.trunc(Number(count) || 0));
  return beaconsTransmitted;
}

/** Whether a beacon has already put this recipe in the journal. */
export function recipeReceived(recipe) {
  return (recipe.unlockedBy ?? 0) <= beaconsTransmitted;
}

/** Every recipe the walker knows, in table order — the journal's shelf. */
export function receivedRecipes() {
  return RECIPES.filter(recipeReceived);
}

/* ---------- Reading a recipe whole ---------- */

/** A pattern's box: the widest row, and how many rows. */
export function patternSize(recipe) {
  if (recipe.shapeless) return { w: recipe.shapeless.length, h: 1 };
  return {
    w: Math.max(...recipe.pattern.map((row) => row.length)),
    h: recipe.pattern.length
  };
}

/** Anything three cells across or three tall wants the table's 3x3 grid. */
export function recipeNeedsTable(recipe) {
  if (recipe.shapeless) return recipe.shapeless.length > 4;
  const { w, h } = patternSize(recipe);
  return w >= 3 || h >= 3;
}

/** What one fold of a recipe uses up: item id to how many, one per cell. */
export function recipeIngredients(recipe) {
  const counts = new Map();
  if (recipe.shapeless) {
    for (const id of recipe.shapeless) counts.set(id, (counts.get(id) || 0) + 1);
    return counts;
  }
  for (const row of recipe.pattern) {
    for (const symbol of row) {
      if (symbol === '.') continue;
      const id = recipe.key[symbol];
      counts.set(id, (counts.get(id) || 0) + 1);
    }
  }
  return counts;
}

/**
 * How many times over a recipe could be folded from what `countOf(id)` says is
 * to hand. The caller says where the items are, so this layer never needs to
 * know a pack exists.
 */
export function timesAffordable(recipe, countOf) {
  let times = Infinity;
  for (const [id, need] of recipeIngredients(recipe)) {
    times = Math.min(times, Math.floor(countOf(id) / need));
    if (times <= 0) return 0;
  }
  return Number.isFinite(times) ? times : 0;
}

/** Trim a pattern to its non-empty bounding box. */
function trimPattern(pattern) {
  const width = Math.max(...pattern.map((row) => row.length));
  const padded = pattern.map((row) => row.padEnd(width, '.'));
  let minRow = padded.length;
  let maxRow = -1;
  let minCol = width;
  let maxCol = -1;

  for (let row = 0; row < padded.length; row++) {
    for (let col = 0; col < width; col++) {
      if (padded[row][col] === '.') continue;
      if (row < minRow) minRow = row;
      if (row > maxRow) maxRow = row;
      if (col < minCol) minCol = col;
      if (col > maxCol) maxCol = col;
    }
  }

  if (maxRow < 0) return [];
  return padded
    .slice(minRow, maxRow + 1)
    .map((row) => row.slice(minCol, maxCol + 1));
}

for (const recipe of RECIPES) {
  if (recipe.pattern) recipe.pattern = trimPattern(recipe.pattern);
}

function gridBounds(grid, size) {
  let minRow = size;
  let maxRow = -1;
  let minCol = size;
  let maxCol = -1;

  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (!grid[row * size + col]) continue;
      if (row < minRow) minRow = row;
      if (row > maxRow) maxRow = row;
      if (col < minCol) minCol = col;
      if (col > maxCol) maxCol = col;
    }
  }

  if (maxRow < 0) return null;
  return {
    minRow, maxRow, minCol, maxCol,
    width: maxCol - minCol + 1,
    height: maxRow - minRow + 1
  };
}

/**
 * Dynamic crafting rules that don't belong as hundreds of static rows:
 * - re-dyeing any wool block with any dye (including bleaching back to white wool);
 * - dyeing any armour piece (leather, iron or diamond, plain or enchanted) with
 *   one or more dyes, blending multiple dyes and keeping durability intact;
 * - washing a dyed armour piece clean with a water bucket.
 */
function matchDynamicRecipe(grid) {
  if (beaconsTransmitted < 1) return null;
  const filled = [];
  for (const slot of grid) {
    if (slot) filled.push(slot);
  }
  if (filled.length < 2) return null;

  // Re-dyeing a dyed wool block (or bleaching it back to plain white wool).
  if (filled.length === 2) {
    const a = ITEMS.get(filled[0].id);
    const b = ITEMS.get(filled[1].id);
    if (a && b) {
      const woolItem = a.wool ? a : (b.wool ? b : null);
      const dyeItem = a.kind === 'dye' ? a : (b.kind === 'dye' ? b : null);
      if (woolItem && dyeItem && dyeItem.woolId && dyeItem.woolId !== woolItem.id) {
        return {
          id: 'redye_' + dyeItem.woolId,
          dynamic: true,
          unlockedBy: 1,
          result: { id: dyeItem.woolId, count: 1 }
        };
      }
    }
  }

  // Washing dyed armour with a water bucket restores its undyed look.
  if (filled.length === 2) {
    const a = ITEMS.get(filled[0].id);
    const b = ITEMS.get(filled[1].id);
    if (a && b) {
      const armorSlot = a.kind === 'armor' ? filled[0] : (b.kind === 'armor' ? filled[1] : null);
      const bucketSlot = filled[0].id === 'water_bucket' ? filled[0]
        : (filled[1].id === 'water_bucket' ? filled[1] : null);
      if (armorSlot && armorSlot.dye && bucketSlot) {
        return {
          id: 'wash_armor',
          dynamic: true,
          washArmor: true,
          unlockedBy: 1,
          result: makeStack(armorSlot.id, 1, armorSlot.dur)
        };
      }
    }
  }

  // Dyeing any armour piece with one or more dyes in the grid.
  let armorSlot = null;
  const dyeHexes = [];
  for (const slot of filled) {
    const def = ITEMS.get(slot.id);
    if (!def) return null;
    if (def.kind === 'armor') {
      if (armorSlot) return null;
      armorSlot = slot;
    } else if (def.kind === 'dye') {
      dyeHexes.push(def.dyeColor);
    } else {
      return null;
    }
  }
  if (!armorSlot || dyeHexes.length === 0) return null;
  const dye = blendDyeColors(dyeHexes);
  return {
    id: 'dye_armor',
    dynamic: true,
    unlockedBy: 1,
    result: makeStack(armorSlot.id, 1, armorSlot.dur, undefined, dye)
  };
}

/** Return the first recipe matching the grid, or null. */
export function matchRecipe(grid, size) {
  const bounds = gridBounds(grid, size);
  if (!bounds) return null;

  for (const recipe of RECIPES) {
    // A pattern nobody has been told cannot be folded from memory: whatever
    // the grid holds, an unreceived recipe is simply not one of the answers.
    if (!recipeReceived(recipe)) continue;
    if (recipe.shapeless) {
      const slotCounts = new Map();
      let occupied = 0;
      for (const slot of grid) {
        if (!slot) continue;
        occupied++;
        slotCounts.set(slot.id, (slotCounts.get(slot.id) || 0) + 1);
      }
      if (occupied !== recipe.shapeless.length) continue;
      const needed = new Map();
      for (const itemId of recipe.shapeless) {
        needed.set(itemId, (needed.get(itemId) || 0) + 1);
      }
      let matches = needed.size === slotCounts.size;
      for (const [itemId, need] of needed) {
        if (slotCounts.get(itemId) !== need) {
          matches = false;
          break;
        }
      }
      if (matches) return recipe;
      continue;
    }

    const pattern = recipe.pattern;
    if (pattern.length !== bounds.height) continue;
    if (pattern[0].length !== bounds.width) continue;

    let matches = true;
    for (let row = 0; row < bounds.height && matches; row++) {
      for (let col = 0; col < bounds.width; col++) {
        const symbol = pattern[row][col];
        const slot = grid[(bounds.minRow + row) * size + (bounds.minCol + col)];
        if (symbol === '.') {
          if (slot) {
            matches = false;
            break;
          }
        } else if (!slot || slot.id !== recipe.key[symbol]) {
          matches = false;
          break;
        }
      }
    }

    if (matches) return recipe;
  }

  return matchDynamicRecipe(grid);
}

export function consumeCraftIngredients(grid, recipe = null) {
  for (let i = 0; i < grid.length; i++) {
    const slot = grid[i];
    if (!slot) continue;
    if (recipe && recipe.washArmor && slot.id === 'water_bucket') {
      grid[i] = makeStack('bucket', 1);
      continue;
    }
    slot.count -= 1;
    if (slot.count <= 0) grid[i] = null;
  }
}
