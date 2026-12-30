const { ROOM_CODE_REGEX, PLAYER_NAME_MAX } = require('../../shared/protocol');
const {
  BUILDINGS,
  UNITS,
  WORLD_WIDTH,
  WORLD_HEIGHT,
  MAP_WIDTH,
  MAP_HEIGHT,
  RATE_LIMIT_PER_SEC,
} = require('../../shared/game-config');

class RateLimiter {
  constructor(maxPerSec = RATE_LIMIT_PER_SEC) {
    this.maxPerSec = maxPerSec;
    this.buckets = new Map();
  }

  allow(socketId) {
    const now = Date.now();
    let entry = this.buckets.get(socketId);
    if (!entry || now - entry.windowStart >= 1000) {
      entry = { windowStart: now, count: 0 };
      this.buckets.set(socketId, entry);
    }
    entry.count += 1;
    return entry.count <= this.maxPerSec;
  }

  remove(socketId) {
    this.buckets.delete(socketId);
  }
}

function sanitizeName(raw, fallback = 'Commander') {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw
    .replace(/[^\w \-']/g, '')
    .trim()
    .slice(0, PLAYER_NAME_MAX);
  return cleaned || fallback;
}

function sanitizeRoomCode(raw) {
  if (typeof raw !== 'string') return null;
  const code = raw.toUpperCase().trim().slice(0, 6);
  return ROOM_CODE_REGEX.test(code) ? code : null;
}

function isFiniteNumber(n) {
  return typeof n === 'number' && Number.isFinite(n);
}

function validateCoord(x, y) {
  if (!isFiniteNumber(x) || !isFiniteNumber(y)) return null;
  if (x < 0 || y < 0 || x > WORLD_WIDTH || y > WORLD_HEIGHT) return null;
  return { x, y };
}

function validateTile(tx, ty) {
  if (!Number.isInteger(tx) || !Number.isInteger(ty)) return null;
  if (tx < 0 || ty < 0 || tx >= MAP_WIDTH || ty >= MAP_HEIGHT) return null;
  return { tx, ty };
}

function validateUnitIds(ids) {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 60) return null;
  const out = [];
  const seen = new Set();
  for (const id of ids) {
    if (typeof id !== 'string' || id.length === 0 || id.length > 32) continue;
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out.length > 0 ? out : null;
}

function validateBuildingType(type) {
  if (typeof type !== 'string') return null;
  const cfg = BUILDINGS[type];
  if (!cfg || !cfg.buildable) return null;
  return type;
}

function validateUnitType(type) {
  if (typeof type !== 'string') return null;
  return UNITS[type] ? type : null;
}

function validateEntityId(id) {
  if (typeof id !== 'string' || id.length === 0 || id.length > 32) return null;
  return id;
}

module.exports = {
  RateLimiter,
  sanitizeName,
  sanitizeRoomCode,
  isFiniteNumber,
  validateCoord,
  validateTile,
  validateUnitIds,
  validateBuildingType,
  validateUnitType,
  validateEntityId,
};
