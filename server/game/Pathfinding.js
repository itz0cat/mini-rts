const { MAP_WIDTH, MAP_HEIGHT } = require('../../shared/game-config');

const DIRS = [
  [1, 0, 1.0],
  [-1, 0, 1.0],
  [0, 1, 1.0],
  [0, -1, 1.0],
  [1, 1, 1.414],
  [-1, 1, 1.414],
  [1, -1, 1.414],
  [-1, -1, 1.414],
];

/**
 * Lightweight binary min-heap for fast A* open set.
 */
class MinHeap {
  constructor() {
    this.data = [];
  }
  get size() {
    return this.data.length;
  }
  push(node) {
    const d = this.data;
    d.push(node);
    let i = d.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (d[p].f <= d[i].f) break;
      const tmp = d[p];
      d[p] = d[i];
      d[i] = tmp;
      i = p;
    }
  }
  pop() {
    const d = this.data;
    if (d.length === 0) return null;
    const top = d[0];
    const last = d.pop();
    if (d.length > 0) {
      d[0] = last;
      let i = 0;
      const n = d.length;
      while (true) {
        let smallest = i;
        const l = i * 2 + 1;
        const r = i * 2 + 2;
        if (l < n && d[l].f < d[smallest].f) smallest = l;
        if (r < n && d[r].f < d[smallest].f) smallest = r;
        if (smallest === i) break;
        const tmp = d[i];
        d[i] = d[smallest];
        d[smallest] = tmp;
        i = smallest;
      }
    }
    return top;
  }
}

function findNearestWalkable(tx, ty, isBlocked, maxRadius = 8) {
  if (!isBlocked(tx, ty)) return { tx, ty };
  for (let r = 1; r <= maxRadius; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
        const nx = tx + dx;
        const ny = ty + dy;
        if (nx >= 0 && ny >= 0 && nx < MAP_WIDTH && ny < MAP_HEIGHT && !isBlocked(nx, ny)) {
          return { tx: nx, ty: ny };
        }
      }
    }
  }
  return null;
}

/**
 * Computes a tile path from (sx, sy) to (gx, gy).
 * Returns array of { tx, ty } excluding the start tile.
 */
function findPath(sx, sy, gx, gy, isBlocked, maxIterations = 900) {
  const start = findNearestWalkable(sx, sy, isBlocked, 3) || { tx: sx, ty: sy };
  const goal = findNearestWalkable(gx, gy, isBlocked, 7);
  if (!goal) return [];
  if (start.tx === goal.tx && start.ty === goal.ty) return [];

  const idx = (x, y) => y * MAP_WIDTH + x;
  const total = MAP_WIDTH * MAP_HEIGHT;
  const gScore = new Float32Array(total);
  gScore.fill(Infinity);
  const cameFrom = new Int32Array(total);
  cameFrom.fill(-1);
  const closed = new Uint8Array(total);

  const h = (x, y) => {
    const dx = Math.abs(x - goal.tx);
    const dy = Math.abs(y - goal.ty);
    return Math.max(dx, dy) + 0.414 * Math.min(dx, dy);
  };

  const open = new MinHeap();
  const sIdx = idx(start.tx, start.ty);
  const gIdx = idx(goal.tx, goal.ty);
  gScore[sIdx] = 0;
  open.push({ x: start.tx, y: start.ty, f: h(start.tx, start.ty), id: sIdx });

  let bestId = sIdx;
  let bestH = h(start.tx, start.ty);
  let iters = 0;

  while (open.size > 0 && iters++ < maxIterations) {
    const cur = open.pop();
    if (closed[cur.id]) continue;
    closed[cur.id] = 1;

    if (cur.id === gIdx) {
      bestId = cur.id;
      break;
    }

    const curH = h(cur.x, cur.y);
    if (curH < bestH) {
      bestH = curH;
      bestId = cur.id;
    }

    for (let i = 0; i < DIRS.length; i++) {
      const [dx, dy, cost] = DIRS[i];
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= MAP_WIDTH || ny >= MAP_HEIGHT) continue;
      if (isBlocked(nx, ny)) continue;
      // Prevent diagonal corner cutting through obstacles
      if (dx !== 0 && dy !== 0) {
        if (isBlocked(cur.x + dx, cur.y) || isBlocked(cur.x, cur.y + dy)) continue;
      }
      const nId = idx(nx, ny);
      if (closed[nId]) continue;
      const tentative = gScore[cur.id] + cost;
      if (tentative < gScore[nId]) {
        cameFrom[nId] = cur.id;
        gScore[nId] = tentative;
        open.push({ x: nx, y: ny, f: tentative + h(nx, ny), id: nId });
      }
    }
  }

  const path = [];
  let cur = bestId;
  while (cur !== -1 && cur !== sIdx) {
    const tx = cur % MAP_WIDTH;
    const ty = Math.floor(cur / MAP_WIDTH);
    path.push({ tx, ty });
    cur = cameFrom[cur];
  }
  path.reverse();
  return path;
}

module.exports = { findPath, findNearestWalkable };
