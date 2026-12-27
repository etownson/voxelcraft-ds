/*
 * Item icons, drawn once at load onto their own canvases: the hotbar, the
 * inventory grid, a dropped item, and the held view model all share these, so
 * the same pickaxe looks the same in all four places. Blocks reuse their atlas
 * tiles upscaled; the things that are not blocks — ingots, food, tools — are
 * painted from scratch.
 */

import { ATLAS_GRID, ATLAS_SIZE, ATLAS_TILE } from './config.js';
import { BLOCKS, ITEMS } from './blocks.js';
import { TILES, atlasCanvas } from './atlas.js';

const atlasPixels = atlasCanvas
  .getContext('2d')
  .getImageData(0, 0, ATLAS_SIZE, ATLAS_SIZE).data;

export function createCanvas(size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

function upscaleIcon(source, size = 64) {
  const canvas = createCanvas(size);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(source, 0, 0, source.width, source.height, 0, 0, size, size);
  return canvas;
}

function makePixelIcon(painter) {
  const canvas = createCanvas(16);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  const px = (x, y, color, w = 1, h = 1) => {
    ctx.fillStyle = color;
    ctx.fillRect(x | 0, y | 0, w, h);
  };
  painter(px);
  return upscaleIcon(canvas);
}

function paintIconLine(px, x0, y0, x1, y1, color) {
  x0 |= 0; y0 |= 0; x1 |= 0; y1 |= 0;
  const dx = Math.abs(x1 - x0);
  const sx = x0 < x1 ? 1 : -1;
  const dy = -Math.abs(y1 - y0);
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (let guard = 0; guard < 64; guard++) {
    px(x0, y0, color);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x0 += sx; }
    if (e2 <= dx) { err += dx; y0 += sy; }
  }
}

/**
 * Authentic Minecraft tool sprites at 16x16, replicated from the vanilla
 * textures. Legend: H/M/L/S are the wooden handle's dark, mid, light and
 * shadow tones; 1-6 are the head's shades from outline up to highlight,
 * recolored per material tier.
 */
const TOOL_SPRITES = {
  pickaxe: [
    '................',
    '................',
    '......22222.....',
    '.....2665562HM..',
    '......211155LS..',
    '..........H651..',
    '.........HMS561.',
    '........HLS.151.',
    '.......HMS..151.',
    '......HLS...161.',
    '.....HMS....161.',
    '....HLS......1..',
    '...HMS..........',
    '..HLS...........',
    '..SS............',
    '................'
  ],
  axe: [
    '................',
    '.........22.....',
    '........2662....',
    '.......26562....',
    '......26555HM...',
    '......166545S...',
    '.......11H5451..',
    '........HMS551..',
    '.......HLS.11...',
    '......HMS.......',
    '.....HMS........',
    '....HLS.........',
    '...HMS..........',
    '..HLS...........',
    '..SS............',
    '................'
  ],
  shovel: [
    '................',
    '................',
    '...........221..',
    '..........26651.',
    '.........266561.',
    '........2665661.',
    '.........H5661..',
    '........HLS61...',
    '.......HLS.1....',
    '......HMS.......',
    '.....HLS........',
    '....HMS.........',
    '..HHLS..........',
    '..HLS...........',
    '...SS...........',
    '................'
  ],
  // Same handle as the pickaxe, but the head is a single blade rather than two
  // prongs, which is what makes a hoe read as a hoe at 16 pixels.
  hoe: [
    '................',
    '................',
    '......22222.....',
    '.....2666662HM..',
    '......211155LS..',
    '..........H651..',
    '.........HMS11..',
    '........HLS.....',
    '.......HMS......',
    '......HLS.......',
    '.....HMS........',
    '....HLS.........',
    '...HMS..........',
    '..HLS...........',
    '..SS............',
    '................'
  ],
  sword: [
    '.............222',
    '............2661',
    '...........26561',
    '..........26561.',
    '.........26561..',
    '........26561...',
    '..22...26561....',
    '..232.26561.....',
    '...2416461......',
    '...244361.......',
    '....2321........',
    '...HM1221.......',
    '..HLS.1121......',
    '22MS....11......',
    '231.............',
    '111.............'
  ]
};

const TOOL_HANDLE_COLORS = ['#493615', '#684e1e', '#896727', '#281e0b'];

const TOOL_HEAD_PALETTES = {
  wood: ['#20180a', '#372910', '#594319', '#6b511f', '#755821', '#866526'],
  stone: ['#181818', '#494949', '#6c6c6c', '#7f7f7f', '#898989', '#9a9a9a'],
  iron: ['#181818', '#444444', '#969696', '#c1c1c1', '#d8d8d8', '#ffffff'],
  diamond: ['#0a4d57', '#12727f', '#1f97a6', '#3fc0cd', '#66dfe9', '#a6f2f7']
};

function makeToolIcon(item) {
  const heads = TOOL_HEAD_PALETTES[item.tier] || TOOL_HEAD_PALETTES.wood;
  const sprite = TOOL_SPRITES[item.tool] || TOOL_SPRITES.pickaxe;
  const canvas = createCanvas(16);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;

  for (let y = 0; y < sprite.length; y++) {
    const row = sprite[y];
    for (let x = 0; x < row.length; x++) {
      const sym = row[x];
      if (sym === '.') continue;
      const handleIndex = 'HMLS'.indexOf(sym);
      ctx.fillStyle = handleIndex >= 0
        ? TOOL_HANDLE_COLORS[handleIndex]
        : heads[Number(sym) - 1];
      ctx.fillRect(x, y, 1, 1);
    }
  }

  return upscaleIcon(canvas);
}

/**
 * Armour icons, drawn as flat silhouettes with 1-6 standing for outline, dark,
 * mid, body, highlight and shine, exactly like the tool heads. Every material
 * just swaps the palette, so one sprite serves helmet through boots.
 */
const ARMOR_SPRITES = {
  head: [
    '................',
    '................',
    '....22222222....',
    '...2544444442...',
    '..244444444442..',
    '..244555554442..',
    '..244555554442..',
    '..244444444442..',
    '..244444444442..',
    '..244444444442..',
    '..222222222222..',
    '................',
    '................',
    '................',
    '................',
    '................'
  ],
  chest: [
    '................',
    '.2222......2222.',
    '.24423333332442.',
    '.24424444442442.',
    '.24425555552442.',
    '.24424444442442.',
    '.24424444442442.',
    '.24424444442442.',
    '...2444444442...',
    '...2444444442...',
    '...2222222222...',
    '................',
    '................',
    '................',
    '................',
    '................'
  ],
  legs: [
    '................',
    '..222222222222..',
    '..244444444442..',
    '..244441144442..',
    '..2442....2442..',
    '..2542....2452..',
    '..2442....2442..',
    '..2442....2442..',
    '..2442....2442..',
    '..2442....2442..',
    '..2222....2222..',
    '................',
    '................',
    '................',
    '................',
    '................'
  ],
  feet: [
    '................',
    '................',
    '................',
    '................',
    '................',
    '................',
    '..242......242..',
    '..2442....2442..',
    '..2442....2442..',
    '..24442..24442..',
    '..24442..24442..',
    '..22222..22222..',
    '................',
    '................',
    '................',
    '................'
  ]
};

const ARMOR_PALETTES = {
  leather: ['#241408', '#4b2f18', '#7c5227', '#96682f', '#b58548', '#d3a766'],
  iron: ['#1c1c1c', '#4a4a4a', '#8f8f8f', '#bcbcbc', '#d9d9d9', '#f2f2f2'],
  diamond: ['#083b45', '#0f6270', '#1a8b9c', '#2fb4c3', '#5fd9e4', '#9beef5']
};

function hexToRgb(hex) {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16)
  ];
}

function rgbHex(r, g, b) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return '#' + c(r) + c(g) + c(b);
}

/**
 * Builds the 6-tone sprite palette [outline, dark, mid, body, highlight, shine]
 * for a dyed piece of armour. Leather takes the pure dye across every shade;
 * iron and diamond keep a metallic or crystalline specular sheen on the bright
 * tones so their material tier still reads cleanly under the colour.
 */
function dyedArmorPalette(hex, tier) {
  const [r, g, b] = hexToRgb(hex);
  const scale = (k, lift = 0) => rgbHex(
    r * k + (255 - r) * lift,
    g * k + (255 - g) * lift,
    b * k + (255 - b) * lift
  );
  if (tier === 'iron') {
    return [
      scale(0.24),
      scale(0.46),
      scale(0.76),
      rgbHex(r * 0.84 + 34, g * 0.84 + 34, b * 0.84 + 38),
      rgbHex(r * 0.56 + 106, g * 0.56 + 106, b * 0.56 + 112),
      rgbHex(r * 0.28 + 178, g * 0.28 + 178, b * 0.28 + 184)
    ];
  }
  if (tier === 'diamond') {
    return [
      scale(0.22),
      scale(0.48),
      scale(0.78),
      rgbHex(r * 0.86 + 12, g * 0.86 + 26, b * 0.86 + 32),
      rgbHex(r * 0.62 + 54, g * 0.62 + 96, b * 0.62 + 104),
      rgbHex(r * 0.34 + 126, g * 0.34 + 168, b * 0.34 + 174)
    ];
  }
  return [
    scale(0.26),
    scale(0.52),
    scale(0.78),
    scale(1.0),
    scale(1.0, 0.24),
    scale(1.0, 0.46)
  ];
}

function makeArmorIcon(item, dyeHex = null) {
  const shades = dyeHex
    ? dyedArmorPalette(dyeHex, item.tier)
    : (ARMOR_PALETTES[item.tier] || ARMOR_PALETTES.leather);
  const sprite = ARMOR_SPRITES[item.armorSlot] || ARMOR_SPRITES.head;
  const canvas = createCanvas(16);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;

  for (let y = 0; y < sprite.length; y++) {
    const row = sprite[y];
    for (let x = 0; x < row.length; x++) {
      const sym = row[x];
      if (sym === '.' || sym < '1' || sym > '6') continue;
      ctx.fillStyle = shades[Number(sym) - 1];
      ctx.fillRect(x, y, 1, 1);
    }
  }

  return upscaleIcon(canvas);
}

/** A pile of powdered pigment painted in a dye's own colour palette. */
function makeDyeIcon(item) {
  const [r, g, b] = hexToRgb(item.dyeColor);
  const outline = rgbHex(r * 0.42, g * 0.42, b * 0.42);
  const dark = rgbHex(r * 0.68, g * 0.68, b * 0.68);
  const mid = rgbHex(r * 0.9, g * 0.9, b * 0.9);
  const body = item.dyeColor;
  const hi = rgbHex(r + (255 - r) * 0.34, g + (255 - g) * 0.34, b + (255 - b) * 0.34);
  return makePixelIcon((px) => {
    px(5, 4, outline, 6, 1);
    px(4, 5, outline, 8, 2);
    px(3, 7, outline, 10, 4);
    px(4, 11, outline, 8, 2);
    px(5, 5, body, 6, 1);
    px(4, 6, body, 8, 4);
    px(5, 10, mid, 6, 2);
    px(4, 9, dark, 2, 2);
    px(10, 9, dark, 2, 2);
    px(5, 11, dark, 6, 1);
    px(6, 5, hi, 3, 2);
    px(5, 7, hi, 2, 1);
    px(9, 7, mid, 2, 2);
    px(2, 12, body, 1, 1);
    px(13, 11, mid, 1, 1);
    px(12, 4, hi, 1, 1);
  });
}

function drawBlockFace(ctx, tileIndex, ox, oy, ux, uy, vx, vy, tint) {
  const sx = (tileIndex % ATLAS_GRID) * ATLAS_TILE;
  const sy = ((tileIndex / ATLAS_GRID) | 0) * ATLAS_TILE;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(ox, oy);
  ctx.lineTo(ox + ux, oy + uy);
  ctx.lineTo(ox + ux + vx, oy + uy + vy);
  ctx.lineTo(ox + vx, oy + vy);
  ctx.closePath();
  ctx.clip();
  ctx.setTransform(
    ux / ATLAS_TILE, uy / ATLAS_TILE,
    vx / ATLAS_TILE, vy / ATLAS_TILE,
    ox, oy
  );
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(
    atlasCanvas, sx, sy, ATLAS_TILE, ATLAS_TILE,
    0, 0, ATLAS_TILE, ATLAS_TILE
  );
  if (tint) {
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, ATLAS_TILE, ATLAS_TILE);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.restore();
}

function makeBlockItemIcon(block) {
  const canvas = createCanvas(64);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;

  if (block.key === 'torch') {
    const sx = (block.tileSide % ATLAS_GRID) * ATLAS_TILE;
    const sy = ((block.tileSide / ATLAS_GRID) | 0) * ATLAS_TILE;
    ctx.drawImage(atlasCanvas, sx, sy, ATLAS_TILE, ATLAS_TILE, 8, 4, 48, 56);
    return canvas;
  }

  // A door item shows the leaf itself rather than a cube wearing it, so the
  // knob and stiles stay readable in the hotbar.
  if (block.door) {
    const sx = (block.tileSide % ATLAS_GRID) * ATLAS_TILE;
    const sy = ((block.tileSide / ATLAS_GRID) | 0) * ATLAS_TILE;
    ctx.drawImage(atlasCanvas, sx, sy, ATLAS_TILE, ATLAS_TILE, 14, 3, 36, 58);
    return canvas;
  }

  // A ladder item is the plank itself, tall and narrow the way it hangs: a cube
  // wearing this tile would be all rails and no wall to lean on.
  if (block.ladder) {
    const sx = (block.tileSide % ATLAS_GRID) * ATLAS_TILE;
    const sy = ((block.tileSide / ATLAS_GRID) | 0) * ATLAS_TILE;
    ctx.drawImage(atlasCanvas, sx, sy, ATLAS_TILE, ATLAS_TILE, 16, 2, 32, 60);
    return canvas;
  }

  // A bed item is a little side elevation: the blanket along the length, the
  // top edge above it, and a pillow riding the head end.
  if (block.bed) {
    const tile = (name) => [
      (TILES[name] % ATLAS_GRID) * ATLAS_TILE,
      ((TILES[name] / ATLAS_GRID) | 0) * ATLAS_TILE
    ];
    let [sx, sy] = tile('bed_side');
    ctx.drawImage(atlasCanvas, sx, sy, ATLAS_TILE, ATLAS_TILE, 4, 30, 56, 22);
    [sx, sy] = tile('bed_top');
    ctx.drawImage(atlasCanvas, sx, sy, ATLAS_TILE, ATLAS_TILE, 4, 22, 56, 10);
    [sx, sy] = tile('bed_pillow');
    ctx.drawImage(atlasCanvas, sx, sy, ATLAS_TILE, ATLAS_TILE, 38, 12, 20, 12);
    return canvas;
  }

  // A stairs item is the step itself in side elevation: the lower half of
  // the family's tile across the tread and the upper half over half of it,
  // so the icon is the same sliced block the world draws.
  if (block.stairs) {
    const sx = (block.tileSide % ATLAS_GRID) * ATLAS_TILE;
    const sy = ((block.tileSide / ATLAS_GRID) | 0) * ATLAS_TILE;
    const half = ATLAS_TILE / 2;
    ctx.drawImage(atlasCanvas, sx, sy + half, ATLAS_TILE, half, 4, 36, 56, 22);
    ctx.drawImage(atlasCanvas, sx, sy, ATLAS_TILE, half, 4, 14, 28, 22);
    return canvas;
  }

  // A flower item shows its flat 2D blossom sprite, like a torch or door, so
  // gathered flowers stay crisp and readable in the hotbar.
  if (block.flora) {
    const sx = (block.tileSide % ATLAS_GRID) * ATLAS_TILE;
    const sy = ((block.tileSide / ATLAS_GRID) | 0) * ATLAS_TILE;
    ctx.drawImage(atlasCanvas, sx, sy, ATLAS_TILE, ATLAS_TILE, 6, 4, 52, 56);
    return canvas;
  }

  drawBlockFace(ctx, block.tileSide, 3, 20, 29, 14, 0, 25, 'rgba(0,0,0,0.18)');
  drawBlockFace(ctx, block.tileSide, 32, 34, 29, -14, 0, 25, 'rgba(0,0,0,0.32)');
  drawBlockFace(ctx, block.tileTop, 3, 20, 29, -14, 29, 14, 'rgba(255,255,255,0.08)');
  return canvas;
}

/**
 * A bow's painter in one material: a limb curved from top right to bottom left
 * with the string drawn straight across the chord, the way Minecraft holds it
 * in the hand. `limb` is three shades cycled along the arc, `grip` the two
 * highlights, `tip` the nocks at either end and `string` the cord. A bright
 * metal limb wants a dimmer cord, or the two read as one pale line.
 */
function bowPainter(limb, grip, tip, string = '#d8d4ca') {
  return (px) => {
    const arc = [[11, 1], [12, 2], [13, 3], [13, 4], [13, 5], [12, 6], [11, 7],
      [10, 8], [9, 9], [8, 10], [7, 11], [6, 12], [5, 13], [4, 13], [3, 13], [2, 12], [1, 11]];
    arc.forEach(([x, y], i) => px(x, y, limb[i % 3]));
    px(12, 3, grip);
    px(6, 11, grip);
    paintIconLine(px, 10, 1, 1, 10, string);
    px(10, 1, tip);
    px(1, 10, tip);
  };
}

const MATERIAL_ICON_PAINTERS = {
  coal(px) {
    px(4, 4, '#2b2b31', 3, 3);
    px(8, 3, '#3b3b42', 3, 2);
    px(8, 8, '#323238', 4, 3);
    px(4, 9, '#232328', 3, 2);
    px(5, 4, '#55555e', 1, 1);
    px(9, 3, '#5d5d66', 1, 1);
    px(10, 9, '#47474f', 1, 1);
  },
  raw_iron(px) {
    px(3, 5, '#9f7447', 3, 3);
    px(6, 3, '#c79a62', 2, 2);
    px(8, 6, '#b98b55', 4, 3);
    px(5, 9, '#cfa66f', 3, 2);
    px(10, 4, '#8a623c', 2, 2);
    px(9, 7, '#e0bc86', 1, 1);
  },
  iron_ingot(px) {
    // Smelted bar: flat top face, bevelled ends.
    px(3, 6, '#8b8b93', 10, 4);
    px(4, 5, '#c9c9d1', 8, 1);
    px(3, 5, '#a7a7af', 1, 1);
    px(12, 5, '#a7a7af', 1, 1);
    px(4, 6, '#e4e4ea', 5, 1);
    px(4, 9, '#6f6f77', 8, 1);
    px(5, 7, '#d8d8e0', 3, 1);
  },
  leather(px) {
    // A cured hide: tan panel, lighter belly, dark lower edge.
    px(3, 4, '#7c5228', 10, 8);
    px(4, 3, '#96682f', 8, 1);
    px(2, 5, '#96682f', 1, 6);
    px(13, 5, '#96682f', 1, 6);
    px(4, 5, '#b58548', 8, 6);
    px(5, 6, '#d3a766', 4, 2);
    px(4, 11, '#5c3c1c', 9, 1);
  },
  charcoal(px) {
    px(4, 4, '#2b2823', 3, 3);
    px(8, 3, '#38352e', 3, 3);
    px(8, 8, '#2f2c26', 4, 3);
    px(4, 9, '#23211c', 3, 2);
    px(5, 4, '#4d4a41', 1, 1);
    px(9, 4, '#57534a', 1, 1);
    px(10, 9, '#3e3b34', 1, 1);
    px(6, 6, '#1b1a16', 1, 1);
  },
  cooked_meat(px) {
    // Seared outside with a pink seam, the classic steak look.
    px(4, 4, '#8f4a26', 6, 5);
    px(3, 5, '#a15a2e', 2, 3);
    px(9, 3, '#7c3f20', 3, 2);
    px(6, 9, '#8a4523', 5, 3);
    px(8, 10, '#6f3719', 2, 1);
    px(5, 5, '#c9784a', 2, 1);
    px(5, 6, '#b35f34', 4, 1);
    px(10, 4, '#d08a5c', 1, 1);
    px(7, 8, '#99522d', 3, 1);
  },
  stick(px) {
    paintIconLine(px, 3, 12, 12, 3, '#6d4d29');
    paintIconLine(px, 4, 12, 13, 3, '#9a7040');
    paintIconLine(px, 5, 11, 11, 4, '#b88a52');
  },
  raw_meat(px) {
    px(4, 4, '#b34a4f', 6, 5);
    px(3, 5, '#c95c5e', 2, 3);
    px(9, 3, '#d36b6c', 3, 2);
    px(6, 9, '#a43f45', 5, 3);
    px(8, 10, '#c55b5d', 2, 1);
    px(5, 5, '#e08a86', 2, 1);
    px(10, 4, '#e38f8b', 1, 1);
  },
  feather(px) {
    paintIconLine(px, 3, 13, 11, 3, '#d7dde6');
    paintIconLine(px, 4, 13, 12, 3, '#f3f6fa');
    paintIconLine(px, 5, 12, 11, 4, '#ffffff');
    paintIconLine(px, 3, 13, 6, 10, '#aab4c2');
    px(10, 2, '#ffffff', 2, 2);
    px(9, 5, '#e4e9f0');
    px(7, 7, '#e4e9f0');
  },
  wheat_seeds(px) {
    // A scatter of pale grains, each with a darker seam down one side.
    const seeds = [[3, 4], [8, 3], [11, 6], [4, 9], [9, 10], [6, 12]];
    for (const [x, y] of seeds) {
      px(x, y, '#d8c478', 2, 3);
      px(x, y + 1, '#a8904a', 1, 2);
      px(x + 1, y, '#efe0a4', 1, 1);
    }
  },
  wheat(px) {
    // A single ear: stalk below, rows of grain leaning out above it.
    paintIconLine(px, 8, 15, 8, 6, '#b99a4a');
    for (let y = 2; y <= 8; y++) {
      px(7, y, '#e3cd6e');
      px(9, y, '#e3cd6e');
      px(8, y, '#c8ab54');
      if (y % 2 === 0) {
        px(6, y, '#f0e091');
        px(10, y, '#f0e091');
      }
    }
    px(8, 1, '#f0e091');
    px(6, 1, '#c8ab54');
    px(10, 1, '#c8ab54');
    px(7, 10, '#a8873c');
    px(9, 12, '#a8873c');
  },
  bread(px) {
    // A crusty loaf, pale across the top and dark along the bottom edge.
    px(3, 5, '#c98a43', 10, 6);
    px(2, 6, '#c98a43', 1, 4);
    px(13, 6, '#c98a43', 1, 4);
    px(3, 4, '#e0ab63', 10, 1);
    px(4, 3, '#e9bd7c', 8, 1);
    px(4, 5, '#e6b771', 3, 1);
    px(9, 5, '#e6b771', 3, 1);
    px(3, 11, '#8f5b26', 10, 1);
    px(5, 10, '#a96f30', 6, 1);
    px(6, 6, '#a96f30', 1, 4);
    px(10, 6, '#a96f30', 1, 4);
  },
  apple(px) {
    // A round red body with a notch at the top for the stem, one leaf leaning
    // off to the right, and the pale corner that always catches the light.
    px(4, 6, '#c8352f', 8, 6);
    px(3, 7, '#c8352f', 1, 4);
    px(12, 7, '#c8352f', 1, 4);
    px(5, 5, '#c8352f', 2, 1);
    px(9, 5, '#c8352f', 2, 1);
    px(4, 12, '#8e2020', 8, 1);
    px(5, 13, '#8e2020', 6, 1);
    px(5, 6, '#e0605a', 2, 4);
    px(6, 7, '#f08d84', 1, 2);
    px(10, 7, '#a8282a', 2, 4);
    px(8, 3, '#6d4d29', 1, 3);
    px(9, 2, '#6d4d29', 1, 1);
    px(10, 3, '#4f8f3a', 3, 1);
    px(11, 4, '#6fb04a', 2, 1);
  },
  meat_pie(px) {
    // A domed crust in a dark tin, a slit across the top showing the meat.
    px(2, 10, '#6b4a2c', 12, 2);
    px(3, 12, '#4f3520', 10, 1);
    px(3, 6, '#c98a43', 10, 4);
    px(4, 5, '#d99a52', 8, 1);
    px(5, 4, '#e6b771', 6, 1);
    px(4, 6, '#e9bd7c', 3, 1);
    px(5, 7, '#8f4a26', 6, 1);
    px(6, 7, '#b35f34', 3, 1);
    px(3, 9, '#a96f30', 10, 1);
  },
  meat_stew(px) {
    // A brown pot seen from above the rim: dark broth, meat chunks, apple red.
    px(2, 7, '#5a3b22', 12, 1);
    px(3, 8, '#7a5230', 10, 4);
    px(4, 12, '#5a3b22', 8, 1);
    px(3, 5, '#4f3520', 10, 2);
    px(4, 5, '#6e3a1e', 8, 2);
    px(5, 5, '#8f4a26', 2, 1);
    px(9, 6, '#8f4a26', 2, 1);
    px(7, 5, '#c8352f', 2, 1);
    px(11, 5, '#e0605a', 1, 1);
    px(4, 9, '#946539', 3, 1);
    px(1, 8, '#5a3b22', 1, 2);
    px(14, 8, '#5a3b22', 1, 2);
  },
  apple_pie(px) {
    // A golden lattice crust with apple red showing between the strips.
    px(2, 10, '#6b4a2c', 12, 2);
    px(3, 12, '#4f3520', 10, 1);
    px(3, 6, '#b8322c', 10, 4);
    px(4, 5, '#c8352f', 8, 1);
    for (const x of [4, 7, 10]) px(x, 5, '#e6b771', 2, 5);
    px(3, 7, '#e0ab63', 10, 1);
    px(5, 4, '#e9bd7c', 6, 1);
    px(3, 9, '#a96f30', 10, 1);
  },
  diamond(px) {
    px(6, 3, '#c6f7fb', 4, 1);
    px(5, 4, '#8ce8f2', 6, 1);
    px(4, 5, '#5fd3e2', 8, 2);
    px(5, 7, '#3cb8cd', 6, 2);
    px(6, 9, '#2897ad', 4, 1);
    px(7, 10, '#1c7d94', 2, 1);
    px(6, 4, '#eafdff', 2, 1);
    px(5, 5, '#c6f7fb', 1, 1);
    px(9, 6, '#9ceef8', 1, 1);
  },
  shears(px) {
    // Two steel blades crossing over looped finger rings, the same glyph
    // doodled into the crafting table top.
    paintIconLine(px, 3, 3, 10, 10, '#b9b9c2');
    paintIconLine(px, 4, 3, 11, 10, '#e0e0e8');
    paintIconLine(px, 12, 3, 5, 10, '#b9b9c2');
    paintIconLine(px, 11, 3, 4, 10, '#e0e0e8');
    px(7, 7, '#8b8b93', 2, 2);
    px(3, 11, '#7d7d86', 3, 3);
    px(4, 12, '#c9ccd4', 1, 1);
    px(11, 11, '#7d7d86', 3, 3);
    px(12, 12, '#c9ccd4', 1, 1);
  },
  string(px) {
    // A loose loop of pale cord, wound once round and trailing off a corner.
    paintIconLine(px, 4, 4, 11, 3, '#e6e3da');
    paintIconLine(px, 11, 3, 12, 9, '#d4d0c4');
    paintIconLine(px, 12, 9, 5, 11, '#e6e3da');
    paintIconLine(px, 5, 11, 4, 4, '#c8c4b8');
    paintIconLine(px, 6, 6, 10, 8, '#f4f2ec');
    paintIconLine(px, 5, 11, 2, 14, '#c8c4b8');
  },
  bow: bowPainter(['#5c3d18', '#7a5426', '#9a6c34'], '#b48446', '#4a3012'),
  iron_bow: bowPainter(['#a8a8b4', '#d0d0da', '#f0f0f6'], '#ffffff', '#5c5c66', '#8a8478'),
  diamond_bow: bowPainter(['#1d9e94', '#3fd1c4', '#8ef0e6'], '#c8fff8', '#116a64'),
  arrow(px) {
    // Stone tip top right, a straight shaft, grey fletching at the nock.
    paintIconLine(px, 3, 12, 11, 4, '#7a5426');
    paintIconLine(px, 4, 12, 11, 5, '#9a6c34');
    px(11, 2, '#6f6f77', 3, 2);
    px(12, 4, '#8b8b93', 2, 1);
    px(13, 2, '#b9b9c2');
    px(1, 11, '#d7dde6', 2, 1);
    px(2, 13, '#d7dde6', 1, 2);
    px(1, 13, '#aab4c2', 1, 2);
    px(3, 14, '#aab4c2', 1, 1);
  },
  explosive_arrow(px) {
    // The arrow again, with a red charge lashed behind its tip.
    MATERIAL_ICON_PAINTERS.arrow(px);
    px(8, 5, '#c42c20', 3, 3);
    px(9, 5, '#e85a44', 1, 1);
    px(8, 6, '#ece4d0', 3, 1);
    px(11, 4, '#3a2a22', 1, 1);
  },
  satchel_charge(px) {
    // A stitched leather pouch, a band of wool round its middle, and a lit
    // fuse standing out of the top.
    px(3, 5, '#7c5228', 10, 8);
    px(4, 4, '#96682f', 8, 1);
    px(4, 6, '#b58548', 8, 6);
    px(5, 6, '#d3a766', 3, 1);
    px(3, 8, '#f2f0e6', 10, 2);
    px(4, 9, '#d8d5c8', 8, 1);
    px(4, 12, '#5c3c1c', 8, 1);
    px(5, 11, '#5c3c1c', 1, 1);
    px(10, 11, '#5c3c1c', 1, 1);
    px(8, 2, '#3a2a22', 1, 2);
    px(9, 1, '#ffb040', 1, 1);
    px(8, 1, '#ffe27a', 1, 1);
  },
  gunpowder(px) {
    // A small grey heap of grains, darker at the foot, a few loose specks.
    px(6, 6, '#8a8a8e', 4, 1);
    px(5, 7, '#7a7a80', 6, 2);
    px(4, 9, '#6c6c72', 8, 2);
    px(3, 11, '#5a5a60', 10, 2);
    px(6, 7, '#a6a6aa', 2, 1);
    px(5, 9, '#9a9aa0', 1, 1);
    px(9, 10, '#48484e', 1, 1);
    px(7, 11, '#9a9aa0', 1, 1);
    px(2, 13, '#6c6c72', 1, 1);
    px(13, 12, '#6c6c72', 1, 1);
    px(11, 6, '#7a7a80', 1, 1);
  },
  bucket(px) {
    // An iron pail: a wire handle arched over the rim, the body easing in
    // towards a narrower foot, shine down the left where the light lands.
    paintIconLine(px, 4, 7, 8, 2, '#a7a7af');
    paintIconLine(px, 12, 7, 8, 2, '#a7a7af');
    px(3, 7, '#c9c9d1', 10, 1);
    px(3, 8, '#8b8b93', 10, 1);
    px(3, 9, '#9a9aa2', 10, 2);
    px(4, 11, '#91919a', 8, 2);
    px(5, 13, '#8b8b93', 6, 1);
    px(5, 14, '#6f6f77', 6, 1);
    px(4, 9, '#d8d8e0', 2, 4);
    px(11, 9, '#71717a', 2, 2);
  },
  water_bucket(px) {
    // The same pail brimful: iron still round the rim, the sea in the body,
    // and a lighter line where the water's own surface catches the light.
    paintIconLine(px, 4, 7, 8, 2, '#a7a7af');
    paintIconLine(px, 12, 7, 8, 2, '#a7a7af');
    px(3, 7, '#c9c9d1', 10, 1);
    px(3, 9, '#2a67c6', 10, 2);
    px(4, 11, '#255cba', 8, 2);
    px(5, 13, '#1f4fa8', 6, 2);
    px(3, 8, '#5b9cf5', 10, 1);
    px(4, 9, '#4285e8', 2, 4);
    px(11, 9, '#1a4290', 2, 2);
  },
  lava_bucket(px) {
    // The same pail full of lava: orange in the body, a yellow skin where the
    // surface is hottest, and a dark crust in the shaded corner.
    paintIconLine(px, 4, 7, 8, 2, '#a7a7af');
    paintIconLine(px, 12, 7, 8, 2, '#a7a7af');
    px(3, 7, '#c9c9d1', 10, 1);
    px(3, 9, '#e0581a', 10, 2);
    px(4, 11, '#cf4a14', 8, 2);
    px(5, 13, '#b23d10', 6, 2);
    px(3, 8, '#ffd04a', 10, 1);
    px(4, 9, '#ff9a2e', 2, 4);
    px(11, 9, '#7a2a0c', 2, 2);
  }
};

function makeMaterialIcon(itemId) {
  const painter = MATERIAL_ICON_PAINTERS[itemId];
  if (!painter) {
    return makePixelIcon((px) => {
      px(3, 3, '#b8b8c0', 10, 10);
      px(4, 4, '#d8d8de', 8, 2);
    });
  }
  return makePixelIcon(painter);
}

/**
 * Lays the enchanted shimmer over an icon: violet bands running corner to
 * corner, drawn only over the item's own pixels, so an enchanted sword reads
 * as the same sword with a glow on it. Icons are drawn once, so it is still.
 */
function addEnchantGlint(canvas) {
  const ctx = canvas.getContext('2d');
  const size = canvas.width;
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = 'rgba(150, 90, 255, 0.28)';
  ctx.fillRect(0, 0, size, size);
  const band = size / 8;
  ctx.fillStyle = 'rgba(214, 180, 255, 0.42)';
  for (let offset = -size; offset < size * 2; offset += band * 3) {
    ctx.beginPath();
    ctx.moveTo(offset, 0);
    ctx.lineTo(offset + band, 0);
    ctx.lineTo(offset + band - size, size);
    ctx.lineTo(offset - size, size);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

export const ITEM_ICONS = new Map();

for (const [itemId, item] of ITEMS) {
  let canvas;
  // An enchanted item is drawn as its base and then made to shimmer.
  const drawnAs = item.base || itemId;
  if (item.kind === 'block') {
    canvas = makeBlockItemIcon(BLOCKS[item.blockId]);
  } else if (item.kind === 'tool' && MATERIAL_ICON_PAINTERS[drawnAs]) {
    // Tierless tools like shears, and the bows, carry their own painter
    // instead of a sprite wearing a tier palette.
    canvas = makePixelIcon(MATERIAL_ICON_PAINTERS[drawnAs]);
  } else if (item.kind === 'tool') {
    canvas = makeToolIcon(item);
  } else if (item.kind === 'armor') {
    canvas = makeArmorIcon(item);
  } else if (item.kind === 'dye') {
    canvas = makeDyeIcon(item);
  } else {
    canvas = makeMaterialIcon(itemId);
  }
  if (item.enchanted) addEnchantGlint(canvas);
  ITEM_ICONS.set(itemId, { canvas, url: canvas.toDataURL() });
}

const DYED_ARMOR_ICONS = new Map();

/**
 * Icon art for any item id with an optional armour dye hex colour. Undyed items
 * return the prebuilt static icon; dyed armour icons are painted lazily and
 * cached by `itemId:dye` so hotbar, screens, drops and held view share one canvas.
 */
export function iconForItem(itemId, dye = null) {
  if (!dye) return ITEM_ICONS.get(itemId) || null;
  const item = ITEMS.get(itemId);
  if (!item || item.kind !== 'armor') return ITEM_ICONS.get(itemId) || null;
  const key = itemId + ':' + dye.toLowerCase();
  let art = DYED_ARMOR_ICONS.get(key);
  if (!art) {
    const canvas = makeArmorIcon(item, dye);
    if (item.enchanted) addEnchantGlint(canvas);
    art = { canvas, url: canvas.toDataURL() };
    DYED_ARMOR_ICONS.set(key, art);
  }
  return art;
}

/** Icon art for a live stack, honouring armour dye colour when present. */
export function iconForStack(stack) {
  if (!stack) return null;
  return iconForItem(stack.id, stack.dye || null);
}

function averageTileColor(tileIndex) {
  const tx = (tileIndex % ATLAS_GRID) * ATLAS_TILE;
  const ty = ((tileIndex / ATLAS_GRID) | 0) * ATLAS_TILE;
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = 0; y < ATLAS_TILE; y++) {
    for (let x = 0; x < ATLAS_TILE; x++) {
      const p = ((ty + y) * ATLAS_SIZE + tx + x) * 4;
      if (atlasPixels[p + 3] < 32) continue;
      r += atlasPixels[p];
      g += atlasPixels[p + 1];
      b += atlasPixels[p + 2];
      n++;
    }
  }
  if (!n) return 0x9a9a9a;
  return ((Math.round(r / n) << 16) | (Math.round(g / n) << 8) | Math.round(b / n));
}

for (const block of BLOCKS) {
  if (!block.tiles) continue;
  block.particleColor = averageTileColor(block.tileSide);
}
