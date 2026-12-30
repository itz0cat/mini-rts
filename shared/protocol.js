(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = mod;
  } else {
    root.MiniRTSProtocol = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const EVENTS = {
    // Room & Lobby
    ROOM_CREATE: 'room:create',
    ROOM_JOIN: 'room:join',
    ROOM_LEAVE: 'room:leave',
    ROOM_READY: 'room:ready',
    ROOM_COLOR: 'room:color',
    ROOM_REMATCH: 'room:rematch',
    ROOM_STATE: 'room:state',
    ROOM_COUNTDOWN: 'room:countdown',
    ROOM_ERROR: 'room:error',
    ROOM_LIST_PUBLIC: 'room:list',
    ROOM_RECONNECT: 'room:reconnect',

    // Game lifecycle
    GAME_START: 'game:start',
    GAME_STATE: 'game:state',
    GAME_EVENT: 'game:event',
    GAME_OVER: 'game:over',
    GAME_SURRENDER: 'game:surrender',
    GAME_PAUSE_REQUEST: 'game:pause',

    // Player commands
    CMD_MOVE: 'cmd:move',
    CMD_ATTACK: 'cmd:attack',
    CMD_GATHER: 'cmd:gather',
    CMD_BUILD: 'cmd:build',
    CMD_TRAIN: 'cmd:train',
    CMD_STOP: 'cmd:stop',
    CMD_CANCEL_QUEUE: 'cmd:cancel_queue',
    CMD_ACK: 'cmd:ack',
    CMD_ERROR: 'cmd:error',
    PING: 'net:ping',
    PONG: 'net:pong',
  };

  const ROOM_CODE_REGEX = /^[A-HJ-NP-Z2-9]{6}$/;
  const PLAYER_NAME_MAX = 16;

  return {
    EVENTS,
    ROOM_CODE_REGEX,
    PLAYER_NAME_MAX,
  };
});
