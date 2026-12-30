const crypto = require('crypto');
const {
  MAX_PLAYERS_PER_ROOM,
  COUNTDOWN_SECONDS,
  DISCONNECT_GRACE_MS,
  BANNER_COLORS,
} = require('../../shared/game-config');
const VALID_COLORS = Object.keys(BANNER_COLORS);
const { sanitizeName, sanitizeRoomCode } = require('../validation/Validator');

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateCode() {
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  }
  return out;
}

class RoomManager {
  constructor() {
    this.rooms = new Map(); // code -> room
    this.socketToRoom = new Map(); // socketId -> { code, slot }
  }

  createRoom(socketId, playerName, isPublic = false, colorId = 'azure') {
    this.leaveRoom(socketId);

    let code;
    do {
      code = generateCode();
    } while (this.rooms.has(code));

    const safeColor = VALID_COLORS.includes(colorId) ? colorId : 'azure';
    const token = crypto.randomBytes(12).toString('hex');
    const room = {
      code,
      isPublic: Boolean(isPublic),
      status: 'waiting', // waiting | countdown | playing | finished
      createdAt: Date.now(),
      countdownTimer: null,
      countdownLeft: 0,
      sim: null,
      players: {
        1: {
          slot: 1,
          socketId,
          name: sanitizeName(playerName, 'Player 1'),
          color: safeColor,
          ready: false,
          connected: true,
          token,
          disconnectTimer: null,
          rematch: false,
        },
        2: null,
      },
    };

    this.rooms.set(code, room);
    this.socketToRoom.set(socketId, { code, slot: 1 });
    return { room, slot: 1, token };
  }

  joinRoom(socketId, rawCode, playerName, colorId = null) {
    const code = sanitizeRoomCode(rawCode);
    if (!code) return { error: 'Invalid room code format. Use 6 letters/numbers.' };

    const room = this.rooms.get(code);
    if (!room) return { error: `Room ${code} was not found.` };

    // Prevent duplicate join by same socket
    const existingSlot = this.getSlotBySocket(room, socketId);
    if (existingSlot) {
      return { error: 'You are already in this room.' };
    }

    if (room.status === 'playing' || room.status === 'countdown') {
      return { error: 'This match is already in progress.' };
    }
    if (room.status === 'finished') {
      return { error: 'This match has ended.' };
    }

    let openSlot = null;
    if (!room.players[1]) openSlot = 1;
    else if (!room.players[2]) openSlot = 2;

    if (!openSlot) {
      return { error: 'This room is already full (2/2 players).' };
    }

    this.leaveRoom(socketId);

    const otherSlot = openSlot === 1 ? 2 : 1;
    const otherColor = room.players[otherSlot]?.color;
    let safeColor = VALID_COLORS.includes(colorId) ? colorId : (openSlot === 1 ? 'azure' : 'crimson');
    if (safeColor === otherColor) {
      safeColor = VALID_COLORS.find((c) => c !== otherColor) || 'crimson';
    }
    const token = crypto.randomBytes(12).toString('hex');
    room.players[openSlot] = {
      slot: openSlot,
      socketId,
      name: sanitizeName(playerName, `Player ${openSlot}`),
      color: safeColor,
      ready: false,
      connected: true,
      token,
      disconnectTimer: null,
      rematch: false,
    };

    this.socketToRoom.set(socketId, { code, slot: openSlot });
    return { room, slot: openSlot, token };
  }

  reconnectPlayer(socketId, rawCode, token) {
    const code = sanitizeRoomCode(rawCode);
    if (!code || typeof token !== 'string' || token.length < 16) {
      return { error: 'Invalid reconnect session.' };
    }
    const room = this.rooms.get(code);
    if (!room) return { error: 'Room no longer exists.' };

    const slot = [1, 2].find((s) => room.players[s] && room.players[s].token === token);
    if (!slot) return { error: 'Session token expired or invalid.' };

    const p = room.players[slot];
    if (p.disconnectTimer) {
      clearTimeout(p.disconnectTimer);
      p.disconnectTimer = null;
    }
    if (p.socketId && p.socketId !== socketId) {
      this.socketToRoom.delete(p.socketId);
    }
    p.socketId = socketId;
    p.connected = true;
    this.socketToRoom.set(socketId, { code, slot });
    return { room, slot };
  }

  getRoomBySocket(socketId) {
    const info = this.socketToRoom.get(socketId);
    if (!info) return null;
    const room = this.rooms.get(info.code);
    if (!room) {
      this.socketToRoom.delete(socketId);
      return null;
    }
    return { room, slot: info.slot };
  }

  getSlotBySocket(room, socketId) {
    for (const s of [1, 2]) {
      if (room.players[s] && room.players[s].socketId === socketId) return s;
    }
    return null;
  }

  setColor(socketId, colorId) {
    const ctx = this.getRoomBySocket(socketId);
    if (!ctx) return { error: 'Not in a room.' };
    const { room, slot } = ctx;
    if (room.status !== 'waiting' && room.status !== 'countdown') {
      return { error: 'Cannot change color during a match.' };
    }
    if (!VALID_COLORS.includes(colorId)) {
      return { error: 'Invalid banner color.' };
    }
    const otherSlot = slot === 1 ? 2 : 1;
    if (room.players[otherSlot] && room.players[otherSlot].color === colorId) {
      return { error: 'That banner color is already taken.' };
    }
    room.players[slot].color = colorId;
    return { room, slot, color: colorId };
  }

  setReady(socketId, ready) {
    const ctx = this.getRoomBySocket(socketId);
    if (!ctx) return { error: 'Not in a room.' };
    const { room, slot } = ctx;
    if (room.status !== 'waiting' && room.status !== 'countdown') {
      return { error: 'Cannot change ready status during a match.' };
    }
    room.players[slot].ready = Boolean(ready);
    const bothReady =
      room.players[1] &&
      room.players[2] &&
      room.players[1].connected &&
      room.players[2].connected &&
      room.players[1].ready &&
      room.players[2].ready;
    return { room, slot, bothReady };
  }

  requestRematch(socketId) {
    const ctx = this.getRoomBySocket(socketId);
    if (!ctx) return { error: 'Not in a room.' };
    const { room, slot } = ctx;
    if (room.status !== 'finished') {
      return { error: 'Rematch is only available after the match ends.' };
    }
    room.players[slot].rematch = true;
    const bothRematch =
      room.players[1] &&
      room.players[2] &&
      room.players[1].connected &&
      room.players[2].connected &&
      room.players[1].rematch &&
      room.players[2].rematch;
    return { room, slot, bothRematch };
  }

  clearCountdown(room) {
    if (room.countdownTimer) {
      clearInterval(room.countdownTimer);
      room.countdownTimer = null;
    }
    room.countdownLeft = 0;
  }

  resetToLobby(room) {
    this.clearCountdown(room);
    room.status = 'waiting';
    room.sim = null;
    for (const s of [1, 2]) {
      if (room.players[s]) {
        room.players[s].ready = false;
        room.players[s].rematch = false;
      }
    }
  }

  leaveRoom(socketId) {
    const ctx = this.getRoomBySocket(socketId);
    if (!ctx) return null;
    const { room, slot } = ctx;
    const p = room.players[slot];
    if (p && p.disconnectTimer) {
      clearTimeout(p.disconnectTimer);
      p.disconnectTimer = null;
    }
    this.socketToRoom.delete(socketId);
    room.players[slot] = null;
    this.clearCountdown(room);

    const remainingSlot = slot === 1 ? 2 : 1;
    const remaining = room.players[remainingSlot];
    if (!remaining) {
      this.rooms.delete(room.code);
      return { code: room.code, deleted: true, room: null, leftSlot: slot };
    }

    // If game was running, remaining player wins by forfeit
    const forfeitWinner = room.status === 'playing' ? remainingSlot : null;
    if (room.status === 'countdown') {
      room.status = 'waiting';
      remaining.ready = false;
    } else if (room.status === 'playing') {
      room.status = 'finished';
    }

    return {
      code: room.code,
      deleted: false,
      room,
      leftSlot: slot,
      forfeitWinner,
    };
  }

  handleDisconnect(socketId, onForfeit) {
    const ctx = this.getRoomBySocket(socketId);
    if (!ctx) return null;
    const { room, slot } = ctx;
    const p = room.players[slot];
    if (!p) return null;

    p.connected = false;
    if (room.status === 'countdown') {
      this.clearCountdown(room);
      room.status = 'waiting';
      p.ready = false;
    }

    // In lobby or finished state, remove immediately after a short grace period
    const graceMs = room.status === 'playing' ? DISCONNECT_GRACE_MS : 8000;
    if (p.disconnectTimer) clearTimeout(p.disconnectTimer);
    p.disconnectTimer = setTimeout(() => {
      if (!this.rooms.has(room.code)) return;
      const cur = room.players[slot];
      if (!cur || cur.connected) return;
      const result = this.leaveRoom(cur.socketId);
      if (onForfeit) onForfeit(result);
    }, graceMs);

    return { room, slot, graceMs };
  }

  listPublicRooms() {
    const list = [];
    for (const room of this.rooms.values()) {
      if (!room.isPublic || room.status !== 'waiting') continue;
      const count = (room.players[1] ? 1 : 0) + (room.players[2] ? 1 : 0);
      if (count >= MAX_PLAYERS_PER_ROOM) continue;
      list.push({
        code: room.code,
        hostName: room.players[1]?.name || room.players[2]?.name || 'Host',
        players: count,
        maxPlayers: MAX_PLAYERS_PER_ROOM,
      });
    }
    return list;
  }

  serializeRoom(room) {
    return {
      code: room.code,
      isPublic: room.isPublic,
      status: room.status,
      countdownLeft: room.countdownLeft,
      players: {
        1: room.players[1]
          ? {
              slot: 1,
              name: room.players[1].name,
              color: room.players[1].color,
              ready: room.players[1].ready,
              connected: room.players[1].connected,
              rematch: room.players[1].rematch,
            }
          : null,
        2: room.players[2]
          ? {
              slot: 2,
              name: room.players[2].name,
              color: room.players[2].color,
              ready: room.players[2].ready,
              connected: room.players[2].connected,
              rematch: room.players[2].rematch,
            }
          : null,
      },
    };
  }
}

module.exports = { RoomManager, COUNTDOWN_SECONDS };
