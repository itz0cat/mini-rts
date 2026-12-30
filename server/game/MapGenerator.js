const { MAP_WIDTH, MAP_HEIGHT, RESOURCE_NODES } = require('../../shared/game-config');

// Simple deterministic PRNG (Mulberry32)
function createRng(seed) {
  let s = seed >>> 0;
  return function next() {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates a balanced, rotationally symmetrical medieval battlefield.
 * Player 1 starts bottom-left; Player 2 starts top-right.
 */
function generateMap(seed = 1337) {
  const rng = createRng(seed);
  const w = MAP_WIDTH;
  const h = MAP_HEIGHT;

  // Terrain grid: 0 = grass, 1 = meadow/flower grass, 2 = dirt path, 3 = stone floor
  const terrain = Array.from({ length: h }, () => new Uint8Array(w));
  const resources = [];
  const occupied = new Set();
  const key = (tx, ty) => `${tx},${ty}`;
  const inBounds = (tx, ty) => tx >= 0 && ty >= 0 && tx < w && ty < h;

  // Base HQ top-left tile coordinates (3x3 footprint)
  const p1Hq = { tx: 4, ty: h - 7 };
  const p2Hq = { tx: w - 7, ty: 4 };

  // Subtle dirt road connecting both bases diagonally across the center
  const steps = 60;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const cx = Math.round(p1Hq.tx + 1 + (p2Hq.tx - p1Hq.tx) * t);
    const cy = Math.round(p1Hq.ty + 1 + (p2Hq.ty - p1Hq.ty) * t);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (inBounds(cx + dx, cy + dy) && Math.abs(dx) + Math.abs(dy) <= 1) {
          terrain[cy + dy][cx + dx] = 2;
        }
      }
    }
  }

  // Paint meadow patches symmetrically
  for (let i = 0; i < 24; i++) {
    const cx = Math.floor(rng() * w);
    const cy = Math.floor(rng() * h);
    const r = 1 + Math.floor(rng() * 2);
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= r * r + 1) {
          const ax = cx + dx;
          const ay = cy + dy;
          const bx = w - 1 - ax;
          const by = h - 1 - ay;
          if (inBounds(ax, ay) && terrain[ay][ax] === 0) terrain[ay][ax] = 1;
          if (inBounds(bx, by) && terrain[by][bx] === 0) terrain[by][bx] = 1;
        }
      }
    }
  }

  // Clear rings around HQs & main road keep-out
  const isProtected = (tx, ty) => {
    // Border keep-in margin
    if (tx <= 0 || ty <= 0 || tx >= w - 1 || ty >= h - 1) return true;
    // Around P1 HQ
    if (tx >= p1Hq.tx - 3 && tx <= p1Hq.tx + 5 && ty >= p1Hq.ty - 3 && ty <= p1Hq.ty + 5) return true;
    // Around P2 HQ
    if (tx >= p2Hq.tx - 3 && tx <= p2Hq.tx + 5 && ty >= p2Hq.ty - 3 && ty <= p2Hq.ty + 5) return true;
    // Don't block center road spine
    if (terrain[ty][tx] === 2) return true;
    return false;
  };

  let resSeq = 1;
  const addResourcePair = (tx, ty, type, force = false) => {
    const mx = w - 1 - tx;
    const my = h - 1 - ty;
    if (!inBounds(tx, ty) || !inBounds(mx, my)) return false;
    if (!force && (isProtected(tx, ty) || isProtected(mx, my))) return false;
    if (occupied.has(key(tx, ty)) || occupied.has(key(mx, my))) return false;

    const cfg = RESOURCE_NODES[type];
    occupied.add(key(tx, ty));
    resources.push({
      id: `r${resSeq++}`,
      type,
      tx,
      ty,
      amount: cfg.amount,
      maxAmount: cfg.amount,
    });

    if (mx !== tx || my !== ty) {
      occupied.add(key(mx, my));
      resources.push({
        id: `r${resSeq++}`,
        type,
        tx: mx,
        ty: my,
        amount: cfg.amount,
        maxAmount: cfg.amount,
      });
    }
    return true;
  };

  // Starting safe stone floor plaza under HQs
  for (let dy = -1; dy <= 3; dy++) {
    for (let dx = -1; dx <= 3; dx++) {
      if (inBounds(p1Hq.tx + dx, p1Hq.ty + dy)) terrain[p1Hq.ty + dy][p1Hq.tx + dx] = 3;
      if (inBounds(p2Hq.tx + dx, p2Hq.ty + dy)) terrain[p2Hq.ty + dy][p2Hq.tx + dx] = 3;
    }
  }

  // Guaranteed starting resources near each HQ (fair & symmetrical)
  // Gold veins (3 each side)
  addResourcePair(2, h - 11, 'gold_vein', true);
  addResourcePair(3, h - 11, 'gold_vein', true);
  addResourcePair(2, h - 10, 'gold_vein', true);

  // Stone deposits (2 each side)
  addResourcePair(9, h - 3, 'stone_rock', true);
  addResourcePair(10, h - 3, 'stone_rock', true);

  // Starting woodline near base (6 trees each side)
  const nearTrees = [
    [2, h - 5], [2, h - 4], [2, h - 3],
    [3, h - 3], [8, h - 10], [9, h - 10],
  ];
  for (const [tx, ty] of nearTrees) {
    addResourcePair(tx, ty, 'tree', true);
  }

  // Contested mid-map rich deposits (reward map control!)
  addResourcePair(Math.floor(w / 2) - 2, Math.floor(h / 2) + 2, 'gold_vein', true);
  addResourcePair(Math.floor(w / 2) - 3, Math.floor(h / 2) + 2, 'gold_vein', true);
  addResourcePair(Math.floor(w / 2) - 6, Math.floor(h / 2) - 5, 'stone_rock', true);
  addResourcePair(Math.floor(w / 2) - 7, Math.floor(h / 2) - 5, 'stone_rock', true);

  // Extra expansion gold veins along flanks
  addResourcePair(12, 4, 'gold_vein', true);
  addResourcePair(13, 4, 'gold_vein', true);

  // Symmetrical forest groves scattered organically
  const groveCenters = 11;
  for (let g = 0; g < groveCenters; g++) {
    const gx = 3 + Math.floor(rng() * (w / 2 - 4));
    const gy = 3 + Math.floor(rng() * (h - 6));
    const count = 3 + Math.floor(rng() * 5);
    for (let i = 0; i < count; i++) {
      const tx = gx + Math.floor((rng() - 0.5) * 4);
      const ty = gy + Math.floor((rng() - 0.5) * 4);
      addResourcePair(tx, ty, 'tree', false);
    }
  }

  // Small border tree accents
  for (let x = 2; x < w - 2; x += 2) {
    if (rng() < 0.45) addResourcePair(x, 1, 'tree', false);
  }

  // Flatten terrain to plain arrays for compact JSON serialization
  const terrainRows = terrain.map((row) => Array.from(row));

  return {
    seed,
    width: w,
    height: h,
    terrain: terrainRows,
    resources,
    spawns: {
      1: p1Hq,
      2: p2Hq,
    },
  };
}

module.exports = { generateMap };
