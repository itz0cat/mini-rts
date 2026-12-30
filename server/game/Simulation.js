const {
  TILE_SIZE,
  MAP_WIDTH,
  MAP_HEIGHT,
  WORLD_WIDTH,
  WORLD_HEIGHT,
  START_RESOURCES,
  MAX_POPULATION,
  STARTING_WORKERS,
  RESOURCE_NODES,
  BUILDINGS,
  UNITS,
  TRAIN_QUEUE_MAX,
} = require('../../shared/game-config');
const { generateMap } = require('./MapGenerator');
const { findPath, findNearestWalkable } = require('./Pathfinding');

function dist(ax, ay, bx, by) {
  return Math.hypot(bx - ax, by - ay);
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function buildingCenter(b) {
  const half = (b.size * TILE_SIZE) / 2;
  return { x: b.tx * TILE_SIZE + half, y: b.ty * TILE_SIZE + half };
}

function distToBuildingEdge(px, py, b) {
  const minX = b.tx * TILE_SIZE;
  const minY = b.ty * TILE_SIZE;
  const maxX = minX + b.size * TILE_SIZE;
  const maxY = minY + b.size * TILE_SIZE;
  const cx = clamp(px, minX, maxX);
  const cy = clamp(py, minY, maxY);
  return dist(px, py, cx, cy);
}

class Simulation {
  constructor(seed = Math.floor(Math.random() * 1000000)) {
    this.map = generateMap(seed);
    this.elapsed = 0;
    this.finished = false;
    this.winner = null;
    this.finishReason = null;
    this.nextId = 1;
    this.events = []; // transient events flushed each broadcast

    this.resources = new Map();
    for (const r of this.map.resources) {
      this.resources.set(r.id, { ...r });
    }

    this.buildings = new Map();
    this.units = new Map();
    this.players = {
      1: this._initPlayer(1),
      2: this._initPlayer(2),
    };

    // Place starting HQs & workers symmetrically
    for (const slot of [1, 2]) {
      const spawn = this.map.spawns[slot];
      const hq = this._createBuilding(slot, 'hq', spawn.tx, spawn.ty, true);
      const center = buildingCenter(hq);
      const dir = slot === 1 ? 1 : -1;
      for (let i = 0; i < STARTING_WORKERS; i++) {
        const wx = center.x + (i - 1) * 26;
        const wy = center.y + dir * (hq.size * TILE_SIZE * 0.5 + 22);
        this._createUnit(slot, 'worker', wx, wy);
      }
    }

    this._rebuildBlockedGrid();
  }

  _initPlayer(slot) {
    return {
      slot,
      resources: { ...START_RESOURCES },
      stats: {
        gathered: { gold: 0, wood: 0, stone: 0 },
        unitsTrained: 0,
        buildingsBuilt: 1, // starting HQ
        kills: 0,
        losses: 0,
      },
    };
  }

  _genId(prefix) {
    return `${prefix}${this.nextId++}`;
  }

  _rebuildBlockedGrid() {
    const grid = new Uint8Array(MAP_WIDTH * MAP_HEIGHT);
    for (const r of this.resources.values()) {
      if (r.amount > 0 && r.ty >= 0 && r.ty < MAP_HEIGHT && r.tx >= 0 && r.tx < MAP_WIDTH) {
        grid[r.ty * MAP_WIDTH + r.tx] = 1;
      }
    }
    for (const b of this.buildings.values()) {
      if (b.hp <= 0) continue;
      for (let dy = 0; dy < b.size; dy++) {
        for (let dx = 0; dx < b.size; dx++) {
          const tx = b.tx + dx;
          const ty = b.ty + dy;
          if (tx >= 0 && ty >= 0 && tx < MAP_WIDTH && ty < MAP_HEIGHT) {
            grid[ty * MAP_WIDTH + tx] = 1;
          }
        }
      }
    }
    this.blockedGrid = grid;
  }

  isTileBlocked(tx, ty) {
    if (tx < 0 || ty < 0 || tx >= MAP_WIDTH || ty >= MAP_HEIGHT) return true;
    return this.blockedGrid[ty * MAP_WIDTH + tx] === 1;
  }

  _createBuilding(owner, type, tx, ty, complete = false) {
    const cfg = BUILDINGS[type];
    const id = this._genId('b');
    const b = {
      id,
      owner,
      type,
      tx,
      ty,
      size: cfg.size,
      hp: complete ? cfg.hp : Math.max(1, Math.floor(cfg.hp * 0.2)),
      maxHp: cfg.hp,
      complete,
      buildProgress: complete ? 1 : 0,
      buildTime: cfg.buildTime || 1,
      queue: [],
      trainTimer: 0,
      attackTimer: 0,
      rallyX: null,
      rallyY: null,
    };
    this.buildings.set(id, b);
    return b;
  }

  _createUnit(owner, type, x, y) {
    const cfg = UNITS[type];
    const id = this._genId('u');
    const u = {
      id,
      owner,
      type,
      x: clamp(x, cfg.radius, WORLD_WIDTH - cfg.radius),
      y: clamp(y, cfg.radius, WORLD_HEIGHT - cfg.radius),
      hp: cfg.hp,
      maxHp: cfg.hp,
      state: 'idle', // idle | move | attack | gather_move | gather | return | build_move | build
      facing: owner === 1 ? 1 : -1,
      path: [],
      targetId: null,
      targetType: null, // 'unit' | 'building' | 'resource'
      moveX: null,
      moveY: null,
      attackTimer: 0,
      gatherTimer: 0,
      carryType: null,
      carryAmount: 0,
      attackMove: false,
      animPhase: 0,
    };
    this.units.set(id, u);
    return u;
  }

  getPopInfo(slot) {
    let used = 0;
    let cap = 0;
    for (const u of this.units.values()) {
      if (u.owner === slot && u.hp > 0) {
        used += UNITS[u.type].popCost;
      }
    }
    let queued = 0;
    for (const b of this.buildings.values()) {
      if (b.owner !== slot || b.hp <= 0) continue;
      if (b.complete) cap += BUILDINGS[b.type].popProvided || 0;
      for (const qType of b.queue) {
        queued += UNITS[qType].popCost;
      }
    }
    return { used, queued, cap: Math.min(cap, MAX_POPULATION) };
  }

  canAfford(slot, cost) {
    const res = this.players[slot].resources;
    return res.gold >= (cost.gold || 0) && res.wood >= (cost.wood || 0) && res.stone >= (cost.stone || 0);
  }

  spend(slot, cost) {
    if (!this.canAfford(slot, cost)) return false;
    const res = this.players[slot].resources;
    res.gold -= cost.gold || 0;
    res.wood -= cost.wood || 0;
    res.stone -= cost.stone || 0;
    return true;
  }

  refund(slot, cost) {
    const res = this.players[slot].resources;
    res.gold += cost.gold || 0;
    res.wood += cost.wood || 0;
    res.stone += cost.stone || 0;
  }

  canPlaceBuilding(type, tx, ty) {
    const cfg = BUILDINGS[type];
    if (!cfg || !cfg.buildable) return { ok: false, reason: 'Invalid building type.' };
    if (tx < 1 || ty < 1 || tx + cfg.size > MAP_WIDTH - 1 || ty + cfg.size > MAP_HEIGHT - 1) {
      return { ok: false, reason: 'Outside buildable map border.' };
    }
    for (let dy = 0; dy < cfg.size; dy++) {
      for (let dx = 0; dx < cfg.size; dx++) {
        if (this.isTileBlocked(tx + dx, ty + dy)) {
          return { ok: false, reason: 'Tile is blocked.' };
        }
      }
    }
    return { ok: true };
  }

  // --- Player Commands (all validated server-side) ---

  cmdMove(slot, unitIds, x, y, attackMove = false) {
    if (this.finished) return { ok: false, error: 'Match has ended.' };
    const isBlocked = (tx, ty) => this.isTileBlocked(tx, ty);
    const gx = Math.floor(clamp(x, 0, WORLD_WIDTH - 1) / TILE_SIZE);
    const gy = Math.floor(clamp(y, 0, WORLD_HEIGHT - 1) / TILE_SIZE);

    let moved = 0;
    const valid = unitIds
      .map((id) => this.units.get(id))
      .filter((u) => u && u.owner === slot && u.hp > 0);

    const cols = Math.ceil(Math.sqrt(valid.length));
    valid.forEach((u, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const offX = (col - (cols - 1) / 2) * TILE_SIZE * 0.9;
      const offY = (row - (cols - 1) / 2) * TILE_SIZE * 0.9;
      const targetX = clamp(x + offX, 16, WORLD_WIDTH - 16);
      const targetY = clamp(y + offY, 16, WORLD_HEIGHT - 16);
      const tx = Math.floor(targetX / TILE_SIZE);
      const ty = Math.floor(targetY / TILE_SIZE);
      const sx = Math.floor(u.x / TILE_SIZE);
      const sy = Math.floor(u.y / TILE_SIZE);

      u.state = 'move';
      u.targetId = null;
      u.targetType = null;
      u.moveX = targetX;
      u.moveY = targetY;
      u.attackMove = Boolean(attackMove);
      u.path = findPath(sx, sy, tx, ty, isBlocked);
      if (u.path.length === 0 && (tx !== gx || ty !== gy)) {
        u.path = findPath(sx, sy, gx, gy, isBlocked);
      }
      moved++;
    });

    return moved > 0 ? { ok: true, count: moved } : { ok: false, error: 'No valid units selected.' };
  }

  cmdAttack(slot, unitIds, targetId) {
    if (this.finished) return { ok: false, error: 'Match has ended.' };
    let target = this.units.get(targetId);
    let targetType = 'unit';
    if (!target) {
      target = this.buildings.get(targetId);
      targetType = 'building';
    }
    if (!target || target.hp <= 0 || target.owner === slot) {
      return { ok: false, error: 'Invalid enemy target.' };
    }

    let assigned = 0;
    for (const id of unitIds) {
      const u = this.units.get(id);
      if (!u || u.owner !== slot || u.hp <= 0) continue;
      u.state = 'attack';
      u.targetId = target.id;
      u.targetType = targetType;
      u.attackMove = false;
      u.path = [];
      assigned++;
    }
    return assigned > 0 ? { ok: true, count: assigned } : { ok: false, error: 'No valid units selected.' };
  }

  cmdGather(slot, unitIds, resourceId) {
    if (this.finished) return { ok: false, error: 'Match has ended.' };
    const node = this.resources.get(resourceId);
    if (!node || node.amount <= 0) return { ok: false, error: 'Resource deposit depleted.' };

    let assigned = 0;
    for (const id of unitIds) {
      const u = this.units.get(id);
      if (!u || u.owner !== slot || u.hp <= 0 || !UNITS[u.type].canGather) continue;
      u.state = 'gather_move';
      u.targetId = node.id;
      u.targetType = 'resource';
      u.path = this._pathToAdjacent(u.x, u.y, node.tx, node.ty, 1);
      assigned++;
    }
    return assigned > 0 ? { ok: true, count: assigned } : { ok: false, error: 'Select a Worker to gather.' };
  }

  cmdBuild(slot, type, tx, ty, workerIds = []) {
    if (this.finished) return { ok: false, error: 'Match has ended.' };
    const cfg = BUILDINGS[type];
    if (!cfg || !cfg.buildable) return { ok: false, error: 'Invalid building type.' };

    const check = this.canPlaceBuilding(type, tx, ty);
    if (!check.ok) return { ok: false, error: check.reason };

    if (!this.canAfford(slot, cfg.cost)) {
      return { ok: false, error: 'Not enough resources.' };
    }

    // Pick assigned workers, or auto-select nearest idle/gathering worker
    let builders = [];
    if (Array.isArray(workerIds)) {
      builders = workerIds
        .map((id) => this.units.get(id))
        .filter((u) => u && u.owner === slot && u.hp > 0 && UNITS[u.type].canBuild);
    }
    if (builders.length === 0) {
      const bx = (tx + cfg.size / 2) * TILE_SIZE;
      const by = (ty + cfg.size / 2) * TILE_SIZE;
      let best = null;
      let bestDist = Infinity;
      for (const u of this.units.values()) {
        if (u.owner !== slot || u.hp <= 0 || !UNITS[u.type].canBuild) continue;
        const d = dist(u.x, u.y, bx, by) + (u.state === 'idle' ? 0 : 180);
        if (d < bestDist) {
          bestDist = d;
          best = u;
        }
      }
      if (best) builders.push(best);
    }
    if (builders.length === 0) {
      return { ok: false, error: 'You need a Worker to construct buildings.' };
    }

    this.spend(slot, cfg.cost);
    const b = this._createBuilding(slot, type, tx, ty, false);
    this._rebuildBlockedGrid();

    for (const w of builders) {
      w.state = 'build_move';
      w.targetId = b.id;
      w.targetType = 'building';
      w.path = this._pathToAdjacent(w.x, w.y, b.tx, b.ty, b.size);
    }

    this.events.push({ type: 'build_start', owner: slot, buildingType: type, tx, ty, id: b.id });
    return { ok: true, buildingId: b.id };
  }

  cmdTrain(slot, buildingId, unitType) {
    if (this.finished) return { ok: false, error: 'Match has ended.' };
    const b = this.buildings.get(buildingId);
    if (!b || b.owner !== slot || b.hp <= 0) return { ok: false, error: 'Building not found.' };
    if (!b.complete) return { ok: false, error: 'Building is still under construction.' };

    const bCfg = BUILDINGS[b.type];
    if (!bCfg.trainable.includes(unitType)) {
      return { ok: false, error: `${bCfg.label} cannot train ${unitType}.` };
    }
    if (b.queue.length >= TRAIN_QUEUE_MAX) {
      return { ok: false, error: 'Production queue is full.' };
    }

    const uCfg = UNITS[unitType];
    const pop = this.getPopInfo(slot);
    if (pop.used + pop.queued + uCfg.popCost > pop.cap) {
      return { ok: false, error: 'Population limit reached. Build more military structures.' };
    }
    if (!this.canAfford(slot, uCfg.cost)) {
      return { ok: false, error: 'Not enough resources.' };
    }

    this.spend(slot, uCfg.cost);
    b.queue.push(unitType);
    if (b.queue.length === 1) {
      b.trainTimer = 0;
    }
    return { ok: true, unitType, queueLength: b.queue.length };
  }

  cmdCancelQueue(slot, buildingId, index = -1) {
    const b = this.buildings.get(buildingId);
    if (!b || b.owner !== slot || b.queue.length === 0) return { ok: false, error: 'Nothing queued.' };
    const idx = index >= 0 && index < b.queue.length ? index : b.queue.length - 1;
    const [removed] = b.queue.splice(idx, 1);
    if (removed) {
      this.refund(slot, UNITS[removed].cost);
      if (idx === 0) b.trainTimer = 0;
    }
    return { ok: true };
  }

  cmdStop(slot, unitIds) {
    for (const id of unitIds) {
      const u = this.units.get(id);
      if (!u || u.owner !== slot || u.hp <= 0) continue;
      u.state = 'idle';
      u.path = [];
      u.targetId = null;
      u.targetType = null;
      u.attackMove = false;
    }
    return { ok: true };
  }

  _pathToAdjacent(px, py, tx, ty, size) {
    const sx = Math.floor(px / TILE_SIZE);
    const sy = Math.floor(py / TILE_SIZE);
    let bestTile = null;
    let bestDist = Infinity;
    for (let dy = -1; dy <= size; dy++) {
      for (let dx = -1; dx <= size; dx++) {
        if (dx >= 0 && dx < size && dy >= 0 && dy < size) continue;
        const nx = tx + dx;
        const ny = ty + dy;
        if (this.isTileBlocked(nx, ny)) continue;
        const d = Math.hypot(nx - sx, ny - sy);
        if (d < bestDist) {
          bestDist = d;
          bestTile = { tx: nx, ty: ny };
        }
      }
    }
    if (!bestTile) return [];
    return findPath(sx, sy, bestTile.tx, bestTile.ty, (x, y) => this.isTileBlocked(x, y));
  }

  _findNearestDropOff(slot, x, y, resourceType) {
    let best = null;
    let bestDist = Infinity;
    for (const b of this.buildings.values()) {
      if (b.owner !== slot || b.hp <= 0 || !b.complete) continue;
      const cfg = BUILDINGS[b.type];
      if (!cfg.dropOff.includes(resourceType)) continue;
      const d = distToBuildingEdge(x, y, b);
      if (d < bestDist) {
        bestDist = d;
        best = b;
      }
    }
    return best;
  }

  _findNearestResource(x, y, type) {
    let best = null;
    let bestDist = Infinity;
    for (const r of this.resources.values()) {
      if (r.type !== type || r.amount <= 0) continue;
      const rx = (r.tx + 0.5) * TILE_SIZE;
      const ry = (r.ty + 0.5) * TILE_SIZE;
      const d = dist(x, y, rx, ry);
      if (d < bestDist) {
        bestDist = d;
        best = r;
      }
    }
    return best;
  }

  _findNearestEnemy(slot, x, y, maxRange, includeBuildings = true) {
    let best = null;
    let bestType = null;
    let bestDist = maxRange;

    for (const u of this.units.values()) {
      if (u.owner === slot || u.hp <= 0) continue;
      const d = dist(x, y, u.x, u.y);
      if (d < bestDist) {
        bestDist = d;
        best = u;
        bestType = 'unit';
      }
    }
    if (best || !includeBuildings) return best ? { target: best, type: bestType, dist: bestDist } : null;

    for (const b of this.buildings.values()) {
      if (b.owner === slot || b.hp <= 0) continue;
      const d = distToBuildingEdge(x, y, b);
      if (d < bestDist) {
        bestDist = d;
        best = b;
        bestType = 'building';
      }
    }
    return best ? { target: best, type: bestType, dist: bestDist } : null;
  }

  forceWin(winnerSlot, reason = 'Forfeit') {
    if (this.finished) return;
    this.finished = true;
    this.winner = winnerSlot;
    this.finishReason = reason;
  }

  // --- Main Fixed-Timestep Simulation ---

  tick(dt) {
    if (this.finished) return;
    this.elapsed += dt;

    this._updateBuildings(dt);
    this._updateUnits(dt);
    this._applySeparation(dt);
    this._checkVictory();
  }

  _updateBuildings(dt) {
    let gridDirty = false;

    for (const b of this.buildings.values()) {
      if (b.hp <= 0) continue;
      const cfg = BUILDINGS[b.type];

      // Passive economy income (Gold Mine, Lumber Mill, Stone Quarry)
      if (b.complete && cfg.passiveIncome) {
        const res = this.players[b.owner].resources;
        const stats = this.players[b.owner].stats.gathered;
        for (const [key, rate] of Object.entries(cfg.passiveIncome)) {
          const gain = rate * dt;
          res[key] += gain;
          stats[key] += gain;
        }
      }

      // Unit production queue
      if (b.complete && b.queue.length > 0) {
        const nextType = b.queue[0];
        const uCfg = UNITS[nextType];
        b.trainTimer += dt;
        if (b.trainTimer >= uCfg.trainTime) {
          b.trainTimer = 0;
          b.queue.shift();
          const spawnTile = findNearestWalkable(
            b.tx + Math.floor(b.size / 2),
            b.ty + b.size,
            (x, y) => this.isTileBlocked(x, y),
            4
          );
          const center = buildingCenter(b);
          const sx = spawnTile ? (spawnTile.tx + 0.5) * TILE_SIZE : center.x;
          const sy = spawnTile ? (spawnTile.ty + 0.5) * TILE_SIZE : center.y + b.size * 20;
          const u = this._createUnit(b.owner, nextType, sx, sy);
          this.players[b.owner].stats.unitsTrained += 1;
          this.events.push({ type: 'unit_trained', owner: b.owner, unitType: nextType, x: u.x, y: u.y });
        }
      }

      // Watchtower automatic defense
      if (b.complete && cfg.attackDamage) {
        b.attackTimer = Math.max(0, b.attackTimer - dt);
        if (b.attackTimer <= 0) {
          const center = buildingCenter(b);
          const found = this._findNearestEnemy(b.owner, center.x, center.y, cfg.attackRange, false);
          if (found) {
            b.attackTimer = cfg.attackCooldown;
            this._dealDamage(b.owner, found.target, 'unit', cfg.attackDamage, center.x, center.y, 'arrow');
          }
        }
      }
    }

    // Remove destroyed buildings
    for (const [id, b] of this.buildings.entries()) {
      if (b.hp <= 0) {
        const center = buildingCenter(b);
        this.events.push({ type: 'building_destroyed', owner: b.owner, buildingType: b.type, x: center.x, y: center.y });
        // Refund any queued units on destruction
        for (const qType of b.queue) {
          this.refund(b.owner, UNITS[qType].cost);
        }
        this.buildings.delete(id);
        gridDirty = true;
      }
    }

    if (gridDirty) this._rebuildBlockedGrid();
  }

  _updateUnits(dt) {
    for (const u of this.units.values()) {
      if (u.hp <= 0) continue;
      const cfg = UNITS[u.type];
      u.attackTimer = Math.max(0, u.attackTimer - dt);
      if (u.state === 'move' || u.state === 'gather_move' || u.state === 'return' || u.state === 'build_move') {
        u.animPhase += dt * 8;
      }

      if (u.state === 'idle') {
        // Auto-defend against nearby enemies
        const scanRange = Math.max(cfg.range + 48, 5.2 * TILE_SIZE);
        const found = this._findNearestEnemy(u.owner, u.x, u.y, cfg.canGather ? cfg.range + 28 : scanRange, !cfg.canGather);
        if (found) {
          u.state = 'attack';
          u.targetId = found.target.id;
          u.targetType = found.type;
        }
        continue;
      }

      if (u.state === 'move') {
        if (u.attackMove) {
          const found = this._findNearestEnemy(u.owner, u.x, u.y, Math.max(cfg.range + 40, 4.5 * TILE_SIZE), true);
          if (found) {
            u.state = 'attack';
            u.targetId = found.target.id;
            u.targetType = found.type;
            continue;
          }
        }
        const arrived = this._followPath(u, cfg.speed, dt);
        if (arrived) {
          u.state = 'idle';
          u.attackMove = false;
        }
        continue;
      }

      if (u.state === 'attack') {
        const target = u.targetType === 'unit' ? this.units.get(u.targetId) : this.buildings.get(u.targetId);
        if (!target || target.hp <= 0 || target.owner === u.owner) {
          u.targetId = null;
          u.targetType = null;
          u.state = 'idle';
          continue;
        }

        const tx = u.targetType === 'unit' ? target.x : buildingCenter(target).x;
        const ty = u.targetType === 'unit' ? target.y : buildingCenter(target).y;
        const d = u.targetType === 'unit' ? dist(u.x, u.y, target.x, target.y) - UNITS[target.type].radius : distToBuildingEdge(u.x, u.y, target);
        u.facing = tx >= u.x ? 1 : -1;

        if (d <= cfg.range) {
          u.path = [];
          if (u.attackTimer <= 0) {
            u.attackTimer = cfg.cooldown;
            const dmg = u.targetType === 'building' ? Math.round(cfg.damage * (cfg.buildingBonus || 1)) : cfg.damage;
            this._dealDamage(u.owner, target, u.targetType, dmg, u.x, u.y, cfg.projectile || null, cfg.splashRadius || 0);
          }
        } else {
          // Move closer to target
          if (u.path.length === 0 || Math.random() < 0.08) {
            const sx = Math.floor(u.x / TILE_SIZE);
            const sy = Math.floor(u.y / TILE_SIZE);
            if (u.targetType === 'unit') {
              u.path = findPath(sx, sy, Math.floor(tx / TILE_SIZE), Math.floor(ty / TILE_SIZE), (x, y) => this.isTileBlocked(x, y));
            } else {
              u.path = this._pathToAdjacent(u.x, u.y, target.tx, target.ty, target.size);
            }
          }
          this._followPath(u, cfg.speed, dt);
        }
        continue;
      }

      if (u.state === 'build_move') {
        const b = this.buildings.get(u.targetId);
        if (!b || b.hp <= 0 || b.complete) {
          u.state = 'idle';
          u.targetId = null;
          continue;
        }
        if (distToBuildingEdge(u.x, u.y, b) <= 30) {
          u.state = 'build';
          u.path = [];
        } else {
          this._followPath(u, cfg.speed, dt);
          if (u.path.length === 0 && distToBuildingEdge(u.x, u.y, b) > 30) {
            this._moveToward(u, buildingCenter(b).x, buildingCenter(b).y, cfg.speed, dt);
          }
        }
        continue;
      }

      if (u.state === 'build') {
        const b = this.buildings.get(u.targetId);
        if (!b || b.hp <= 0 || b.complete) {
          u.state = 'idle';
          u.targetId = null;
          continue;
        }
        const progressGain = dt / b.buildTime;
        b.buildProgress = Math.min(1, b.buildProgress + progressGain);
        b.hp = Math.min(b.maxHp, b.hp + b.maxHp * 0.8 * progressGain);
        u.animPhase += dt * 10;
        if (b.buildProgress >= 1) {
          b.complete = true;
          b.hp = b.maxHp;
          this.players[b.owner].stats.buildingsBuilt += 1;
          const c = buildingCenter(b);
          this.events.push({ type: 'build_complete', owner: b.owner, buildingType: b.type, x: c.x, y: c.y, id: b.id });
          u.state = 'idle';
          u.targetId = null;
        }
        continue;
      }

      if (u.state === 'gather_move') {
        const node = this.resources.get(u.targetId);
        if (!node || node.amount <= 0) {
          u.state = 'idle';
          u.targetId = null;
          continue;
        }
        const nx = (node.tx + 0.5) * TILE_SIZE;
        const ny = (node.ty + 0.5) * TILE_SIZE;
        if (dist(u.x, u.y, nx, ny) <= 36) {
          u.state = 'gather';
          u.gatherTimer = 0;
          u.path = [];
        } else {
          this._followPath(u, cfg.speed, dt);
          if (u.path.length === 0 && dist(u.x, u.y, nx, ny) > 36) {
            this._moveToward(u, nx, ny, cfg.speed, dt);
          }
        }
        continue;
      }

      if (u.state === 'gather') {
        const node = this.resources.get(u.targetId);
        if (!node || node.amount <= 0) {
          // Auto-switch to nearest remaining node of the same type instead of standing idle
          const sameType = u.carryType === 'gold' ? 'gold_vein' : u.carryType === 'wood' ? 'tree' : u.carryType === 'stone' ? 'stone_rock' : null;
          const next = sameType ? this._findNearestResource(u.x, u.y, sameType) : null;
          if (next) {
            u.targetId = next.id;
            u.targetType = 'resource';
            u.state = 'gather_move';
            u.path = this._pathToAdjacent(u.x, u.y, next.tx, next.ty, 1);
          } else {
            u.state = 'idle';
            u.targetId = null;
          }
          continue;
        }
        const rCfg = RESOURCE_NODES[node.type];
        u.gatherTimer += dt;
        u.animPhase += dt * 10;
        if (u.gatherTimer >= rCfg.gatherTime) {
          u.gatherTimer = 0;
          const taken = Math.min(rCfg.gatherPerTrip, node.amount);
          node.amount -= taken;
          u.carryType = rCfg.resource;
          u.carryAmount = taken;
          if (node.amount <= 0) {
            this.events.push({ type: 'resource_depleted', id: node.id, tx: node.tx, ty: node.ty });
            this._rebuildBlockedGrid();
          }
          const drop = this._findNearestDropOff(u.owner, u.x, u.y, rCfg.resource);
          if (drop) {
            u.state = 'return';
            u.path = this._pathToAdjacent(u.x, u.y, drop.tx, drop.ty, drop.size);
          } else {
            // Instant deposit fallback if no drop-off exists
            this.players[u.owner].resources[u.carryType] += u.carryAmount;
            this.players[u.owner].stats.gathered[u.carryType] += u.carryAmount;
            u.carryType = null;
            u.carryAmount = 0;
            u.state = 'idle';
          }
        }
        continue;
      }

      if (u.state === 'return') {
        const drop = this._findNearestDropOff(u.owner, u.x, u.y, u.carryType);
        if (!drop) {
          u.state = 'idle';
          continue;
        }
        if (distToBuildingEdge(u.x, u.y, drop) <= 32) {
          if (u.carryType && u.carryAmount > 0) {
            this.players[u.owner].resources[u.carryType] += u.carryAmount;
            this.players[u.owner].stats.gathered[u.carryType] += u.carryAmount;
            this.events.push({
              type: 'resource_deposit',
              owner: u.owner,
              resource: u.carryType,
              amount: u.carryAmount,
              x: u.x,
              y: u.y,
            });
          }
          const nodeType = u.carryType === 'gold' ? 'gold_vein' : u.carryType === 'wood' ? 'tree' : 'stone_rock';
          u.carryType = null;
          u.carryAmount = 0;

          let nextNode = this.resources.get(u.targetId);
          if (!nextNode || nextNode.amount <= 0) {
            nextNode = this._findNearestResource(u.x, u.y, nodeType);
          }
          if (nextNode) {
            u.targetId = nextNode.id;
            u.targetType = 'resource';
            u.state = 'gather_move';
            u.path = this._pathToAdjacent(u.x, u.y, nextNode.tx, nextNode.ty, 1);
          } else {
            u.state = 'idle';
            u.targetId = null;
          }
        } else {
          this._followPath(u, cfg.speed, dt);
          if (u.path.length === 0 && distToBuildingEdge(u.x, u.y, drop) > 32) {
            this._moveToward(u, buildingCenter(drop).x, buildingCenter(drop).y, cfg.speed, dt);
          }
        }
      }
    }

    // Remove dead units
    for (const [id, u] of this.units.entries()) {
      if (u.hp <= 0) {
        this.players[u.owner].stats.losses += 1;
        const killer = u.owner === 1 ? 2 : 1;
        this.players[killer].stats.kills += 1;
        this.events.push({ type: 'unit_died', owner: u.owner, unitType: u.type, x: u.x, y: u.y });
        this.units.delete(id);
      }
    }
  }

  _dealDamage(attackerOwner, target, targetType, dmg, fx, fy, projectile = null, splashRadius = 0) {
    target.hp -= dmg;
    const tx = targetType === 'unit' ? target.x : buildingCenter(target).x;
    const ty = targetType === 'unit' ? target.y : buildingCenter(target).y;

    this.events.push({
      type: projectile ? 'projectile' : 'hit',
      projectile,
      owner: attackerOwner,
      fromX: Math.round(fx),
      fromY: Math.round(fy),
      toX: Math.round(tx),
      toY: Math.round(ty),
      dmg,
    });

    if (splashRadius > 0) {
      for (const u of this.units.values()) {
        if (u.owner === attackerOwner || u.hp <= 0 || u.id === target.id) continue;
        if (dist(u.x, u.y, tx, ty) <= splashRadius) {
          u.hp -= Math.round(dmg * 0.45);
        }
      }
    }
  }

  _followPath(u, speed, dt) {
    if (!u.path || u.path.length === 0) return true;
    const wp = u.path[0];
    const wx = (wp.tx + 0.5) * TILE_SIZE;
    const wy = (wp.ty + 0.5) * TILE_SIZE;
    const dx = wx - u.x;
    const dy = wy - u.y;
    const d = Math.hypot(dx, dy);
    if (d <= 6) {
      u.path.shift();
      return u.path.length === 0;
    }
    this._moveToward(u, wx, wy, speed, dt);
    return false;
  }

  _moveToward(u, tx, ty, speed, dt) {
    const dx = tx - u.x;
    const dy = ty - u.y;
    const d = Math.hypot(dx, dy);
    if (d < 0.01) return;
    const step = Math.min(d, speed * dt);
    const nx = u.x + (dx / d) * step;
    const ny = u.y + (dy / d) * step;
    u.facing = dx >= 0 ? 1 : -1;

    const r = UNITS[u.type].radius;
    const tileX = Math.floor(clamp(nx, r, WORLD_WIDTH - r) / TILE_SIZE);
    const tileY = Math.floor(clamp(ny, r, WORLD_HEIGHT - r) / TILE_SIZE);
    if (!this.isTileBlocked(tileX, tileY)) {
      u.x = clamp(nx, r, WORLD_WIDTH - r);
      u.y = clamp(ny, r, WORLD_HEIGHT - r);
    } else {
      // Slide along unblocked axis to avoid getting stuck
      const curTX = Math.floor(u.x / TILE_SIZE);
      const curTY = Math.floor(u.y / TILE_SIZE);
      if (!this.isTileBlocked(tileX, curTY)) {
        u.x = clamp(nx, r, WORLD_WIDTH - r);
      } else if (!this.isTileBlocked(curTX, tileY)) {
        u.y = clamp(ny, r, WORLD_HEIGHT - r);
      }
    }
  }

  _applySeparation(dt) {
    const list = Array.from(this.units.values());
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      const ra = UNITS[a.type].radius;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        const rb = UNITS[b.type].radius;
        const minDist = ra + rb - 2;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        if (d > 0.001 && d < minDist) {
          const push = (minDist - d) * 0.5 * Math.min(1, dt * 10);
          const nx = dx / d;
          const ny = dy / d;
          const ax = clamp(a.x - nx * push, ra, WORLD_WIDTH - ra);
          const ay = clamp(a.y - ny * push, ra, WORLD_HEIGHT - ra);
          const bx = clamp(b.x + nx * push, rb, WORLD_WIDTH - rb);
          const by = clamp(b.y + ny * push, rb, WORLD_HEIGHT - rb);
          if (!this.isTileBlocked(Math.floor(ax / TILE_SIZE), Math.floor(ay / TILE_SIZE))) {
            a.x = ax;
            a.y = ay;
          }
          if (!this.isTileBlocked(Math.floor(bx / TILE_SIZE), Math.floor(by / TILE_SIZE))) {
            b.x = bx;
            b.y = by;
          }
        }
      }
    }
  }

  _checkVictory() {
    let p1Hq = false;
    let p2Hq = false;
    for (const b of this.buildings.values()) {
      if (b.type === 'hq' && b.hp > 0) {
        if (b.owner === 1) p1Hq = true;
        if (b.owner === 2) p2Hq = true;
      }
    }
    if (!p1Hq && p2Hq) {
      this.forceWin(2, 'Headquarters destroyed');
    } else if (!p2Hq && p1Hq) {
      this.forceWin(1, 'Headquarters destroyed');
    } else if (!p1Hq && !p2Hq) {
      this.forceWin(1, 'Simultaneous destruction');
    }
  }

  getInitialMapPayload() {
    return {
      seed: this.map.seed,
      width: this.map.width,
      height: this.map.height,
      tileSize: TILE_SIZE,
      terrain: this.map.terrain,
      spawns: this.map.spawns,
    };
  }

  getSnapshot() {
    const flushedEvents = this.events;
    this.events = [];

    const resources = [];
    for (const r of this.resources.values()) {
      if (r.amount > 0) {
        resources.push([r.id, r.type, r.tx, r.ty, Math.ceil(r.amount)]);
      }
    }

    const buildings = [];
    for (const b of this.buildings.values()) {
      const cfg = BUILDINGS[b.type];
      const nextTrain = b.queue.length > 0 ? b.queue[0] : null;
      const trainPct = nextTrain ? Math.min(1, b.trainTimer / UNITS[nextTrain].trainTime) : 0;
      buildings.push({
        id: b.id,
        o: b.owner,
        t: b.type,
        tx: b.tx,
        ty: b.ty,
        hp: Math.ceil(b.hp),
        mhp: b.maxHp,
        c: b.complete ? 1 : 0,
        bp: Number(b.buildProgress.toFixed(2)),
        q: b.queue,
        tp: Number(trainPct.toFixed(2)),
      });
    }

    const units = [];
    for (const u of this.units.values()) {
      units.push({
        id: u.id,
        o: u.owner,
        t: u.type,
        x: Math.round(u.x),
        y: Math.round(u.y),
        hp: Math.ceil(u.hp),
        mhp: u.maxHp,
        s: u.state,
        f: u.facing,
        ct: u.carryType,
      });
    }

    const players = {};
    for (const slot of [1, 2]) {
      const pop = this.getPopInfo(slot);
      players[slot] = {
        gold: Math.floor(this.players[slot].resources.gold),
        wood: Math.floor(this.players[slot].resources.wood),
        stone: Math.floor(this.players[slot].resources.stone),
        popUsed: pop.used,
        popQueued: pop.queued,
        popCap: pop.cap,
        stats: {
          kills: this.players[slot].stats.kills,
          losses: this.players[slot].stats.losses,
          unitsTrained: this.players[slot].stats.unitsTrained,
          buildingsBuilt: this.players[slot].stats.buildingsBuilt,
          gathered: {
            gold: Math.floor(this.players[slot].stats.gathered.gold),
            wood: Math.floor(this.players[slot].stats.gathered.wood),
            stone: Math.floor(this.players[slot].stats.gathered.stone),
          },
        },
      };
    }

    return {
      t: Number(this.elapsed.toFixed(1)),
      p: players,
      b: buildings,
      u: units,
      r: resources,
      ev: flushedEvents,
    };
  }
}

module.exports = { Simulation };
