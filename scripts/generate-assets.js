/**
 * Pure-Node pixel-art PNG asset generator for Mini RTS.
 * Zero external image dependencies — uses built-in zlib + CRC32 to emit crisp
 * 1:1 pixel-art PNG files following Pixelcore's aesthetic discipline:
 *   - Top-left warm sunlight key, cool slate shadows
 *   - Calm terrain (~70% quiet, 30% structural detail), high-contrast actors
 *   - Coherent medieval palette with crisp dark ink outlines on units/buildings
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const OUT_DIR = path.join(__dirname, '..', 'client', 'assets', 'sprites');
fs.mkdirSync(OUT_DIR, { recursive: true });

// --- Minimal PNG encoder ---
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function savePng(filename, width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const png = Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  fs.writeFileSync(path.join(OUT_DIR, filename), png);
}

// --- Simple Pixel Canvas ---
function hexToRgba(hex, a = 255) {
  if (typeof hex === 'string') hex = parseInt(hex.replace('#', ''), 16);
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255, a];
}

class Canvas {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.buf = Buffer.alloc(w * h * 4);
  }
  px(x, y, hex, a = 255) {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const [r, g, b, al] = hexToRgba(hex, a);
    const i = (y * this.w + x) * 4;
    if (al === 255 || this.buf[i + 3] === 0) {
      this.buf[i] = r; this.buf[i + 1] = g; this.buf[i + 2] = b; this.buf[i + 3] = al;
    } else {
      const sa = al / 255;
      const da = this.buf[i + 3] / 255;
      const oa = sa + da * (1 - sa);
      this.buf[i] = Math.round((r * sa + this.buf[i] * da * (1 - sa)) / oa);
      this.buf[i + 1] = Math.round((g * sa + this.buf[i + 1] * da * (1 - sa)) / oa);
      this.buf[i + 2] = Math.round((b * sa + this.buf[i + 2] * da * (1 - sa)) / oa);
      this.buf[i + 3] = Math.round(oa * 255);
    }
  }
  rect(x, y, w, h, hex, a = 255) {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) this.px(x + dx, y + dy, hex, a);
    }
  }
  strokeRect(x, y, w, h, hex, a = 255) {
    this.rect(x, y, w, 1, hex, a);
    this.rect(x, y + h - 1, w, 1, hex, a);
    this.rect(x, y, 1, h, hex, a);
    this.rect(x + w - 1, y, 1, h, hex, a);
  }
  ellipse(cx, cy, rx, ry, hex, a = 255) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x - cx) / rx;
        const dy = (y - cy) / ry;
        if (dx * dx + dy * dy <= 1.0) this.px(x, y, hex, a);
      }
    }
  }
  line(x0, y0, x1, y1, hex, a = 255) {
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
    const dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    while (true) {
      this.px(x0, y0, hex, a);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }
  outline(hex = 0x1d1a16) {
    const copy = Buffer.from(this.buf);
    const [r, g, b] = hexToRgba(hex);
    const has = (x, y) => {
      if (x < 0 || y < 0 || x >= this.w || y >= this.h) return false;
      return copy[(y * this.w + x) * 4 + 3] > 200;
    };
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const i = (y * this.w + x) * 4;
        if (copy[i + 3] > 0) continue;
        if (has(x - 1, y) || has(x + 1, y) || has(x, y - 1) || has(x, y + 1)) {
          this.buf[i] = r; this.buf[i + 1] = g; this.buf[i + 2] = b; this.buf[i + 3] = 255;
        }
      }
    }
  }
  save(name) {
    savePng(name, this.w, this.h, this.buf);
  }
}

// Seeded deterministic helper
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// Medieval Palette
const PAL = {
  ink: 0x1e1914,
  grassBase: 0x527545,
  grassLight: 0x628850,
  grassDark: 0x426137,
  grassSpec: 0x719a59,
  dirtBase: 0x8f714c,
  dirtLight: 0xa4845b,
  dirtDark: 0x725737,
  stoneBase: 0x848684,
  stoneLight: 0xa6a8a3,
  stoneDark: 0x5f6262,
  stoneDeep: 0x434648,
  woodBase: 0x7a502d,
  woodLight: 0x9c6a3e,
  woodDark: 0x4f321c,
  roofTile: 0x6c4230,
  goldBase: 0xe3b437,
  goldLight: 0xffe06b,
  goldDark: 0x9b6d17,
  iron: 0xc2c8ce,
  ironDark: 0x6e7680,
  skin: 0xe0b28a,
  skinDark: 0xb7845e,
  leafDark: 0x2c4a26,
  leafMid: 0x3e6a32,
  leafLight: 0x5c9142,
  leafHi: 0x7db354,
};

const TEAMS = {
  1: { main: 0x3b7dd8, light: 0x76b1f7, dark: 0x1e437a, roof: 0x2e5896 }, // Royal Azure
  2: { main: 0xc94038, light: 0xef7d75, dark: 0x701c17, roof: 0x942a24 }, // Crimson Ember
};

// =====================================
// 1. Terrain Tiles (32x32 each)
// =====================================
function generateTerrain() {
  // Grass (calm low-contrast moss patches, no noisy speckle)
  const g = new Canvas(32, 32);
  g.rect(0, 0, 32, 32, PAL.grassBase);
  const rg = rng(101);
  for (let i = 0; i < 6; i++) {
    const x = Math.floor(rg() * 26);
    const y = Math.floor(rg() * 26);
    g.rect(x, y, 4, 2, rg() < 0.55 ? PAL.grassLight : PAL.grassDark);
  }
  g.save('tile_grass.png');

  // Meadow (soft clover clusters, subtle depth variation)
  const m = new Canvas(32, 32);
  m.rect(0, 0, 32, 32, 0x567a48);
  const rm = rng(202);
  for (let i = 0; i < 7; i++) {
    m.rect(Math.floor(rm() * 24), Math.floor(rm() * 24), 5, 3, rm() < 0.6 ? PAL.grassLight : PAL.grassDark);
  }
  // One tiny calm flower cluster instead of scattered dots
  m.rect(10, 14, 2, 2, 0xe8dfa8);
  m.px(11, 16, PAL.grassDark);
  m.save('tile_meadow.png');

  // Dirt Road
  const d = new Canvas(32, 32);
  d.rect(0, 0, 32, 32, PAL.dirtBase);
  const rd = rng(303);
  for (let i = 0; i < 20; i++) {
    d.rect(Math.floor(rd() * 29), Math.floor(rd() * 29), 3, 2, rd() < 0.5 ? PAL.dirtLight : PAL.dirtDark);
  }
  d.px(6, 12, PAL.stoneDark); d.px(7, 12, PAL.stoneLight);
  d.px(24, 24, PAL.stoneDark);
  d.save('tile_dirt.png');

  // Courtyard Cobblestone
  const s = new Canvas(32, 32);
  s.rect(0, 0, 32, 32, PAL.stoneDark);
  const stones = [
    [1, 1, 14, 9], [16, 1, 15, 9],
    [1, 11, 9, 9], [11, 11, 11, 9], [23, 11, 8, 9],
    [1, 21, 15, 10], [17, 21, 14, 10],
  ];
  stones.forEach(([x, y, w, h], idx) => {
    s.rect(x, y, w, h, idx % 2 === 0 ? PAL.stoneBase : 0x7a7d7b);
    s.rect(x, y, w, 1, PAL.stoneLight);
    s.rect(x, y, 1, h, PAL.stoneLight);
    s.rect(x, y + h - 1, w, 1, PAL.stoneDeep);
  });
  s.save('tile_stone.png');
}

// =====================================
// 2. Resource Nodes (32x32)
// =====================================
function generateResources() {
  // Tree (oak canopy with sunlit top-left)
  const t = new Canvas(32, 32);
  t.ellipse(17, 26, 9, 4, PAL.ink, 90); // soft shadow
  t.rect(13, 19, 6, 8, PAL.woodDark);
  t.rect(14, 19, 3, 8, PAL.woodBase);
  t.ellipse(16, 14, 11, 10, PAL.leafDark);
  t.ellipse(14, 12, 9, 8, PAL.leafMid);
  t.ellipse(12, 10, 6, 5, PAL.leafLight);
  t.ellipse(11, 8, 3, 2, PAL.leafHi);
  t.outline(PAL.ink);
  t.save('res_tree.png');

  // Gold Vein
  const g = new Canvas(32, 32);
  g.ellipse(16, 25, 11, 4, PAL.ink, 90);
  g.ellipse(16, 18, 11, 8, PAL.stoneDeep);
  g.ellipse(15, 16, 9, 6, PAL.stoneDark);
  g.rect(9, 13, 6, 4, PAL.goldDark); g.rect(10, 13, 4, 3, PAL.goldBase); g.rect(10, 13, 2, 1, PAL.goldLight);
  g.rect(17, 15, 5, 5, PAL.goldDark); g.rect(18, 16, 4, 3, PAL.goldBase); g.px(19, 16, PAL.goldLight);
  g.rect(13, 20, 5, 3, PAL.goldBase); g.px(14, 20, PAL.goldLight);
  g.outline(PAL.ink);
  g.save('res_gold.png');

  // Stone Quarry Deposit
  const s = new Canvas(32, 32);
  s.ellipse(16, 25, 11, 4, PAL.ink, 90);
  s.ellipse(16, 19, 11, 7, PAL.stoneDeep);
  s.rect(8, 13, 10, 9, PAL.stoneDark);
  s.rect(9, 13, 8, 7, PAL.stoneBase);
  s.rect(9, 13, 7, 2, PAL.stoneLight);
  s.rect(16, 10, 9, 11, PAL.stoneDark);
  s.rect(17, 11, 7, 8, PAL.stoneBase);
  s.rect(17, 11, 6, 2, PAL.stoneLight);
  s.outline(PAL.ink);
  s.save('res_stone.png');
}

// =====================================
// 3. Buildings (per team: _1 & _2)
// =====================================
function drawBanner(c, x, y, team) {
  c.rect(x, y, 2, 14, PAL.woodDark);
  c.rect(x + 2, y + 1, 7, 6, team.main);
  c.rect(x + 2, y + 1, 7, 2, team.light);
  c.rect(x + 2, y + 6, 3, 1, team.dark);
  c.rect(x + 6, y + 6, 3, 1, team.dark);
}

function generateBuildings() {
  for (const slot of [1, 2]) {
    const team = TEAMS[slot];

    // HQ (96x96 = 3x3 tiles)
    const hq = new Canvas(96, 96);
    hq.rect(10, 74, 78, 14, PAL.ink, 80); // shadow
    // Main keep wall
    hq.rect(14, 24, 68, 56, PAL.stoneDark);
    hq.rect(16, 26, 64, 52, PAL.stoneBase);
    hq.rect(16, 26, 64, 5, PAL.stoneLight);
    // Brick seams
    for (let y = 36; y < 74; y += 8) {
      hq.rect(18, y, 60, 1, PAL.stoneDark);
    }
    // 4 Corner Towers
    const towers = [[8, 12], [66, 12], [8, 56], [66, 56]];
    for (const [tx, ty] of towers) {
      hq.rect(tx, ty, 22, 26, PAL.stoneDark);
      hq.rect(tx + 2, ty + 2, 18, 22, PAL.stoneBase);
      hq.rect(tx, ty, 22, 10, team.roof);
      hq.rect(tx + 2, ty + 1, 18, 3, team.light);
      // Crenellations
      hq.rect(tx + 2, ty + 10, 4, 3, PAL.stoneLight);
      hq.rect(tx + 9, ty + 10, 4, 3, PAL.stoneLight);
      hq.rect(tx + 16, ty + 10, 4, 3, PAL.stoneLight);
    }
    // Central roof & crest
    hq.rect(28, 30, 40, 26, team.dark);
    hq.rect(30, 32, 36, 22, team.roof);
    hq.rect(32, 34, 32, 6, team.light);
    hq.rect(42, 38, 12, 12, PAL.goldBase);
    hq.rect(44, 40, 8, 8, PAL.goldLight);
    // Gatehouse arch
    hq.rect(38, 60, 20, 20, PAL.woodDark);
    hq.rect(41, 63, 14, 17, PAL.ink);
    hq.rect(43, 65, 10, 15, PAL.woodBase);
    hq.rect(47, 65, 2, 15, PAL.woodDark);
    // Banner
    drawBanner(hq, 46, 12, team);
    hq.outline(PAL.ink);
    hq.save(`b_hq_${slot}.png`);

    // Barracks (64x64)
    const br = new Canvas(64, 64);
    br.rect(6, 48, 52, 10, PAL.ink, 80);
    br.rect(8, 22, 48, 32, PAL.stoneDark);
    br.rect(10, 24, 44, 28, PAL.stoneBase);
    // Sloped team roof
    br.rect(6, 12, 52, 16, team.dark);
    br.rect(8, 14, 48, 11, team.roof);
    br.rect(10, 15, 44, 4, team.light);
    // Timber door
    br.rect(25, 36, 14, 18, PAL.woodDark);
    br.rect(27, 38, 10, 16, PAL.woodBase);
    // Crossed swords emblem
    br.line(27, 17, 37, 25, PAL.iron);
    br.line(37, 17, 27, 25, PAL.iron);
    br.outline(PAL.ink);
    br.save(`b_barracks_${slot}.png`);

    // Archery Range (64x64)
    const ar = new Canvas(64, 64);
    ar.rect(6, 48, 52, 10, PAL.ink, 80);
    ar.rect(8, 20, 48, 30, PAL.woodDark);
    ar.rect(10, 22, 44, 26, PAL.grassDark);
    // Canopy awning
    ar.rect(6, 10, 52, 14, team.roof);
    ar.rect(8, 11, 48, 4, team.light);
    // Targets
    for (const tx of [20, 42]) {
      ar.ellipse(tx, 39, 6, 6, 0xe8dcc4);
      ar.ellipse(tx, 39, 4, 4, team.main);
      ar.ellipse(tx, 39, 2, 2, PAL.goldBase);
    }
    ar.outline(PAL.ink);
    ar.save(`b_archery_${slot}.png`);

    // Stable (64x64)
    const st = new Canvas(64, 64);
    st.rect(6, 48, 52, 10, PAL.ink, 80);
    // Wooden paddock fence
    st.rect(8, 34, 48, 18, PAL.dirtBase);
    st.strokeRect(8, 34, 48, 18, PAL.woodDark);
    // Barn roof
    st.rect(8, 10, 48, 24, PAL.woodDark);
    st.rect(10, 12, 44, 20, 0x9b6b3a);
    st.rect(10, 12, 44, 5, 0xb8844c);
    // Team stripe
    st.rect(10, 26, 44, 5, team.main);
    st.rect(24, 34, 16, 10, PAL.ink);
    st.rect(26, 36, 12, 8, PAL.woodDark);
    st.outline(PAL.ink);
    st.save(`b_stable_${slot}.png`);

    // Workshop (64x64)
    const ws = new Canvas(64, 64);
    ws.rect(6, 48, 52, 10, PAL.ink, 80);
    ws.rect(8, 20, 48, 32, PAL.stoneDark);
    ws.rect(10, 22, 44, 28, PAL.stoneBase);
    ws.rect(10, 12, 36, 14, team.roof);
    ws.rect(12, 13, 32, 4, team.light);
    // Chimney
    ws.rect(44, 8, 10, 16, PAL.stoneDeep);
    ws.rect(45, 9, 8, 3, 0x222222);
    // Wooden gear/wheel icon
    ws.ellipse(24, 38, 7, 7, PAL.woodDark);
    ws.ellipse(24, 38, 4, 4, PAL.ironDark);
    ws.rect(36, 34, 12, 10, PAL.ironDark);
    ws.rect(38, 35, 8, 4, PAL.iron);
    ws.outline(PAL.ink);
    ws.save(`b_workshop_${slot}.png`);

    // Gold Mine (64x64)
    const gm = new Canvas(64, 64);
    gm.ellipse(32, 44, 24, 14, PAL.stoneDeep);
    gm.ellipse(32, 34, 22, 16, PAL.stoneDark);
    gm.ellipse(30, 30, 18, 12, PAL.stoneBase);
    // Tunnel opening
    gm.rect(22, 30, 20, 18, PAL.woodBase);
    gm.rect(25, 34, 14, 14, PAL.ink);
    // Gold veins glinting
    gm.rect(14, 24, 6, 4, PAL.goldBase); gm.px(15, 24, PAL.goldLight);
    gm.rect(42, 26, 7, 4, PAL.goldBase); gm.px(44, 26, PAL.goldLight);
    gm.rect(26, 46, 12, 5, PAL.goldDark); gm.rect(28, 46, 8, 3, PAL.goldLight);
    drawBanner(gm, 44, 14, team);
    gm.outline(PAL.ink);
    gm.save(`b_gold_mine_${slot}.png`);

    // Lumber Mill (64x64)
    const lm = new Canvas(64, 64);
    lm.rect(6, 48, 52, 10, PAL.ink, 80);
    lm.rect(8, 22, 40, 28, PAL.woodDark);
    lm.rect(10, 24, 36, 24, PAL.woodBase);
    lm.rect(6, 14, 44, 12, team.roof);
    lm.rect(8, 15, 40, 4, team.light);
    // Stacked logs
    for (let i = 0; i < 3; i++) {
      lm.rect(14, 34 + i * 5, 26, 4, PAL.woodLight);
      lm.rect(14, 37 + i * 5, 26, 1, PAL.woodDark);
    }
    // Saw blade
    lm.ellipse(49, 36, 7, 7, PAL.ironDark);
    lm.ellipse(49, 36, 5, 5, PAL.iron);
    lm.outline(PAL.ink);
    lm.save(`b_lumber_mill_${slot}.png`);

    // Stone Quarry (64x64)
    const sq = new Canvas(64, 64);
    sq.rect(6, 14, 52, 42, PAL.stoneDeep);
    sq.rect(10, 18, 44, 34, PAL.stoneDark);
    sq.rect(14, 22, 36, 26, PAL.stoneBase);
    // Cut stone blocks
    sq.rect(16, 24, 14, 10, PAL.stoneLight);
    sq.rect(34, 30, 14, 12, PAL.stoneLight);
    // Timber crane
    sq.rect(12, 10, 4, 28, PAL.woodBase);
    sq.rect(12, 10, 26, 4, PAL.woodLight);
    sq.line(36, 14, 36, 28, PAL.iron);
    drawBanner(sq, 46, 10, team);
    sq.outline(PAL.ink);
    sq.save(`b_stone_quarry_${slot}.png`);

    // Watchtower (32x32)
    const wt = new Canvas(32, 32);
    wt.rect(6, 24, 20, 6, PAL.ink, 90);
    wt.rect(8, 8, 16, 20, PAL.stoneDark);
    wt.rect(10, 10, 12, 16, PAL.stoneBase);
    wt.rect(6, 4, 20, 7, team.roof);
    wt.rect(7, 5, 18, 2, team.light);
    wt.rect(14, 14, 4, 6, PAL.ink);
    wt.rect(20, 1, 2, 7, PAL.woodDark);
    wt.rect(22, 1, 5, 4, team.main);
    wt.outline(PAL.ink);
    wt.save(`b_watchtower_${slot}.png`);
  }
}

// =====================================
// 4. Units (32x32 each, per team)
// =====================================
function generateUnits() {
  for (const slot of [1, 2]) {
    const team = TEAMS[slot];

    // Worker
    const wk = new Canvas(32, 32);
    wk.ellipse(16, 26, 7, 3, PAL.ink, 90);
    wk.rect(12, 16, 8, 9, team.main);
    wk.rect(12, 16, 8, 3, team.light);
    wk.ellipse(16, 12, 4, 4, PAL.skin);
    wk.rect(12, 8, 8, 3, PAL.woodLight); // cap
    wk.rect(12, 24, 3, 3, PAL.woodDark);
    wk.rect(17, 24, 3, 3, PAL.woodDark);
    // Pickaxe
    wk.line(21, 18, 26, 10, PAL.woodBase);
    wk.rect(23, 9, 5, 2, PAL.iron);
    wk.outline(PAL.ink);
    wk.save(`u_worker_${slot}.png`);

    // Soldier (helmet, sword, shield)
    const sd = new Canvas(32, 32);
    sd.ellipse(16, 26, 8, 3, PAL.ink, 90);
    sd.rect(11, 15, 10, 10, team.main);
    sd.rect(12, 16, 8, 3, PAL.iron); // breastplate trim
    sd.ellipse(16, 11, 4, 4, PAL.iron); // helm
    sd.rect(13, 11, 6, 2, PAL.skinDark);
    sd.rect(12, 24, 3, 3, PAL.ironDark);
    sd.rect(17, 24, 3, 3, PAL.ironDark);
    // Shield
    sd.rect(6, 15, 6, 9, team.dark);
    sd.rect(7, 16, 4, 7, team.main);
    sd.rect(8, 17, 2, 5, PAL.goldBase);
    // Sword
    sd.rect(22, 8, 2, 11, PAL.iron);
    sd.rect(20, 17, 6, 2, PAL.goldBase);
    sd.outline(PAL.ink);
    sd.save(`u_soldier_${slot}.png`);

    // Archer (hood, bow)
    const ar = new Canvas(32, 32);
    ar.ellipse(16, 26, 7, 3, PAL.ink, 90);
    ar.rect(12, 15, 8, 10, team.dark);
    ar.rect(13, 16, 6, 5, team.main);
    ar.ellipse(16, 11, 4, 4, team.main); // hood
    ar.rect(14, 11, 4, 2, PAL.skin);
    ar.rect(12, 24, 3, 3, PAL.woodDark);
    ar.rect(17, 24, 3, 3, PAL.woodDark);
    // Curved bow
    ar.line(22, 10, 25, 15, PAL.woodLight);
    ar.line(25, 15, 22, 21, PAL.woodLight);
    ar.line(21, 10, 21, 21, 0xdedede);
    ar.outline(PAL.ink);
    ar.save(`u_archer_${slot}.png`);

    // Knight (mounted armored horse + plume + lance)
    const kn = new Canvas(32, 32);
    kn.ellipse(16, 27, 11, 3, PAL.ink, 95);
    // Horse body
    kn.rect(7, 17, 16, 8, 0x6b472b);
    kn.rect(8, 17, 14, 3, 0x875c3a);
    kn.rect(20, 13, 5, 7, 0x6b472b); // neck/head
    kn.rect(8, 24, 3, 4, 0x422b19);
    kn.rect(19, 24, 3, 4, 0x422b19);
    // Caparison (team cloth)
    kn.rect(9, 19, 11, 5, team.main);
    kn.rect(10, 20, 9, 2, team.light);
    // Rider
    kn.rect(12, 10, 7, 9, PAL.iron);
    kn.rect(13, 6, 5, 5, PAL.iron);
    kn.rect(13, 3, 5, 3, team.light); // plume
    // Lance
    kn.line(18, 14, 30, 8, PAL.iron);
    kn.rect(20, 12, 4, 3, team.main);
    kn.outline(PAL.ink);
    kn.save(`u_knight_${slot}.png`);

    // Catapult (heavy oak siege engine)
    const cp = new Canvas(32, 32);
    cp.ellipse(16, 27, 12, 3, PAL.ink, 95);
    // Base frame
    cp.rect(6, 17, 20, 6, PAL.woodDark);
    cp.rect(7, 18, 18, 4, PAL.woodBase);
    // Wheels
    cp.ellipse(9, 24, 4, 4, PAL.woodDark); cp.ellipse(9, 24, 2, 2, PAL.ironDark);
    cp.ellipse(23, 24, 4, 4, PAL.woodDark); cp.ellipse(23, 24, 2, 2, PAL.ironDark);
    // Team banner trim
    cp.rect(12, 18, 8, 3, team.main);
    // Throwing arm + stone boulder
    cp.line(18, 17, 8, 8, PAL.woodLight);
    cp.line(19, 17, 9, 8, PAL.woodBase);
    cp.ellipse(8, 7, 3, 3, PAL.stoneLight);
    cp.outline(PAL.ink);
    cp.save(`u_catapult_${slot}.png`);
  }
}

// =====================================
// 5. UI Resource Icons (16x16)
// =====================================
function generateIcons() {
  // Gold Coin
  const g = new Canvas(16, 16);
  g.ellipse(8, 8, 6, 6, PAL.goldDark);
  g.ellipse(8, 8, 5, 5, PAL.goldBase);
  g.ellipse(7, 6, 2, 2, PAL.goldLight);
  g.outline(PAL.ink);
  g.save('icon_gold.png');

  // Wood Log
  const w = new Canvas(16, 16);
  w.rect(3, 5, 10, 6, PAL.woodBase);
  w.rect(3, 5, 10, 2, PAL.woodLight);
  w.ellipse(4, 8, 2, 3, 0xd8b282);
  w.px(4, 8, PAL.woodDark);
  w.outline(PAL.ink);
  w.save('icon_wood.png');

  // Stone Block
  const s = new Canvas(16, 16);
  s.rect(3, 5, 10, 8, PAL.stoneDark);
  s.rect(4, 4, 8, 6, PAL.stoneBase);
  s.rect(4, 4, 7, 2, PAL.stoneLight);
  s.outline(PAL.ink);
  s.save('icon_stone.png');

  // Population Helmet
  const p = new Canvas(16, 16);
  p.ellipse(8, 8, 5, 5, PAL.ironDark);
  p.ellipse(8, 7, 4, 4, PAL.iron);
  p.rect(5, 8, 6, 2, PAL.ink);
  p.rect(7, 2, 2, 3, TEAMS[1].main);
  p.outline(PAL.ink);
  p.save('icon_pop.png');
}

generateTerrain();
generateResources();
generateBuildings();
generateUnits();
generateIcons();

const files = fs.readdirSync(OUT_DIR);
console.log(`Generated ${files.length} pixel-art PNG assets in ${OUT_DIR}`);
