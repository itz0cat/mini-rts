/**
 * Socket.IO client wrapper connecting to the same origin so LAN phones work automatically.
 */
(function () {
  const { EVENTS } = window.MiniRTSProtocol;

  class NetworkClient {
    constructor() {
      this.socket = null;
      this.handlers = new Map();
      this.connected = false;
      this.roomCode = null;
      this.slot = null;
      this.token = null;
    }

    connect() {
      if (this.socket) return;
      this.socket = io({
        reconnection: true,
        reconnectionDelay: 800,
        reconnectionDelayMax: 4000,
        timeout: 10000,
      });

      this.socket.on('connect', () => {
        this.connected = true;
        this._emitLocal('connection', true);

        // Attempt auto-reconnect if we were inside a room/match
        const savedCode = sessionStorage.getItem('minirts_room');
        const savedToken = sessionStorage.getItem('minirts_token');
        if (savedCode && savedToken) {
          this.socket.emit(EVENTS.ROOM_RECONNECT, { code: savedCode, token: savedToken }, (res) => {
            if (res && res.ok) {
              this.roomCode = res.code;
              this.slot = res.slot;
              this.token = savedToken;
              this._emitLocal('reconnected', res);
            } else {
              this.clearSession();
            }
          });
        }
      });

      this.socket.on('disconnect', () => {
        this.connected = false;
        this._emitLocal('connection', false);
      });

      const forwarded = [
        EVENTS.ROOM_STATE,
        EVENTS.ROOM_COUNTDOWN,
        EVENTS.ROOM_ERROR,
        EVENTS.ROOM_LIST_PUBLIC,
        EVENTS.GAME_START,
        EVENTS.GAME_STATE,
        EVENTS.GAME_OVER,
        EVENTS.CMD_ERROR,
      ];
      for (const evt of forwarded) {
        this.socket.on(evt, (data) => this._emitLocal(evt, data));
      }
    }

    on(event, fn) {
      if (!this.handlers.has(event)) this.handlers.set(event, new Set());
      this.handlers.get(event).add(fn);
      return () => this.handlers.get(event)?.delete(fn);
    }

    _emitLocal(event, data) {
      const set = this.handlers.get(event);
      if (!set) return;
      for (const fn of set) fn(data);
    }

    saveSession(code, slot, token) {
      this.roomCode = code;
      this.slot = slot;
      this.token = token;
      sessionStorage.setItem('minirts_room', code);
      sessionStorage.setItem('minirts_token', token);
    }

    clearSession() {
      this.roomCode = null;
      this.slot = null;
      this.token = null;
      sessionStorage.removeItem('minirts_room');
      sessionStorage.removeItem('minirts_token');
    }

    createRoom(name, isPublic, color, cb) {
      this.socket.emit(EVENTS.ROOM_CREATE, { name, isPublic, color }, (res) => {
        if (res && res.ok) this.saveSession(res.code, res.slot, res.token);
        cb(res);
      });
    }

    joinRoom(code, name, color, cb) {
      this.socket.emit(EVENTS.ROOM_JOIN, { code, name, color }, (res) => {
        if (res && res.ok) this.saveSession(res.code, res.slot, res.token);
        cb(res);
      });
    }

    setColor(color, cb) {
      this.socket.emit(EVENTS.ROOM_COLOR, { color }, cb);
    }

    listPublicRooms(cb) {
      this.socket.emit(EVENTS.ROOM_LIST_PUBLIC, cb);
    }

    setReady(ready, cb) {
      this.socket.emit(EVENTS.ROOM_READY, { ready }, cb);
    }

    leaveRoom(cb) {
      this.clearSession();
      this.socket.emit(EVENTS.ROOM_LEAVE, cb);
    }

    requestRematch(cb) {
      this.socket.emit(EVENTS.ROOM_REMATCH, cb);
    }

    surrender() {
      this.socket.emit(EVENTS.GAME_SURRENDER);
    }

    moveUnits(unitIds, x, y, attackMove = false) {
      this.socket.emit(EVENTS.CMD_MOVE, { unitIds, x, y, attackMove });
    }

    attackTarget(unitIds, targetId) {
      this.socket.emit(EVENTS.CMD_ATTACK, { unitIds, targetId });
    }

    gatherResource(unitIds, resourceId) {
      this.socket.emit(EVENTS.CMD_GATHER, { unitIds, resourceId });
    }

    build(type, tx, ty, workerIds = [], cb) {
      this.socket.emit(EVENTS.CMD_BUILD, { type, tx, ty, workerIds }, cb);
    }

    train(buildingId, unitType, cb) {
      this.socket.emit(EVENTS.CMD_TRAIN, { buildingId, unitType }, cb);
    }

    cancelQueue(buildingId, index = -1) {
      this.socket.emit(EVENTS.CMD_CANCEL_QUEUE, { buildingId, index });
    }

    stopUnits(unitIds) {
      this.socket.emit(EVENTS.CMD_STOP, { unitIds });
    }
  }

  window.NetworkClient = NetworkClient;
})();
