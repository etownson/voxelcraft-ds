/*
 * The texture atlas, painted once at load into a 256x256 canvas of 16x16 tiles.
 * Every surface in the world is a tile out of here, drawn procedurally so the
 * download stays small and the pixels stay crisp when magnified. Painting a tile
 * also records its index, which is what a block's tile number means.
 */

import * as THREE from 'three';
import { ATLAS_GRID, ATLAS_SIZE, ATLAS_TILE, clamp } from './config.js';
import { BLOCKS, DYE_COLORS } from './blocks.js';
import { hashString, mulberry32 } from './noise.js';

const TILE_ORDER = [
  'grass_top', 'grass_side', 'dirt', 'stone', 'cobblestone',
  'coal_ore', 'iron_ore', 'diamond_ore', 'sand', 'water', 'log_side', 'log_top',
  'planks', 'leaves', 'snow', 'crafting_table_top',
  'crafting_table_side', 'torch', 'bedrock',
  'furnace_top', 'furnace_side', 'furnace_front', 'furnace_front_lit',
  'glass', 'farmland_top', 'door_upper', 'door_lower',
  'bed_top', 'bed_side', 'bed_end', 'bed_pillow',
  'chest_top', 'chest_side', 'chest_front', 'ladder'
];
for (let stage = 0; stage < 10; stage++) TILE_ORDER.push('crack_' + stage);
// One tile per wheat growth stage, painted in a loop like the crack stages.
for (let stage = 0; stage < 8; stage++) TILE_ORDER.push('wheat_' + stage);
// The beacon monument's faces: a cased metal shell with a crystal socket in
// the middle, dim when the transmitter's machine waits and teal when it runs.
TILE_ORDER.push('beacon_side', 'beacon_top', 'beacon_side_lit', 'beacon_top_lit');
// Lava and the obsidian it hardens into join at the end, so no tile moves.
TILE_ORDER.push('lava', 'obsidian');
// The enchanting table's top and sides, after everything else for the same reason.
TILE_ORDER.push('enchanting_top', 'enchanting_side');
// TNT's three faces, last again.
TILE_ORDER.push('tnt_top', 'tnt_side', 'tnt_bottom');
// Surface flora tiles, appended last so no existing tile index shifts.
TILE_ORDER.push('wild_grass', 'wild_flower_gold', 'wild_flower_blue', 'wild_fern', 'desert_tuft');
TILE_ORDER.push('flower_poppy', 'flower_oxeye_daisy', 'flower_orange_tulip', 'flower_pink_tulip', 'flower_allium');
// Plain and dyed wool block tiles.
for (const c of DYE_COLORS) TILE_ORDER.push(c.woolId);

export const TILES = Object.create(null);
TILE_ORDER.forEach((name, index) => { TILES[name] = index; });

function generateAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_SIZE;
  canvas.height = ATLAS_SIZE;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(ATLAS_SIZE, ATLAS_SIZE);
  const data = image.data;

  function vary(rand, color, amount) {
    const d = (rand() * 2 - 1) * amount;
    return [
      clamp(Math.round(color[0] + d), 0, 255),
      clamp(Math.round(color[1] + d), 0, 255),
      clamp(Math.round(color[2] + d), 0, 255)
    ];
  }

  function pixelNoise(paint, rand, color, amount) {
    for (let y = 0; y < ATLAS_TILE; y++) {
      for (let x = 0; x < ATLAS_TILE; x++) {
        paint(x, y, vary(rand, color, amount));
      }
    }
  }

  function paintDirtBase(paint, rand) {
    // Warm earthy loam with hue-shifted cooler umber shadows and sunlit ochre pebbles.
    pixelNoise(paint, rand, [132, 92, 62], 8);
    for (let i = 0; i < 16; i++) {
      const x = (rand() * 16) | 0;
      const y = (rand() * 16) | 0;
      paint(x, y, vary(rand, [98, 66, 48], 6));
      if (rand() < 0.55) paint(x + 1, y, vary(rand, [104, 70, 50], 6));
    }
    for (let i = 0; i < 9; i++) {
      const x = (rand() * 15) | 0;
      const y = (rand() * 15) | 0;
      paint(x, y, vary(rand, [158, 128, 96], 7));
      if (rand() < 0.45) paint(x + 1, y + 1, vary(rand, [138, 114, 92], 6));
    }
  }

  function paintStoneBase(paint, rand) {
    // Layered cool-slate geological strata with warm highlights and shadowed seams.
    for (let y = 0; y < 16; y++) {
      const band = ((y >> 2) % 2 === 0 ? 4 : -4) + (y % 4 === 0 ? 3 : 0);
      for (let x = 0; x < 16; x++) {
        paint(x, y, vary(rand, [122 + band, 126 + band, 134 + band], 5));
      }
    }
    for (let i = 0; i < 16; i++) {
      const x = (rand() * 14) | 0;
      const y = (rand() * 15) | 0;
      const bright = rand() < 0.5;
      const c = vary(rand, bright ? [146, 149, 152] : [102, 107, 118], 5);
      paint(x, y, c);
      paint(x + 1, y, c);
      if (rand() < 0.4) paint(x + 2, y, c);
    }
    for (let i = 0; i < 4; i++) {
      let x = (rand() * 11) | 0;
      let y = (rand() * 12) | 0;
      const len = 3 + ((rand() * 4) | 0);
      for (let s = 0; s < len; s++) {
        paint(x, y, vary(rand, [88, 94, 108], 4));
        if (y > 0) paint(x, y - 1, vary(rand, [142, 146, 150], 4));
        if (rand() < 0.85) x++;
        if (rand() < 0.45) y++;
      }
    }
  }

  function paintStoneBlob(paint, rand, x0, y0, w, h) {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) {
        if (x < 0 || x > 15 || y < 0 || y > 15) continue;
        if ((x === x0 || x === x0 + w - 1) && (y === y0 || y === y0 + h - 1)) continue;
        let r = 128;
        let g = 131;
        let b = 138;
        if (y === y0) { r += 16; g += 15; b += 11; }
        if (x === x0) { r += 7; g += 7; b += 5; }
        if (y === y0 + h - 1) { r -= 19; g -= 16; b -= 11; }
        if (x === x0 + w - 1) { r -= 11; g -= 9; b -= 6; }
        paint(x, y, vary(rand, [r, g, b], 5));
      }
    }
  }

  /** Stone casing shared by the lit and unlit furnace faces. */
  function paintCasingBase(paint, rand) {
    pixelNoise(paint, rand, [118, 121, 128], 6);
    for (let i = 0; i < 14; i++) {
      paint((rand() * 16) | 0, (rand() * 16) | 0, vary(rand, [94, 98, 108], 6));
    }
    for (let i = 0; i < 16; i++) {
      const shade = vary(rand, [74, 78, 88], 4);
      paint(i, 0, shade);
      paint(i, 15, shade);
      paint(0, i, shade);
      paint(15, i, shade);
    }
  }

  function paintOreCluster(paint, rand, cx, cy, colors, size) {
    for (let dy = 0; dy < size; dy++) {
      for (let dx = 0; dx < size; dx++) {
        if (dx === 0 && dy === size - 1 && rand() < 0.35) continue;
        paint(cx + dx, cy + dy, vary(rand, colors[(rand() * colors.length) | 0], 7));
      }
    }
    // Recessed dark shadow below the vein and bright facet catch-light on top-left.
    if (cy + size < 16) paint(cx, cy + size, [82, 86, 98]);
    paint(cx, cy, colors[colors.length - 1]);
    paint(cx + size - 1, cy + size - 1, colors[0]);
  }

  // The ancient-relic beacon shell: dark brushed gunmetal-slate alloy framed
  // with inlaid antique-brass corner brackets and subtle circuit seams.
  function paintBeaconShell(paint, rand) {
    pixelNoise(paint, rand, [74, 84, 98], 5);
    for (let i = 0; i < 16; i++) {
      paint((rand() * 16) | 0, (rand() * 16) | 0, vary(rand, [58, 66, 80], 5));
    }
    // Outer forged slate bevel + subtle brass inlay border.
    for (let i = 0; i < 16; i++) {
      const outer = vary(rand, [42, 48, 60], 4);
      paint(i, 0, outer);
      paint(i, 15, outer);
      paint(0, i, outer);
      paint(15, i, outer);
    }
    for (let i = 2; i < 14; i++) {
      const brass = vary(rand, [166, 134, 74], 7);
      const darkSeam = vary(rand, [48, 54, 68], 4);
      paint(i, 1, darkSeam);
      paint(i, 14, darkSeam);
      paint(1, i, darkSeam);
      paint(14, i, darkSeam);
      if (i <= 4 || i >= 11) {
        paint(i, 2, brass);
        paint(i, 13, brass);
        paint(2, i, brass);
        paint(13, i, brass);
      }
    }
    // Corner relic clasps in bright burnished brass.
    for (const [bx, by] of [[2, 2], [12, 2], [2, 12], [12, 12]]) {
      paint(bx, by, vary(rand, [218, 184, 108], 6));
      paint(bx + 1, by, vary(rand, [186, 152, 82], 6));
      paint(bx, by + 1, vary(rand, [186, 152, 82], 6));
      paint(bx + 1, by + 1, vary(rand, [130, 102, 54], 5));
    }
  }

  // The ancient crystal resonator in the heart of every beacon face.
  function paintBeaconSocket(paint, rand, lit) {
    for (let y = 5; y < 11; y++) {
      for (let x = 5; x < 11; x++) {
        if (x === 5 || x === 10 || y === 5 || y === 10) {
          paint(x, y, vary(rand, lit ? [126, 168, 182] : [44, 52, 66], 5));
          continue;
        }
        if (lit) {
          const dist = Math.abs(x - 7.5) + Math.abs(y - 7.5);
          const glow = clamp(1 - dist / 4.2, 0.25, 1);
          paint(x, y, vary(rand, [
            Math.round(96 + 150 * glow),
            Math.round(212 + 42 * glow),
            Math.round(226 + 29 * glow)
          ], 7));
        } else {
          paint(x, y, vary(rand, [34, 58, 70], 6));
        }
      }
    }
    // Four cardinal energy conduits radiating from the resonator socket.
    for (const step of [2, 3, 4, 11, 12, 13]) {
      const conduit = lit
        ? vary(rand, [120, 232, 246], 8)
        : vary(rand, [46, 72, 84], 5);
      paint(7, step, conduit);
      paint(8, step, conduit);
      paint(step, 7, conduit);
      paint(step, 8, conduit);
    }
    if (lit) {
      paint(7, 7, [242, 254, 255]);
      paint(8, 7, [232, 252, 255]);
      paint(7, 8, [232, 252, 255]);
      paint(8, 8, [210, 248, 255]);
    } else {
      paint(7, 7, vary(rand, [74, 116, 130], 6));
      paint(8, 8, vary(rand, [52, 84, 96], 6));
    }
  }

  const painters = {
    grass_top(paint, rand) {
      // Painterly turf base calibrated to pair cleanly with biome vertex tinting.
      pixelNoise(paint, rand, [104, 160, 68], 8);
      for (let i = 0; i < 24; i++) {
        const x = (rand() * 16) | 0;
        const y = (rand() * 16) | 0;
        paint(x, y, vary(rand, [80, 132, 56], 7));
      }
      for (let i = 0; i < 16; i++) {
        const x = (rand() * 16) | 0;
        const y = (rand() * 13) | 0;
        const len = 2 + ((rand() * 3) | 0);
        for (let s = 0; s < len; s++) {
          const tip = s === 0;
          paint(x, y + s, vary(rand, tip ? [136, 194, 88] : [114, 174, 74], 7));
        }
      }
    },

    grass_side(paint, rand) {
      paintDirtBase(paint, rand);
      for (let x = 0; x < 16; x++) {
        const depth = 3 + (rand() < 0.45 ? 1 : 0) + (rand() < 0.2 ? 1 : 0);
        for (let y = 0; y < depth; y++) {
          const base = y === 0 ? [122, 180, 78] : [96, 152, 62];
          paint(x, y, vary(rand, base, 8));
        }
        // Subtle shadowed overhang beneath the grass lip.
        if (depth < 15) paint(x, depth, vary(rand, [76, 56, 40], 6));
        if (rand() < 0.45) paint(x, depth, vary(rand, [74, 126, 52], 7));
        if (rand() < 0.16 && depth < 6) paint(x, depth + 1, vary(rand, [64, 110, 48], 6));
      }
    },

    dirt(paint, rand) {
      paintDirtBase(paint, rand);
    },

    stone(paint, rand) {
      paintStoneBase(paint, rand);
    },

    cobblestone(paint, rand) {
      pixelNoise(paint, rand, [64, 68, 78], 5);
      paintStoneBlob(paint, rand, 1, 1, 6, 5);
      paintStoneBlob(paint, rand, 8, 1, 7, 5);
      paintStoneBlob(paint, rand, 1, 7, 4, 4);
      paintStoneBlob(paint, rand, 6, 7, 5, 4);
      paintStoneBlob(paint, rand, 12, 7, 3, 4);
      paintStoneBlob(paint, rand, 1, 12, 7, 3);
      paintStoneBlob(paint, rand, 9, 12, 6, 3);
      // A few weathered warm-ochre mineral flecks so walls feel hand-dressed.
      for (let i = 0; i < 6; i++) {
        paint((rand() * 14 + 1) | 0, (rand() * 14 + 1) | 0, vary(rand, [118, 124, 110], 7));
      }
    },

    coal_ore(paint, rand) {
      paintStoneBase(paint, rand);
      paintOreCluster(paint, rand, 3, 3, [[38, 38, 42], [58, 58, 64], [24, 24, 27]], 2);
      paintOreCluster(paint, rand, 10, 2, [[38, 38, 42], [58, 58, 64], [24, 24, 27]], 3);
      paintOreCluster(paint, rand, 5, 10, [[38, 38, 42], [58, 58, 64], [24, 24, 27]], 2);
      paintOreCluster(paint, rand, 12, 11, [[38, 38, 42], [58, 58, 64], [24, 24, 27]], 2);
    },

    iron_ore(paint, rand) {
      paintStoneBase(paint, rand);
      const ironColors = [[150, 104, 62], [188, 140, 92], [210, 166, 112], [224, 196, 148]];
      paintOreCluster(paint, rand, 3, 4, ironColors, 2);
      paintOreCluster(paint, rand, 9, 2, ironColors, 3);
      paintOreCluster(paint, rand, 6, 11, ironColors, 2);
      paintOreCluster(paint, rand, 12, 10, ironColors, 2);
    },

    diamond_ore(paint, rand) {
      paintStoneBase(paint, rand);
      const diamondColors = [[58, 190, 202], [98, 224, 232], [150, 242, 246], [34, 152, 172]];
      paintOreCluster(paint, rand, 3, 3, diamondColors, 2);
      paintOreCluster(paint, rand, 10, 2, diamondColors, 3);
      paintOreCluster(paint, rand, 5, 10, diamondColors, 2);
      paintOreCluster(paint, rand, 12, 11, diamondColors, 2);
    },

    sand(paint, rand) {
      // Sun-warmed dune ripples with soft golden crests and ochre troughs.
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 16; x++) {
          const wave = Math.sin((y * 0.78 + Math.sin(x * 0.4) * 1.1));
          const r = Math.round(224 + wave * 12);
          const g = Math.round(202 + wave * 11);
          const b = Math.round(142 + wave * 9);
          paint(x, y, vary(rand, [r, g, b], 5));
        }
      }
      for (let i = 0; i < 16; i++) {
        paint((rand() * 16) | 0, (rand() * 16) | 0, vary(rand, [242, 228, 178], 5));
      }
    },

    water(paint, rand) {
      // Luminous turquoise-cerulean base that pairs with Fresnel sky reflection.
      pixelNoise(paint, rand, [44, 122, 184], 6);
      for (const row of [2, 7, 12]) {
        for (let x = 0; x < 16; x++) {
          if (rand() < 0.76) paint(x, row, vary(rand, [76, 162, 214], 7));
          if (rand() < 0.32 && row + 1 < 16) paint(x, row + 1, vary(rand, [96, 184, 228], 6));
        }
      }
      for (let i = 0; i < 12; i++) {
        paint((rand() * 16) | 0, (rand() * 16) | 0, vary(rand, [30, 96, 158], 6));
      }
    },

    log_side(paint, rand) {
      // Richer grooved bark with cool shadowed fissures and warm sunlit ridges.
      pixelNoise(paint, rand, [96, 68, 42], 6);
      for (let i = 0; i < 14; i++) {
        const x = (rand() * 16) | 0;
        const y0 = (rand() * 8) | 0;
        const tone = vary(rand, [68, 46, 30], 5);
        for (let y = y0; y < 16; y++) {
          if (rand() < 0.82) paint(x, y, tone);
        }
      }
      for (let i = 0; i < 10; i++) {
        const x = (rand() * 16) | 0;
        const y0 = (rand() * 10) | 0;
        const tone = vary(rand, [126, 92, 56], 6);
        for (let y = y0; y < 16; y++) {
          if (rand() < 0.6) paint(x, y, tone);
        }
      }
      for (let i = 0; i < 4; i++) {
        const y = (rand() * 16) | 0;
        for (let x = 0; x < 16; x++) {
          if (rand() < 0.22) paint(x, y, vary(rand, [60, 40, 26], 4));
        }
      }
    },

    log_top(paint, rand) {
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 16; x++) {
          const dx = x - 7.5;
          const dy = y - 7.5;
          const d = Math.sqrt(dx * dx + dy * dy);
          let color;
          if (d > 7.3) color = [92, 66, 40];
          else if (d < 1.1) color = [112, 82, 48];
          else if (Math.floor(d) % 2 === 0) color = [176, 138, 88];
          else color = [151, 116, 70];
          paint(x, y, vary(rand, color, 7));
        }
      }
      paint(7, 7, [96, 70, 44]);
      paint(8, 8, [96, 70, 44]);
    },

    planks(paint, rand) {
      // Warm golden-oak boards with crisp upper bevels, cool shadowed seams and pegs.
      for (let y = 0; y < 16; y++) {
        const board = y >> 2;
        const boardTone = [6, -5, 3, -8][board];
        const edgeLift = (y % 4 === 0) ? 10 : 0;
        for (let x = 0; x < 16; x++) {
          paint(x, y, vary(rand, [
            174 + boardTone + edgeLift,
            134 + boardTone + edgeLift * 0.85,
            82 + boardTone + edgeLift * 0.55
          ], 5));
        }
      }
      for (const y of [3, 7, 11, 15]) {
        for (let x = 0; x < 16; x++) {
          paint(x, y, vary(rand, [106, 76, 46], 4));
        }
      }
      // Staggered vertical board joints and carpenter pegs.
      for (const [bx, row] of [[6, 0], [13, 1], [3, 2], [10, 3]]) {
        for (let dy = 0; dy < 3; dy++) {
          paint(bx, row * 4 + dy, vary(rand, [112, 82, 50], 4));
        }
        paint((bx + 1) & 15, row * 4 + 1, vary(rand, [122, 92, 56], 4));
      }
    },

    leaves(paint, rand) {
      // Painterly leaf frond clusters with cool-shadowed undersides and sunlit tips.
      const dark = [46, 98, 44];
      const mid = [68, 130, 52];
      const lit = [98, 164, 68];
      const hi = [122, 188, 84];
      for (let i = 0; i < 42; i++) {
        const cx = (rand() * 16) | 0;
        const cy = (rand() * 16) | 0;
        const tone = i < 14 ? dark : (i < 30 ? mid : (i < 38 ? lit : hi));
        paint(cx, cy, vary(rand, tone, 7));
        paint((cx + 1) & 15, cy, vary(rand, tone, 7));
        paint(cx, (cy + 1) & 15, vary(rand, dark, 6));
        if (rand() < 0.5) paint((cx + 1) & 15, (cy + 1) & 15, vary(rand, mid, 6));
      }
      // Leave crisp dappled sky gaps so canopies breathe against sunlight.
      for (let i = 0; i < 18; i++) {
        const gx = (rand() * 16) | 0;
        const gy = (rand() * 16) | 0;
        paint(gx, gy, [0, 0, 0], 0);
      }
    },

    snow(paint, rand) {
      pixelNoise(paint, rand, [244, 248, 252], 4);
      for (let i = 0; i < 16; i++) {
        paint((rand() * 16) | 0, (rand() * 16) | 0, vary(rand, [219, 231, 243], 5));
      }
    },

    crafting_table_top(paint, rand) {
      pixelNoise(paint, rand, [162, 126, 78], 5);
      for (let i = 0; i < 16; i++) {
        paint(i, 0, vary(rand, [96, 70, 40], 4));
        paint(i, 15, vary(rand, [96, 70, 40], 4));
        paint(0, i, vary(rand, [96, 70, 40], 4));
        paint(15, i, vary(rand, [96, 70, 40], 4));
        paint(5, i, vary(rand, [112, 82, 48], 4));
        paint(10, i, vary(rand, [112, 82, 48], 4));
        paint(i, 5, vary(rand, [112, 82, 48], 4));
        paint(i, 10, vary(rand, [112, 82, 48], 4));
      }
      // Hammer glyph
      paint(2, 2, [92, 92, 96]);
      paint(3, 2, [92, 92, 96]);
      paint(4, 2, [112, 112, 116]);
      paint(3, 3, [110, 80, 46]);
      paint(3, 4, [110, 80, 46]);
      // Saw glyph
      paint(7, 7, [176, 176, 182]);
      paint(8, 7, [176, 176, 182]);
      paint(8, 8, [160, 160, 166]);
      paint(9, 8, [160, 160, 166]);
      // Shears glyph
      paint(12, 12, [188, 188, 194]);
      paint(13, 13, [188, 188, 194]);
      paint(13, 12, [150, 150, 156]);
      paint(12, 13, [150, 150, 156]);
    },

    crafting_table_side(paint, rand) {
      pixelNoise(paint, rand, [152, 118, 72], 5);
      for (let i = 0; i < 16; i++) {
        paint(i, 0, vary(rand, [92, 66, 38], 4));
        paint(i, 1, vary(rand, [108, 78, 44], 4));
        paint(i, 15, vary(rand, [92, 66, 38], 4));
        paint(0, i, vary(rand, [98, 72, 42], 4));
        paint(15, i, vary(rand, [98, 72, 42], 4));
      }
      for (let y = 3; y < 14; y++) {
        paint(4, y, vary(rand, [106, 78, 46], 4));
        paint(11, y, vary(rand, [106, 78, 46], 4));
      }
      // Saw blade
      for (let i = 0; i < 5; i++) paint(5 + i, 5 + i, vary(rand, [180, 180, 186], 5));
      // Hammer
      paint(4, 10, [96, 70, 42]);
      paint(4, 11, [96, 70, 42]);
      paint(3, 12, [128, 128, 132]);
      paint(4, 12, [128, 128, 132]);
      paint(5, 12, [144, 144, 148]);
    },

    torch(paint, rand) {
      // Transparent background; only the handle and flame are painted.
      for (let y = 7; y < 16; y++) {
        paint(7, y, vary(rand, [108, 76, 42], 6));
        paint(8, y, vary(rand, [126, 90, 50], 6));
      }
      for (let y = 3; y < 7; y++) {
        for (let x = 6; x < 10; x++) {
          paint(x, y, vary(rand, [244, 178, 64], 10));
        }
      }
      for (let y = 2; y < 7; y++) {
        for (let x = 7; x < 9; x++) {
          paint(x, y, vary(rand, [255, 238, 160], 8));
        }
      }
      paint(7, 1, [255, 246, 190]);
      paint(8, 1, [255, 246, 190]);
      paint(6, 4, [255, 220, 110]);
      paint(9, 4, [255, 220, 110]);
      paint(7, 7, [255, 250, 220]);
      paint(8, 7, [255, 244, 190]);
    },

    furnace_top(paint, rand) {
      pixelNoise(paint, rand, [122, 122, 124], 7);
      for (let i = 0; i < 26; i++) {
        paint((rand() * 16) | 0, (rand() * 16) | 0, vary(rand, [96, 96, 98], 6));
      }
      // The cast-iron rim Minecraft draws around the top face.
      for (let i = 0; i < 16; i++) {
        const shade = vary(rand, [78, 78, 80], 5);
        paint(i, 0, shade);
        paint(i, 15, shade);
        paint(0, i, shade);
        paint(15, i, shade);
      }
    },

    furnace_side(paint, rand) {
      pixelNoise(paint, rand, [124, 124, 126], 6);
      for (let i = 0; i < 18; i++) {
        paint((rand() * 16) | 0, (rand() * 16) | 0, vary(rand, [100, 100, 102], 6));
      }
      for (let i = 0; i < 16; i++) {
        const shade = vary(rand, [84, 84, 86], 4);
        paint(i, 0, shade);
        paint(i, 15, shade);
        paint(0, i, shade);
        paint(15, i, shade);
      }
      // Rivet row along the bottom, the tell of a furnace casing.
      for (let x = 2; x < 15; x += 3) {
        paint(x, 13, vary(rand, [88, 88, 90], 4));
        paint(x, 12, vary(rand, [148, 148, 150], 5));
      }
    },

    furnace_front(paint, rand) {
      paintCasingBase(paint, rand);
      // Dark arched opening, cold until the furnace is lit.
      for (let y = 7; y < 14; y++) {
        const inset = y < 9 ? 2 : 1;
        for (let x = 4 + inset; x < 12 - inset; x++) {
          paint(x, y, vary(rand, [38, 38, 40], 4));
        }
      }
      for (let x = 5; x < 11; x++) paint(x, 6, vary(rand, [70, 70, 72], 4));
      for (let x = 4; x < 12; x++) paint(x, 14, vary(rand, [86, 86, 88], 4));
    },

    furnace_front_lit(paint, rand) {
      paintCasingBase(paint, rand);
      // Same arch, but the fire inside lights the opening and the rim.
      for (let y = 7; y < 14; y++) {
        const inset = y < 9 ? 2 : 1;
        for (let x = 4 + inset; x < 12 - inset; x++) {
          const heat = (y - 6) / 8;
          const base = [
            40 + Math.round(190 * heat),
            36 + Math.round(110 * heat),
            34 + Math.round(20 * heat)
          ];
          paint(x, y, vary(rand, base, 10));
        }
      }
      for (let x = 5; x < 11; x++) {
        paint(x, 6, vary(rand, [150, 92, 40], 12));
      }
      for (let x = 4; x < 12; x++) paint(x, 14, vary(rand, [210, 150, 62], 14));
      for (let y = 8; y < 13; y += 2) {
        paint(4, y, vary(rand, [240, 186, 82], 12));
        paint(11, y, vary(rand, [240, 186, 82], 12));
      }
    },

    beacon_side(paint, rand) {
      paintBeaconShell(paint, rand);
      paintBeaconSocket(paint, rand, false);
    },

    beacon_top(paint, rand) {
      paintBeaconShell(paint, rand);
      // The socket seen from above: a ring rather than a band, the emitter
      // pointing at the sky the way the beam will when it runs.
      paintBeaconSocket(paint, rand, false);
    },

    beacon_side_lit(paint, rand) {
      paintBeaconShell(paint, rand);
      paintBeaconSocket(paint, rand, true);
    },

    beacon_top_lit(paint, rand) {
      paintBeaconShell(paint, rand);
      paintBeaconSocket(paint, rand, true);
      for (let x = 7; x < 9; x++) paint(x, 7, vary(rand, [236, 252, 255], 6));
    },

    glass(paint, rand) {
      // Cutout material: the middle stays clear and only the frame plus a
      // couple of highlight streaks are painted, the way Minecraft draws glass.
      for (let i = 0; i < 16; i++) {
        const edge = vary(rand, [190, 220, 232], 7);
        paint(i, 0, edge);
        paint(i, 15, edge);
        paint(0, i, edge);
        paint(15, i, edge);
      }
      // A faint inner lip on the top and left only, which is what gives the
      // pane its sense of thickness.
      for (let i = 1; i < 15; i++) {
        paint(i, 1, vary(rand, [206, 232, 240], 6));
        paint(1, i, vary(rand, [206, 232, 240], 6));
      }
      // The two highlight streaks, drawn as clean diagonals rather than noise.
      for (let i = 0; i < 9; i++) {
        paint(3 + i, 13 - i, vary(rand, [234, 246, 250], 5));
      }
      for (let i = 0; i < 5; i++) {
        paint(9 + i, 6 - i, vary(rand, [242, 250, 252], 4));
      }
      for (let i = 0; i < 4; i++) {
        paint(2 + i, 3, vary(rand, [220, 238, 244], 6));
      }
    },

    farmland_top(paint, rand) {
      paintDirtBase(paint, rand);
      // Four dry furrows running across the tile, drawn darker and drier than
      // plain dirt so a tilled field reads from the air.
      for (let row = 0; row < 4; row++) {
        const y = 2 + row * 4;
        for (let x = 0; x < 16; x++) {
          paint(x, y, vary(rand, [86, 58, 36], 7));
          if (x % 3 === 0) paint(x, y + 1, vary(rand, [104, 72, 46], 7));
        }
      }
      for (let i = 0; i < 12; i++) {
        paint((rand() * 16) | 0, (rand() * 16) | 0, vary(rand, [122, 88, 58], 6));
      }
    },

    bedrock(paint, rand) {
      pixelNoise(paint, rand, [74, 74, 76], 10);
      for (let i = 0; i < 6; i++) {
        const x = (rand() * 14) | 0;
        const y = (rand() * 14) | 0;
        paint(x, y, vary(rand, [30, 30, 33], 6));
        paint(x + 1, y, vary(rand, [30, 30, 33], 6));
        if (rand() < 0.6) paint(x, y + 1, vary(rand, [30, 30, 33], 6));
        if (rand() < 0.5) paint(x + 1, y + 1, vary(rand, [38, 38, 41], 6));
      }
      for (let i = 0; i < 12; i++) {
        paint((rand() * 16) | 0, (rand() * 16) | 0, vary(rand, [104, 104, 108], 6));
      }
    }
  };

  for (let stage = 0; stage < 10; stage++) {
    painters['crack_' + stage] = (paint, rand) => {
      if (stage === 0) return;
      const rays = 2 + stage;
      for (let i = 0; i < rays; i++) {
        const angle = i * 2.399963 + 0.35;
        const len = 2 + stage * 0.85 + (i % 3);
        for (let t = 1; t <= len; t++) {
          const x = Math.round(7.5 + Math.cos(angle) * t);
          const y = Math.round(7.5 + Math.sin(angle) * t);
          if (x >= 0 && x < 16 && y >= 0 && y < 16) {
            paint(x, y, vary(rand, [22, 22, 24], 6), 200);
          }
        }
        if (stage > 5 && i % 2 === 0) {
          const bx = Math.round(7.5 + Math.cos(angle) * (len - 1));
          const by = Math.round(7.5 + Math.sin(angle) * (len - 1));
          paint(bx + 1, by, [22, 22, 24], 160);
          paint(bx, by + 1, [22, 22, 24], 160);
        }
      }
    };
  }

  // Wheat is drawn on crossed quads, so only the plant itself is painted and
  // the rest of each tile stays clear. Four thin shoots grow taller, lean over
  // and fill out a golden ear as the stages run on, topping out around three
  // quarters of the block so a ripe field still shows sky between the ears.
  const WHEAT_HEIGHTS = [2, 4, 5, 7, 8, 10, 11, 12];
  for (let stage = 0; stage < 8; stage++) {
    painters['wheat_' + stage] = (paint, rand) => {
      const height = WHEAT_HEIGHTS[stage];
      const top = 15 - height;
      const ripening = stage >= 5;
      const stalk = ripening ? [188, 170, 92] : [76, 142, 62];
      const leaf = ripening ? [156, 140, 70] : [56, 116, 48];
      const grain = [228, 208, 122];

      for (const base of [2, 6, 10, 14]) {
        const lean = stage >= 4 && rand() < 0.45 ? (rand() < 0.5 ? -1 : 1) : 0;
        for (let y = 0; y < height; y++) {
          const x = base + (y >= height - 3 ? lean : 0);
          paint(x, 15 - y, vary(rand, stalk, 12));
        }
        if (stage >= 2) {
          // A pair of leaves branching off the upper stalk.
          paint(base - 1, top + 3, vary(rand, leaf, 10));
          paint(base + 1, top + 2, vary(rand, leaf, 10));
        }
        if (stage >= 5) {
          // The ear: two pixels of grain wide, tapering to a point at the tip.
          for (let y = height - 1; y >= height - 5; y--) {
            const x = base + (y >= height - 2 ? lean : 0);
            paint(x, 15 - y, vary(rand, grain, 10));
            if (y < height - 1) paint(x + 1, 15 - y, vary(rand, grain, 8));
          }
        }
        if (stage >= 6 && top - 1 >= 0) {
          // A single awn reaching up from the ear.
          paint(base + lean, top - 1, vary(rand, grain, 6));
        }
      }
    };
  }

  // A door leaf painted across two tiles that meet at the cell boundary:
  // upright stiles down the sides, a rail across the top, a planked panel,
  // and a brass knob on the lower leaf. The wood runs a shade darker than
  // planks so a door does not merge into the wall beside it.
  function paintDoorLeaf(paint, rand, isTop) {
    const frame = [110, 80, 46];
    const base = [162, 124, 76];
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        paint(x, y, vary(rand, base, 5));
      }
    }
    // Vertical planking through the middle of the leaf, a thin seam every
    // four pixels. The upper leaf leaves room for the top rail to return.
    for (let y = isTop ? 2 : 0; y < 16; y++) {
      for (let x = 2; x < 14; x++) {
        if (x % 4 === 3) paint(x, y, vary(rand, [130, 98, 58], 4));
      }
    }
    for (let y = 0; y < 16; y++) {
      for (const x of [0, 1, 14, 15]) paint(x, y, vary(rand, frame, 4));
    }
    if (isTop) {
      for (let x = 0; x < 16; x++) paint(x, 0, vary(rand, frame, 4));
      paint(3, 1, vary(rand, frame, 4));
      paint(12, 1, vary(rand, frame, 4));
    } else {
      // A bottom rail and the knob sitting at mid-door height.
      for (let y = 13; y < 16; y++) {
        for (let x = 0; x < 16; x++) paint(x, y, vary(rand, frame, 4));
      }
      for (let y = 4; y < 7; y++) {
        paint(12, y, [210, 172, 84]);
        paint(13, y, [186, 148, 68]);
      }
      paint(12, 4, [240, 210, 130]);
    }
  }
  painters.door_lower = (paint, rand) => paintDoorLeaf(paint, rand, false);
  painters.door_upper = (paint, rand) => paintDoorLeaf(paint, rand, true);

  // A bed reads in three tiles: a red blanket for the top and long sides,
  // a plain wooden board for the foot and head ends, and a white pillow for
  // the head cell. The blanket keeps a fold line so the slab has a grain.
  const BED_BLANKET = [178, 46, 46];
  const BED_WOOD = [122, 90, 54];
  function paintBedSide(paint, rand) {
    // Wooden rail along the bottom, blanket over the rest.
    for (let y = 12; y < 16; y++) {
      for (let x = 0; x < 16; x++) paint(x, y, vary(rand, BED_WOOD, 5));
    }
    for (let y = 1; y < 12; y++) {
      for (let x = 0; x < 16; x++) paint(x, y, vary(rand, BED_BLANKET, 7));
    }
    for (let x = 0; x < 16; x++) paint(x, 12, vary(rand, [142, 106, 64], 4));
    // A hem where the blanket hangs over the frame, and one fold seam.
    for (let x = 0; x < 16; x++) paint(x, 11, vary(rand, [152, 36, 38], 4));
    for (let y = 1; y < 11; y++) paint(11, y, vary(rand, [156, 38, 40], 4));
    for (let x = 0; x < 16; x++) paint(x, 0, vary(rand, BED_WOOD, 5));
  }
  painters.bed_side = paintBedSide;

  function paintBedTop(paint, rand) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) paint(x, y, vary(rand, BED_BLANKET, 7));
    }
    // Wooden rims at the two ends of the cell, fold across the middle.
    for (let x = 0; x < 16; x++) {
      paint(x, 0, vary(rand, BED_WOOD, 5));
      paint(x, 15, vary(rand, BED_WOOD, 5));
    }
    for (let y = 1; y < 15; y++) paint(11, y, vary(rand, [156, 38, 40], 4));
    for (let y = 1; y < 15; y++) paint(3, y, vary(rand, [196, 60, 56], 5));
  }
  painters.bed_top = paintBedTop;

  function paintBedEnd(paint, rand) {
    // Vertical plank boards with a rail across the top, like a small fence.
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) paint(x, y, vary(rand, BED_WOOD, 5));
    }
    for (let x = 3; x < 16; x += 4) {
      for (let y = 0; y < 16; y++) paint(x, y, vary(rand, [100, 72, 42], 4));
    }
    for (let x = 0; x < 16; x++) {
      paint(x, 0, vary(rand, [142, 106, 64], 4));
      paint(x, 1, vary(rand, [142, 106, 64], 4));
    }
  }
  painters.bed_end = paintBedEnd;

  function paintBedPillow(paint, rand) {
    // A plump white pillow: pale centre, soft grey edges, a seam near the top.
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) paint(x, y, vary(rand, [214, 216, 222], 6));
    }
    for (let x = 0; x < 16; x++) {
      paint(x, 0, vary(rand, [188, 190, 198], 5));
      paint(x, 1, vary(rand, [232, 234, 240], 5));
    }
    for (let y = 0; y < 16; y++) {
      paint(0, y, vary(rand, [188, 190, 198], 5));
      paint(15, y, vary(rand, [188, 190, 198], 5));
    }
    for (let x = 2; x < 14; x++) paint(x, 5, vary(rand, [240, 242, 246], 4));
  }
  painters.bed_pillow = paintBedPillow;

  // A chest reads as a banded crate: planks ringed with a dark rim at the
  // edges, a lid held shut across the top quarter of the box, and an iron
  // hasp over the seam on the face turned towards you. The wood sits a shade
  // lighter than a door's so the box never merges into a plank wall.
  const CHEST_WOOD = [176, 138, 84];
  const CHEST_SEAM = [140, 106, 60];
  const CHEST_RIM = [104, 74, 40];

  /** Body shared by the chest's side and front: lid above, planks below. */
  function paintChestBody(paint, rand) {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) paint(x, y, vary(rand, CHEST_WOOD, 6));
    }
    // The lid's boards lie flat, then a dark seam divides them from the
    // upright planking of the body below.
    for (let x = 0; x < 16; x++) {
      if (x % 5 === 2) {
        for (let y = 0; y < 4; y++) paint(x, y, vary(rand, CHEST_SEAM, 4));
      }
      paint(x, 4, vary(rand, CHEST_RIM, 4));
    }
    for (let y = 5; y < 15; y++) {
      for (let x = 2; x < 14; x++) {
        if (x % 4 === 3) paint(x, y, vary(rand, CHEST_SEAM, 4));
      }
    }
    // Rim down both edges and along the foot, the corner battens of the crate.
    for (let y = 0; y < 16; y++) {
      paint(0, y, vary(rand, CHEST_RIM, 4));
      paint(15, y, vary(rand, CHEST_RIM, 4));
    }
    for (let x = 0; x < 16; x++) paint(x, 15, vary(rand, CHEST_RIM, 4));
  }

  painters.chest_side = paintChestBody;

  painters.chest_front = (paint, rand) => {
    paintChestBody(paint, rand);
    // Iron strap down from the lid's edge into a lock plate straddling the
    // seam, with a dark keyhole punched through the plate.
    for (let y = 0; y < 7; y++) {
      paint(7, y, vary(rand, [118, 120, 128], 6));
      paint(8, y, vary(rand, [92, 94, 102], 6));
    }
    for (let x = 6; x < 10; x++) {
      for (let y = 6; y < 11; y++) paint(x, y, vary(rand, [108, 110, 118], 6));
    }
    for (const x of [6, 9]) {
      for (const y of [6, 10]) paint(x, y, vary(rand, [70, 72, 80], 5));
    }
    paint(7, 8, vary(rand, [36, 36, 42], 3));
    paint(8, 8, vary(rand, [36, 36, 42], 3));
    paint(7, 9, vary(rand, [36, 36, 42], 3));
    paint(8, 9, vary(rand, [36, 36, 42], 3));
    paint(7, 7, vary(rand, [168, 170, 180], 8));
  };

  painters.chest_top = (paint, rand) => {
    // The lid seen from above: boards across the middle, dark battens along
    // the edges, the same palette as the box below it.
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) paint(x, y, vary(rand, CHEST_WOOD, 6));
    }
    for (let y = 0; y < 16; y++) {
      if (y % 5 === 2) {
        for (let x = 1; x < 15; x++) paint(x, y, vary(rand, CHEST_SEAM, 4));
      }
    }
    for (let i = 0; i < 16; i++) {
      const rim = vary(rand, CHEST_RIM, 4);
      paint(i, 0, rim);
      paint(i, 15, rim);
      paint(0, i, rim);
      paint(15, i, rim);
    }
    // The hasp's strap crosses the lid's front edge, lining itself up with
    // the one drawn down the chest's face.
    paint(7, 15, vary(rand, [118, 120, 128], 6));
    paint(8, 15, vary(rand, [92, 94, 102], 6));
  };

  // A ladder is two rails and four rungs, and nothing else: whatever sits
  // between them has to stay clear so the wall behind shows through the cutout
  // pass. The rungs fall a quarter of a block apart, which is how far apart
  // Minecraft puts them and what makes a climb read as four even steps.
  const LADDER_RAIL = [118, 86, 48];
  const LADDER_RAIL_EDGE = [92, 66, 36];
  const LADDER_RUNG = [168, 132, 78];
  const LADDER_RUNG_EDGE = [126, 96, 54];
  painters.ladder = (paint, rand) => {
    // The shaded half of each rail is the side further from the sun, which is
    // what keeps a ladder on a south wall from reading as one flat brown line.
    for (let y = 0; y < 16; y++) {
      paint(0, y, vary(rand, LADDER_RAIL, 8));
      paint(1, y, vary(rand, LADDER_RAIL_EDGE, 8));
      paint(14, y, vary(rand, LADDER_RAIL, 8));
      paint(15, y, vary(rand, LADDER_RAIL_EDGE, 8));
    }
    // Rungs over the rails, the way a real one is built: the uprights run
    // behind the steps rather than the other way round.
    for (const row of [1, 5, 9, 13]) {
      for (let x = 0; x < 16; x++) {
        paint(x, row, vary(rand, LADDER_RUNG, 8));
        paint(x, row + 1, vary(rand, LADDER_RUNG_EDGE, 8));
      }
    }
  };

  // Lava: glowing incandescent gold-orange veins coursing around cooled basalt crusts.
  painters.lava = (paint, rand) => {
    pixelNoise(paint, rand, [224, 96, 18], 10);
    for (let i = 0; i < 6; i++) {
      let x = (rand() * 16) | 0;
      let y = (rand() * 16) | 0;
      for (let step = 0; step < 10; step++) {
        paint(x, y, vary(rand, step % 3 === 0 ? [255, 224, 108] : [254, 174, 42], 8));
        x = (x + ((rand() * 3) | 0) - 1 + 16) % 16;
        y = (y + ((rand() * 3) | 0) - 1 + 16) % 16;
      }
    }
    for (let i = 0; i < 8; i++) {
      const cx = (rand() * 15) | 0;
      const cy = (rand() * 15) | 0;
      paint(cx, cy, vary(rand, [118, 34, 14], 8));
      if (rand() < 0.65) paint(cx + 1, cy, vary(rand, [138, 42, 16], 8));
    }
  };

  // Obsidian is near-black glass with violet glints, Minecraft's own read of it.
  painters.obsidian = (paint, rand) => {
    pixelNoise(paint, rand, [22, 16, 34], 5);
    for (let i = 0; i < 14; i++) {
      paint((rand() * 16) | 0, (rand() * 16) | 0, vary(rand, [58, 40, 88], 8));
    }
    for (let i = 0; i < 6; i++) {
      paint((rand() * 16) | 0, (rand() * 16) | 0, vary(rand, [104, 82, 150], 8));
    }
  };

  // The enchanting table: a planked top framed in cobblestone round a lump of
  // coal that glints violet, and sides of cobblestone under a band of planks.
  const ENCHANT_GLINT = [[150, 96, 220], [196, 150, 255], [112, 64, 176]];
  painters.enchanting_top = (paint, rand) => {
    painters.cobblestone(paint, rand);
    for (let y = 3; y < 13; y++) {
      for (let x = 3; x < 13; x++) {
        const tone = ((y - 3) >> 2) % 2 === 0 ? 4 : -5;
        paint(x, y, vary(rand, [176 + tone, 138 + tone, 86 + tone], 6));
      }
    }
    for (let y = 6; y < 10; y++) {
      for (let x = 6; x < 10; x++) paint(x, y, vary(rand, [34, 32, 38], 6));
    }
    for (const [x, y] of [[6, 6], [9, 7], [7, 9], [8, 6]]) {
      paint(x, y, ENCHANT_GLINT[(rand() * 3) | 0]);
    }
  };
  painters.enchanting_side = (paint, rand) => {
    painters.cobblestone(paint, rand);
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < 16; x++) {
        paint(x, y, vary(rand, y === 4 ? [124, 94, 56] : [176, 138, 86], 6));
      }
    }
    for (let x = 1; x < 16; x += 3) paint(x, 2, ENCHANT_GLINT[(rand() * 3) | 0]);
  };

  // TNT: red paper sides round a pale label band, a top of packed sticks
  // with the fuse in the middle, and a plain red underside.
  const TNT_RED = [196, 44, 32];
  painters.tnt_side = (paint, rand) => {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const seam = x % 4 === 3 ? -24 : 0;
        paint(x, y, vary(rand, [TNT_RED[0] + seam, TNT_RED[1] + seam / 3, TNT_RED[2]], 8));
      }
    }
    for (let y = 6; y < 10; y++) {
      for (let x = 0; x < 16; x++) paint(x, y, vary(rand, [232, 226, 210], 6));
    }
    // A stencilled mark on the band: three dark dashes.
    for (const x0 of [3, 7, 11]) {
      for (let x = x0; x < x0 + 2; x++) {
        paint(x, 7, vary(rand, [40, 34, 32], 4));
        paint(x, 8, vary(rand, [40, 34, 32], 4));
      }
    }
  };
  painters.tnt_top = (paint, rand) => {
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const ring = (x % 5 === 0 || y % 5 === 0) ? -36 : 0;
        paint(x, y, vary(rand, [TNT_RED[0] + ring, TNT_RED[1] + ring / 3, TNT_RED[2]], 8));
      }
    }
    for (let y = 6; y < 10; y++) {
      for (let x = 6; x < 10; x++) paint(x, y, vary(rand, [210, 200, 180], 6));
    }
    paint(7, 7, [40, 34, 32]);
    paint(8, 8, [40, 34, 32]);
  };
  painters.tnt_bottom = (paint, rand) => {
    pixelNoise(paint, rand, [TNT_RED[0] - 30, TNT_RED[1] - 8, TNT_RED[2]], 8);
  };

  // Surface flora: grass tufts, woodland ferns, desert dead bushes, and seven
  // distinct wildflowers readable both in the world and as hotbar item icons.
  painters.wild_grass = (paint, rand) => {
    const base = [64, 118, 46];
    const mid = [88, 148, 58];
    const tip = [116, 176, 74];
    const blades = [
      [2, 7, -1], [5, 10, -1], [7, 12, 0], [10, 11, 1], [13, 8, 1], [4, 6, 0], [11, 7, 0]
    ];
    for (const [bx, h, lean] of blades) {
      for (let i = 0; i < h; i++) {
        const y = 15 - i;
        const x = clamp(bx + (i >= h - 3 ? lean : 0), 0, 15);
        const col = i < 2 ? base : (i >= h - 2 ? tip : mid);
        paint(x, y, vary(rand, col, 7));
      }
    }
  };

  function paintFlowerStem(paint, rand, topY, leafY = 12, lean = 0) {
    const stemDark = [48, 104, 38];
    const stemMid = [68, 134, 52];
    const leafHi = [96, 166, 66];
    for (let y = topY; y < 16; y++) {
      const x = y < leafY - 1 ? 7 + lean : 7;
      paint(x, y, vary(rand, y > 13 ? stemDark : stemMid, 6));
      if (y >= 11) paint(8, y, vary(rand, stemDark, 6));
    }
    paint(5, leafY, vary(rand, leafHi, 6));
    paint(6, leafY, vary(rand, stemMid, 6));
    paint(6, leafY + 1, vary(rand, stemDark, 6));
    paint(9, leafY - 1, vary(rand, stemMid, 6));
    paint(10, leafY - 1, vary(rand, leafHi, 6));
    paint(9, leafY, vary(rand, stemDark, 6));
  }

  // Dandelion (yellow dye)
  painters.wild_flower_gold = (paint, rand) => {
    paintFlowerStem(paint, rand, 9, 12, 0);
    const outer = [244, 194, 42];
    const inner = [255, 228, 92];
    const core = [226, 152, 24];
    for (let y = 5; y <= 9; y++) {
      for (let x = 5; x <= 10; x++) {
        if ((x === 5 || x === 10) && (y === 5 || y === 9)) continue;
        const dist = Math.abs(x - 7.5) + Math.abs(y - 7);
        const c = dist < 1.3 ? core : (dist < 2.6 ? inner : outer);
        paint(x, y, vary(rand, c, 8));
      }
    }
    paint(7, 4, vary(rand, inner, 6));
    paint(8, 4, vary(rand, outer, 6));
  };

  // Cornflower (blue dye)
  painters.wild_flower_blue = (paint, rand) => {
    paintFlowerStem(paint, rand, 8, 12, 0);
    const deep = [44, 82, 186];
    const petal = [76, 132, 232];
    const hi = [132, 184, 250];
    const center = [28, 44, 118];
    const petals = [
      [5, 5], [7, 4], [8, 4], [10, 5],
      [4, 7], [5, 6], [6, 5], [9, 5], [10, 6], [11, 7],
      [5, 8], [6, 8], [9, 8], [10, 8], [7, 9], [8, 9]
    ];
    for (const [x, y] of petals) {
      paint(x, y, vary(rand, y <= 5 ? hi : (y >= 8 ? deep : petal), 8));
    }
    for (const [x, y] of [[6, 6], [7, 6], [8, 6], [9, 6], [7, 7], [8, 7]]) {
      paint(x, y, vary(rand, x === 7 && y === 6 ? hi : (y === 7 ? center : deep), 7));
    }
  };

  // Poppy (red dye)
  painters.flower_poppy = (paint, rand) => {
    paintFlowerStem(paint, rand, 9, 12, 1);
    const dark = [154, 24, 24];
    const mid = [208, 42, 34];
    const hi = [238, 78, 62];
    const core = [38, 22, 26];
    for (let y = 4; y <= 9; y++) {
      for (let x = 5; x <= 11; x++) {
        if ((x === 5 || x === 11) && (y === 4 || y === 9)) continue;
        if (x === 8 && y === 4) continue;
        const c = (x >= 7 && x <= 9 && y >= 6 && y <= 7) ? core
          : (y <= 5 ? hi : (y >= 8 ? dark : mid));
        paint(x, y, vary(rand, c, 8));
      }
    }
    paint(8, 6, [54, 34, 38]);
  };

  // Oxeye Daisy (white dye)
  painters.flower_oxeye_daisy = (paint, rand) => {
    paintFlowerStem(paint, rand, 9, 12, 0);
    const white = [244, 244, 238];
    const shade = [206, 210, 214];
    const gold = [242, 198, 52];
    const goldDark = [212, 152, 26];
    const petals = [
      [7, 3], [8, 3], [6, 4], [9, 4], [4, 5], [5, 5], [10, 5], [11, 5],
      [4, 6], [5, 6], [10, 6], [11, 6], [5, 7], [10, 7],
      [5, 8], [6, 8], [9, 8], [10, 8], [7, 9], [8, 9]
    ];
    for (const [x, y] of petals) {
      paint(x, y, vary(rand, y >= 8 ? shade : white, 5));
    }
    for (let y = 5; y <= 7; y++) {
      for (let x = 6; x <= 9; x++) {
        paint(x, y, vary(rand, y === 7 ? goldDark : gold, 7));
      }
    }
  };

  function paintTulip(paint, rand, dark, mid, hi) {
    paintFlowerStem(paint, rand, 9, 12, 0);
    // Upright slender tulip leaves flanking the stem.
    for (let y = 10; y <= 14; y++) {
      paint(5, y, vary(rand, [64, 126, 48], 6));
      paint(10, y, vary(rand, [54, 112, 42], 6));
    }
    // Cupped tulip bud with three tips.
    for (let y = 5; y <= 9; y++) {
      for (let x = 5; x <= 10; x++) {
        if ((x === 5 || x === 10) && y === 9) continue;
        const c = y === 5 ? hi : (y >= 8 ? dark : (x === 6 || x === 7 ? hi : mid));
        paint(x, y, vary(rand, c, 7));
      }
    }
    paint(5, 4, vary(rand, hi, 6));
    paint(7, 4, vary(rand, hi, 6));
    paint(8, 4, vary(rand, mid, 6));
    paint(10, 4, vary(rand, mid, 6));
  }

  // Orange Tulip (orange dye)
  painters.flower_orange_tulip = (paint, rand) => {
    paintTulip(paint, rand, [186, 76, 18], [232, 124, 34], [250, 172, 68]);
  };

  // Pink Tulip (pink dye)
  painters.flower_pink_tulip = (paint, rand) => {
    paintTulip(paint, rand, [184, 78, 124], [228, 126, 168], [248, 178, 206]);
  };

  // Allium (purple dye)
  painters.flower_allium = (paint, rand) => {
    paintFlowerStem(paint, rand, 8, 13, 0);
    const deep = [104, 42, 152];
    const mid = [148, 78, 204];
    const hi = [196, 138, 238];
    const bright = [226, 188, 250];
    for (let y = 3; y <= 8; y++) {
      for (let x = 5; x <= 10; x++) {
        const dx = x - 7.5;
        const dy = y - 5.5;
        if (dx * dx + dy * dy > 8.2) continue;
        const r = rand();
        const c = dy < -0.5 && r < 0.6 ? (r < 0.25 ? bright : hi)
          : (dy > 1.0 ? deep : (r < 0.45 ? hi : mid));
        paint(x, y, vary(rand, c, 8));
      }
    }
  };

  painters.wild_fern = (paint, rand) => {
    const stem = [54, 114, 46];
    const frond = [84, 154, 62];
    const hi = [116, 186, 80];
    for (let y = 5; y < 16; y++) {
      paint(7, y, vary(rand, stem, 6));
      paint(8, y, vary(rand, stem, 6));
    }
    const spans = [[5, 2], [7, 4], [9, 6], [11, 5], [13, 3]];
    for (const [y, w] of spans) {
      for (let d = 1; d <= w; d++) {
        const c = d >= w - 1 ? hi : frond;
        paint(7 - d, y + (d > 3 ? 1 : 0), vary(rand, c, 8));
        paint(8 + d, y + (d > 3 ? 1 : 0), vary(rand, c, 8));
      }
    }
  };

  painters.desert_tuft = (paint, rand) => {
    const stem = [148, 116, 68];
    const dry = [184, 152, 92];
    const tip = [208, 182, 118];
    const twigs = [[3, 6, -1], [6, 9, -1], [8, 10, 0], [10, 8, 1], [13, 5, 1]];
    for (const [bx, h, lean] of twigs) {
      for (let i = 0; i < h; i++) {
        const y = 15 - i;
        const x = clamp(bx + (i > 2 ? lean : 0) + (i > 6 ? lean : 0), 0, 15);
        paint(x, y, vary(rand, i < 2 ? stem : (i >= h - 2 ? tip : dry), 8));
      }
    }
  };

  // Soft woven wool blocks: knitted interlocking loops with warm highlights
  // and subtle shadows so every colour reads as plush fleece rather than flat plastic.
  function paintWoolTile(paint, rand, rgb) {
    const shade = (mul, add = 0) => [
      clamp(Math.round(rgb[0] * mul + add), 0, 255),
      clamp(Math.round(rgb[1] * mul + add), 0, 255),
      clamp(Math.round(rgb[2] * mul + add), 0, 255)
    ];
    const dark = shade(0.76, -4);
    const mid = shade(0.94, 0);
    const light = shade(1.06, 10);
    const speck = shade(1.12, 18);
    for (let y = 0; y < 16; y++) {
      const rowShift = ((y >> 2) & 1) * 2;
      for (let x = 0; x < 16; x++) {
        const lx = (x + rowShift) & 3;
        const ly = y & 3;
        let base = mid;
        if (ly === 3 || lx === 3) base = dark;
        else if (ly === 0 && (lx === 0 || lx === 1)) base = light;
        else if (rand() < 0.22) base = light;
        else if (rand() < 0.16) base = dark;
        paint(x, y, vary(rand, base, 6));
      }
    }
    for (let i = 0; i < 14; i++) {
      paint((rand() * 16) | 0, (rand() * 16) | 0, vary(rand, speck, 5));
    }
  }

  for (const c of DYE_COLORS) {
    painters[c.woolId] = (paint, rand) => paintWoolTile(paint, rand, c.rgb);
  }

  for (const name of TILE_ORDER) {
    const index = TILES[name];
    const tx = index % ATLAS_GRID;
    const ty = (index / ATLAS_GRID) | 0;
    const rand = mulberry32(hashString('voxelcraft:tile:' + name));

    const paint = (x, y, color, alpha = 255) => {
      if (x < 0 || x >= ATLAS_TILE || y < 0 || y >= ATLAS_TILE) return;
      const px = ((ty * ATLAS_TILE + y) * ATLAS_SIZE + tx * ATLAS_TILE + x) * 4;
      data[px] = color[0];
      data[px + 1] = color[1];
      data[px + 2] = color[2];
      data[px + 3] = alpha;
    };

    painters[name](paint, rand);
  }

  ctx.putImageData(image, 0, 0);
  return canvas;
}

export const atlasCanvas = generateAtlas();
export const atlasTexture = new THREE.CanvasTexture(atlasCanvas);
atlasTexture.magFilter = THREE.NearestFilter;
atlasTexture.minFilter = THREE.NearestFilter;
atlasTexture.generateMipmaps = false;
atlasTexture.colorSpace = THREE.SRGBColorSpace;
atlasTexture.wrapS = THREE.ClampToEdgeWrapping;
atlasTexture.wrapT = THREE.ClampToEdgeWrapping;
atlasTexture.needsUpdate = true;

for (const block of BLOCKS) {
  if (!block.tiles) continue;
  block.tileTop = TILES[block.tiles.top];
  block.tileBottom = TILES[block.tiles.bottom];
  block.tileSide = TILES[block.tiles.side];
  if (block.tiles.front !== undefined) {
    block.tileFront = TILES[block.tiles.front];
  }
}

const TILE_RECT_CACHE = new Array(TILE_ORDER.length);
export function tileRect(index) {
  let rect = TILE_RECT_CACHE[index];
  if (rect) return rect;
  const tx = index % ATLAS_GRID;
  const ty = (index / ATLAS_GRID) | 0;
  rect = {
    u0: (tx * ATLAS_TILE + 0.5) / ATLAS_SIZE,
    u1: ((tx + 1) * ATLAS_TILE - 0.5) / ATLAS_SIZE,
    vTop: 1 - (ty * ATLAS_TILE + 0.5) / ATLAS_SIZE,
    vBottom: 1 - ((ty + 1) * ATLAS_TILE - 0.5) / ATLAS_SIZE
  };
  TILE_RECT_CACHE[index] = rect;
  return rect;
}
