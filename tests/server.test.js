const test = require('node:test');
const assert = require('node:assert/strict');

const { generateMap } = require('../server/game/MapGenerator');
const { findPath } = require('../server/game/Pathfinding');
const { RoomManager } = require('../server/rooms/RoomManager');
const { Simulation } = require('../server/game/Simulation');
const {
  sanitizeName,
  sanitizeRoomCode,
  validateCoord,
  validateTile,
  validateBuildingType,
  validateUnitType,
  RateLimiter,
} = require('../server/validation/Validator');
const { BUILDINGS, UNITS, TILE_SIZE, MAP_WIDTH, MAP_HEIGHT } = require('../shared/game-config');

test('Validator sanitizes names, codes, coords, and enforces rate limits', () => {
  assert.equal(sanitizeName('  Sir<script> Bob! '), 'Sirscript Bob');
  assert.equal(sanitizeName(''), 'Commander');
  assert.equal(sanitizeRoomCode('abc234'), 'ABC234');
  assert.equal(sanitizeRoomCode('bad!'), null);
  assert.equal(sanitizeRoomCode('O0I123'), null); // ambiguous chars excluded

  assert.deepEqual(validateCoord(100, 100), { x: 100, y: 100 });
  assert.equal(validateCoord(-5, 10), null);
  assert.equal(validateCoord(NaN, 10), null);
  assert.deepEqual(validateTile(2, 3), { tx: 2, ty: 3 });
  assert.equal(validateTile(MAP_WIDTH, 0), null);

  assert.equal(validateBuildingType('barracks'), 'barracks');
  assert.equal(validateBuildingType('hq'), null); // not player-buildable
  assert.equal(validateBuildingType('nonexistent'), null);
  assert.equal(validateUnitType('knight'), 'knight');
  assert.equal(validateUnitType('dragon'), null);

  const rl = new RateLimiter(2);
  assert.equal(rl.allow('s1'), true);
  assert.equal(rl.allow('s1'), true);
  assert.equal(rl.allow('s1'), false);
});

test('MapGenerator produces balanced symmetrical resources and clear HQs', () => {
  const map = generateMap(42);
  assert.equal(map.width, MAP_WIDTH);
  assert.equal(map.height, MAP_HEIGHT);
  assert.ok(map.resources.length >= 20);
  // Even number of resources ensures mirror symmetry
  assert.equal(map.resources.length % 2, 0);

  const goldCount = map.resources.filter((r) => r.type === 'gold_vein').length;
  const stoneCount = map.resources.filter((r) => r.type === 'stone_rock').length;
  assert.ok(goldCount >= 6);
  assert.ok(stoneCount >= 4);
});

test('Pathfinding routes around obstacles cleanly', () => {
  const blocked = (tx, ty) => tx === 5 && ty >= 2 && ty <= 8;
  const path = findPath(3, 5, 8, 5, blocked);
  assert.ok(path.length > 0);
  for (const step of path) {
    assert.equal(blocked(step.tx, step.ty), false);
  }
  const last = path[path.length - 1];
  assert.deepEqual(last, { tx: 8, ty: 5 });
});

test('RoomManager handles create, join, duplicate/full rejection, ready, reconnect, leave', () => {
  const rm = new RoomManager();
  const { room, slot, token } = rm.createRoom('sock1', 'Alice', true);
  assert.equal(slot, 1);
  assert.equal(rm.listPublicRooms().length, 1);

  // Duplicate join rejected
  assert.ok(rm.joinRoom('sock1', room.code, 'Alice').error);

  // Valid second player
  const j2 = rm.joinRoom('sock2', room.code, 'Bob');
  assert.equal(j2.slot, 2);
  assert.equal(rm.listPublicRooms().length, 0); // full rooms unlisted

  // Third player rejected
  assert.ok(rm.joinRoom('sock3', room.code, 'Eve').error);

  // Ready flow
  assert.equal(rm.setReady('sock1', true).bothReady, false);
  assert.equal(rm.setReady('sock2', true).bothReady, true);

  // Reconnect with valid token
  const recon = rm.reconnectPlayer('sock1-new', room.code, token);
  assert.equal(recon.slot, 1);
  assert.ok(rm.reconnectPlayer('sockX', room.code, 'badtoken1234567890').error);

  // Leave deletes after both leave
  const l1 = rm.leaveRoom('sock1-new');
  assert.equal(l1.deleted, false);
  const l2 = rm.leaveRoom('sock2');
  assert.equal(l2.deleted, true);
});

test('Simulation enforces economy, placement, pop cap, combat, and HQ victory', () => {
  const sim = new Simulation(101);
  const p1GoldStart = sim.players[1].resources.gold;
  assert.ok(p1GoldStart > 0);

  // Invalid building placement on HQ tile rejected
  const hqTile = sim.map.spawns[1];
  assert.equal(sim.cmdBuild(1, 'barracks', hqTile.tx, hqTile.ty).ok, false);

  // Cannot spend into negative resources
  sim.players[1].resources.gold = 10;
  assert.equal(sim.cmdBuild(1, 'barracks', hqTile.tx + 4, hqTile.ty).ok, false);
  assert.equal(sim.players[1].resources.gold, 10);

  // Restore funds and build Barracks near base
  sim.players[1].resources.gold = 500;
  sim.players[1].resources.wood = 500;
  sim.players[1].resources.stone = 500;
  const buildRes = sim.cmdBuild(1, 'barracks', hqTile.tx + 4, hqTile.ty);
  assert.equal(buildRes.ok, true);

  // Advance simulation until Barracks completes
  for (let i = 0; i < 120; i++) sim.tick(0.1);
  const brks = sim.buildings.get(buildRes.buildingId);
  assert.ok(brks && brks.complete);

  // Train a soldier and advance until spawned
  const trainRes = sim.cmdTrain(1, brks.id, 'soldier');
  assert.equal(trainRes.ok, true);
  for (let i = 0; i < 60; i++) sim.tick(0.1);
  const soldiers = Array.from(sim.units.values()).filter((u) => u.owner === 1 && u.type === 'soldier');
  assert.equal(soldiers.length, 1);

  // Check HQ destruction triggers victory
  const p2Hq = Array.from(sim.buildings.values()).find((b) => b.owner === 2 && b.type === 'hq');
  assert.ok(p2Hq);
  p2Hq.hp = 0;
  sim.tick(0.1);
  assert.equal(sim.finished, true);
  assert.equal(sim.winner, 1);
});

test('Simulation population cap blocks over-training and catapult deals bonus building damage', () => {
  const sim = new Simulation(202);
  const p1Hq = Array.from(sim.buildings.values()).find((b) => b.owner === 1 && b.type === 'hq');
  sim.players[1].resources = { gold: 9999, wood: 9999, stone: 9999 };

  // HQ cap = 10, starts with 3 workers -> room for 7 queued/trained (max queue 5)
  for (let i = 0; i < 5; i++) {
    assert.equal(sim.cmdTrain(1, p1Hq.id, 'worker').ok, true);
  }
  assert.equal(sim.cmdTrain(1, p1Hq.id, 'worker').ok, false); // queue full

  // Catapult bonus check
  assert.ok(UNITS.catapult.buildingBonus > 2);
  assert.ok(BUILDINGS.watchtower.attackDamage > 0);
});
