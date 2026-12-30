const http = require('http');
const os = require('os');
const path = require('path');
const express = require('express');
const { Server } = require('socket.io');

const { EVENTS } = require('../shared/protocol');
const { SERVER_TICK_RATE, COUNTDOWN_SECONDS } = require('../shared/game-config');
const { RoomManager } = require('./rooms/RoomManager');
const { Simulation } = require('./game/Simulation');
const {
  RateLimiter,
  validateCoord,
  validateTile,
  validateUnitIds,
  validateBuildingType,
  validateUnitType,
  validateEntityId,
} = require('./validation/Validator');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

function getLanAddresses() {
  const ifaces = os.networkInterfaces();
  const addrs = [];
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        addrs.push(iface.address);
      }
    }
  }
  return addrs;
}

function createGameServer() {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: { origin: false }, // same-origin LAN & localhost
    pingInterval: 10000,
    pingTimeout: 20000,
    maxHttpBufferSize: 1e5,
  });

  // Static files (zero external CDN needed)
  app.use('/shared', express.static(path.join(__dirname, '..', 'shared')));
  app.use('/vendor/phaser', express.static(path.join(__dirname, '..', 'node_modules', 'phaser', 'dist')));
  app.use(express.static(path.join(__dirname, '..', 'client')));

  app.get('/health', (_req, res) => {
    res.json({ ok: true, uptime: Math.round(process.uptime()) });
  });

  const roomManager = new RoomManager();
  const rateLimiter = new RateLimiter();
  const tickIntervalMs = Math.round(1000 / SERVER_TICK_RATE);
  let lastTick = Date.now();

  function emitRoomList() {
    io.emit(EVENTS.ROOM_LIST_PUBLIC, roomManager.listPublicRooms());
  }

  function emitRoomState(room) {
    io.to(room.code).emit(EVENTS.ROOM_STATE, roomManager.serializeRoom(room));
  }

  function startMatch(room) {
    roomManager.clearCountdown(room);
    room.status = 'playing';
    room.sim = new Simulation();

    const mapPayload = room.sim.getInitialMapPayload();
    for (const slot of [1, 2]) {
      const p = room.players[slot];
      if (!p) continue;
      p.ready = false;
      p.rematch = false;
      io.to(p.socketId).emit(EVENTS.GAME_START, {
        roomCode: room.code,
        slot,
        map: mapPayload,
        snapshot: room.sim.getSnapshot(),
        room: roomManager.serializeRoom(room),
      });
    }
    emitRoomList();
  }

  function beginCountdown(room) {
    if (room.countdownTimer || room.status === 'playing') return;
    room.status = 'countdown';
    room.countdownLeft = COUNTDOWN_SECONDS;
    emitRoomState(room);
    io.to(room.code).emit(EVENTS.ROOM_COUNTDOWN, { seconds: room.countdownLeft });

    room.countdownTimer = setInterval(() => {
      if (!roomManager.rooms.has(room.code)) {
        roomManager.clearCountdown(room);
        return;
      }
      room.countdownLeft -= 1;
      if (room.countdownLeft <= 0) {
        startMatch(room);
      } else {
        io.to(room.code).emit(EVENTS.ROOM_COUNTDOWN, { seconds: room.countdownLeft });
      }
    }, 1000);
  }

  function handleForfeitOrLeave(result) {
    if (!result || result.deleted || !result.room) {
      emitRoomList();
      return;
    }
    const { room, forfeitWinner } = result;
    emitRoomState(room);
    if (forfeitWinner && room.sim) {
      room.sim.forceWin(forfeitWinner, 'Opponent disconnected or left');
      io.to(room.code).emit(EVENTS.GAME_OVER, {
        winner: forfeitWinner,
        reason: room.sim.finishReason,
        snapshot: room.sim.getSnapshot(),
      });
    }
    emitRoomList();
  }

  // Authoritative fixed-timestep game loop
  const gameLoop = setInterval(() => {
    const now = Date.now();
    const dt = Math.min(0.25, (now - lastTick) / 1000);
    lastTick = now;

    for (const room of roomManager.rooms.values()) {
      if (room.status !== 'playing' || !room.sim) continue;
      room.sim.tick(dt);
      const snapshot = room.sim.getSnapshot();
      io.to(room.code).emit(EVENTS.GAME_STATE, snapshot);

      if (room.sim.finished) {
        room.status = 'finished';
        io.to(room.code).emit(EVENTS.GAME_OVER, {
          winner: room.sim.winner,
          reason: room.sim.finishReason,
          snapshot,
        });
        emitRoomState(room);
      }
    }
  }, tickIntervalMs);

  function requireActiveGame(socket) {
    if (!rateLimiter.allow(socket.id)) {
      socket.emit(EVENTS.CMD_ERROR, { error: 'Too many commands. Slow down.' });
      return null;
    }
    const ctx = roomManager.getRoomBySocket(socket.id);
    if (!ctx || ctx.room.status !== 'playing' || !ctx.room.sim) {
      return null;
    }
    return ctx;
  }

  io.on('connection', (socket) => {
    socket.emit(EVENTS.ROOM_LIST_PUBLIC, roomManager.listPublicRooms());

    socket.on(EVENTS.PING, (ts, cb) => {
      if (typeof cb === 'function') cb(ts);
      else socket.emit(EVENTS.PONG, ts);
    });

    socket.on(EVENTS.ROOM_LIST_PUBLIC, (cb) => {
      const list = roomManager.listPublicRooms();
      if (typeof cb === 'function') cb(list);
      else socket.emit(EVENTS.ROOM_LIST_PUBLIC, list);
    });

    socket.on(EVENTS.ROOM_CREATE, (payload = {}, cb) => {
      if (!rateLimiter.allow(socket.id)) {
        const err = { error: 'Rate limit exceeded.' };
        return typeof cb === 'function' ? cb(err) : socket.emit(EVENTS.ROOM_ERROR, err);
      }
      const { room, slot, token } = roomManager.createRoom(socket.id, payload?.name, payload?.isPublic, payload?.color);
      socket.join(room.code);
      const res = {
        ok: true,
        code: room.code,
        slot,
        token,
        room: roomManager.serializeRoom(room),
      };
      emitRoomState(room);
      emitRoomList();
      if (typeof cb === 'function') cb(res);
    });

    socket.on(EVENTS.ROOM_JOIN, (payload = {}, cb) => {
      if (!rateLimiter.allow(socket.id)) {
        const err = { error: 'Rate limit exceeded.' };
        return typeof cb === 'function' ? cb(err) : socket.emit(EVENTS.ROOM_ERROR, err);
      }
      const out = roomManager.joinRoom(socket.id, payload?.code, payload?.name, payload?.color);
      if (out.error) {
        if (typeof cb === 'function') cb({ error: out.error });
        else socket.emit(EVENTS.ROOM_ERROR, { error: out.error });
        return;
      }
      socket.join(out.room.code);
      const res = {
        ok: true,
        code: out.room.code,
        slot: out.slot,
        token: out.token,
        room: roomManager.serializeRoom(out.room),
      };
      emitRoomState(out.room);
      emitRoomList();
      if (typeof cb === 'function') cb(res);
    });

    socket.on(EVENTS.ROOM_RECONNECT, (payload = {}, cb) => {
      const out = roomManager.reconnectPlayer(socket.id, payload?.code, payload?.token);
      if (out.error) {
        if (typeof cb === 'function') cb({ error: out.error });
        return;
      }
      socket.join(out.room.code);
      emitRoomState(out.room);
      const res = {
        ok: true,
        code: out.room.code,
        slot: out.slot,
        room: roomManager.serializeRoom(out.room),
      };
      if (out.room.status === 'playing' && out.room.sim) {
        res.map = out.room.sim.getInitialMapPayload();
        res.snapshot = out.room.sim.getSnapshot();
      }
      if (typeof cb === 'function') cb(res);
    });

    socket.on(EVENTS.ROOM_COLOR, (payload = {}, cb) => {
      const out = roomManager.setColor(socket.id, payload?.color);
      if (out.error) {
        if (typeof cb === 'function') cb({ error: out.error });
        return;
      }
      emitRoomState(out.room);
      if (typeof cb === 'function') cb({ ok: true, color: out.color });
    });

    socket.on(EVENTS.ROOM_READY, (payload = {}, cb) => {
      const out = roomManager.setReady(socket.id, payload?.ready);
      if (out.error) {
        if (typeof cb === 'function') cb({ error: out.error });
        return;
      }
      emitRoomState(out.room);
      if (out.bothReady) {
        beginCountdown(out.room);
      } else if (out.room.status === 'countdown') {
        roomManager.clearCountdown(out.room);
        out.room.status = 'waiting';
        emitRoomState(out.room);
      }
      if (typeof cb === 'function') cb({ ok: true });
    });

    socket.on(EVENTS.ROOM_LEAVE, (cb) => {
      const prev = roomManager.getRoomBySocket(socket.id);
      if (prev) socket.leave(prev.room.code);
      const result = roomManager.leaveRoom(socket.id);
      handleForfeitOrLeave(result);
      if (typeof cb === 'function') cb({ ok: true });
    });

    socket.on(EVENTS.ROOM_REMATCH, (cb) => {
      const out = roomManager.requestRematch(socket.id);
      if (out.error) {
        if (typeof cb === 'function') cb({ error: out.error });
        return;
      }
      emitRoomState(out.room);
      if (out.bothRematch) {
        startMatch(out.room);
      }
      if (typeof cb === 'function') cb({ ok: true });
    });

    socket.on(EVENTS.GAME_SURRENDER, () => {
      const ctx = roomManager.getRoomBySocket(socket.id);
      if (!ctx || ctx.room.status !== 'playing' || !ctx.room.sim) return;
      const winner = ctx.slot === 1 ? 2 : 1;
      ctx.room.sim.forceWin(winner, 'Opponent surrendered');
      ctx.room.status = 'finished';
      io.to(ctx.room.code).emit(EVENTS.GAME_OVER, {
        winner,
        reason: ctx.room.sim.finishReason,
        snapshot: ctx.room.sim.getSnapshot(),
      });
      emitRoomState(ctx.room);
    });

    // --- Authoritative RTS Commands ---

    socket.on(EVENTS.CMD_MOVE, (payload = {}) => {
      const ctx = requireActiveGame(socket);
      if (!ctx) return;
      const ids = validateUnitIds(payload?.unitIds);
      const coord = validateCoord(payload?.x, payload?.y);
      if (!ids || !coord) {
        socket.emit(EVENTS.CMD_ERROR, { error: 'Invalid move command.' });
        return;
      }
      const res = ctx.room.sim.cmdMove(ctx.slot, ids, coord.x, coord.y, Boolean(payload?.attackMove));
      if (!res.ok) socket.emit(EVENTS.CMD_ERROR, { error: res.error });
    });

    socket.on(EVENTS.CMD_ATTACK, (payload = {}) => {
      const ctx = requireActiveGame(socket);
      if (!ctx) return;
      const ids = validateUnitIds(payload?.unitIds);
      const targetId = validateEntityId(payload?.targetId);
      if (!ids || !targetId) {
        socket.emit(EVENTS.CMD_ERROR, { error: 'Invalid attack command.' });
        return;
      }
      const res = ctx.room.sim.cmdAttack(ctx.slot, ids, targetId);
      if (!res.ok) socket.emit(EVENTS.CMD_ERROR, { error: res.error });
    });

    socket.on(EVENTS.CMD_GATHER, (payload = {}) => {
      const ctx = requireActiveGame(socket);
      if (!ctx) return;
      const ids = validateUnitIds(payload?.unitIds);
      const resourceId = validateEntityId(payload?.resourceId);
      if (!ids || !resourceId) {
        socket.emit(EVENTS.CMD_ERROR, { error: 'Invalid gather command.' });
        return;
      }
      const res = ctx.room.sim.cmdGather(ctx.slot, ids, resourceId);
      if (!res.ok) socket.emit(EVENTS.CMD_ERROR, { error: res.error });
    });

    socket.on(EVENTS.CMD_BUILD, (payload = {}, cb) => {
      const ctx = requireActiveGame(socket);
      if (!ctx) return;
      const type = validateBuildingType(payload?.type);
      const tile = validateTile(payload?.tx, payload?.ty);
      if (!type || !tile) {
        const err = { error: 'Invalid build placement.' };
        socket.emit(EVENTS.CMD_ERROR, err);
        if (typeof cb === 'function') cb(err);
        return;
      }
      const workerIds = Array.isArray(payload?.workerIds) ? validateUnitIds(payload.workerIds) || [] : [];
      const res = ctx.room.sim.cmdBuild(ctx.slot, type, tile.tx, tile.ty, workerIds);
      if (!res.ok) socket.emit(EVENTS.CMD_ERROR, { error: res.error });
      if (typeof cb === 'function') cb(res);
    });

    socket.on(EVENTS.CMD_TRAIN, (payload = {}, cb) => {
      const ctx = requireActiveGame(socket);
      if (!ctx) return;
      const buildingId = validateEntityId(payload?.buildingId);
      const unitType = validateUnitType(payload?.unitType);
      if (!buildingId || !unitType) {
        const err = { error: 'Invalid train request.' };
        socket.emit(EVENTS.CMD_ERROR, err);
        if (typeof cb === 'function') cb(err);
        return;
      }
      const res = ctx.room.sim.cmdTrain(ctx.slot, buildingId, unitType);
      if (!res.ok) socket.emit(EVENTS.CMD_ERROR, { error: res.error });
      if (typeof cb === 'function') cb(res);
    });

    socket.on(EVENTS.CMD_CANCEL_QUEUE, (payload = {}) => {
      const ctx = requireActiveGame(socket);
      if (!ctx) return;
      const buildingId = validateEntityId(payload?.buildingId);
      if (!buildingId) return;
      const idx = Number.isInteger(payload?.index) ? payload.index : -1;
      ctx.room.sim.cmdCancelQueue(ctx.slot, buildingId, idx);
    });

    socket.on(EVENTS.CMD_STOP, (payload = {}) => {
      const ctx = requireActiveGame(socket);
      if (!ctx) return;
      const ids = validateUnitIds(payload?.unitIds);
      if (!ids) return;
      ctx.room.sim.cmdStop(ctx.slot, ids);
    });

    socket.on('disconnect', () => {
      rateLimiter.remove(socket.id);
      const disc = roomManager.handleDisconnect(socket.id, (result) => {
        handleForfeitOrLeave(result);
      });
      if (disc && disc.room) {
        emitRoomState(disc.room);
      }
    });
  });

  function close() {
    clearInterval(gameLoop);
    io.close();
    return new Promise((resolve) => server.close(resolve));
  }

  return { app, server, io, roomManager, close };
}

if (require.main === module) {
  const { server } = createGameServer();
  server.on('error', (err) => {
    console.error('[Mini RTS] Server error:', err.message);
    process.exit(1);
  });
  server.listen(PORT, HOST, () => {
    const lan = getLanAddresses();
    console.log('');
    console.log('  =============================================');
    console.log('   Mini RTS Server Running');
    console.log('  =============================================');
    console.log(`   Local:   http://localhost:${PORT}`);
    if (lan.length > 0) {
      for (const ip of lan) {
        console.log(`   LAN:     http://${ip}:${PORT}`);
      }
    } else {
      console.log('   LAN:     Find your machine IP (ip addr / ipconfig)');
    }
    console.log(`   Bound:   ${HOST}:${PORT}`);
    console.log('  =============================================');
    console.log('');
  });
}

module.exports = { createGameServer };
