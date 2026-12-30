(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = mod;
  } else {
    root.MiniRTSConfig = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const TILE_SIZE = 32;
  const MAP_WIDTH = 44;  // tiles
  const MAP_HEIGHT = 32; // tiles
  const WORLD_WIDTH = MAP_WIDTH * TILE_SIZE;
  const WORLD_HEIGHT = MAP_HEIGHT * TILE_SIZE;

  const SERVER_TICK_RATE = 10; // Hz simulation ticks
  const STATE_BROADCAST_RATE = 10; // Hz snapshot broadcast (interpolated on client)
  const MAX_PLAYERS_PER_ROOM = 2;
  const COUNTDOWN_SECONDS = 3;
  const DISCONNECT_GRACE_MS = 30000; // 30s to reconnect before forfeit
  const RATE_LIMIT_PER_SEC = 28; // max player commands per second

  const START_RESOURCES = {
    gold: 250,
    wood: 200,
    stone: 100,
  };

  const MAX_POPULATION = 40;
  const STARTING_WORKERS = 3;

  // Player colors (medieval banners: Royal Azure vs Crimson Ember + custom choices)
  const BANNER_COLORS = {
    azure:   { id: 'azure',   name: 'Azure',   primary: 0x3b7dd8, light: 0x76b1f7, dark: 0x1e437a, roof: 0x2e5896, hex: '#3b7dd8' },
    crimson: { id: 'crimson', name: 'Crimson', primary: 0xc94038, light: 0xef7d75, dark: 0x701c17, roof: 0x942a24, hex: '#c94038' },
    emerald: { id: 'emerald', name: 'Emerald', primary: 0x399e5a, light: 0x7ad996, dark: 0x1b522c, roof: 0x28703f, hex: '#399e5a' },
    gold:    { id: 'gold',    name: 'Amber',   primary: 0xd49b27, light: 0xf7d06b, dark: 0x73500b, roof: 0x9e7114, hex: '#d49b27' },
    violet:  { id: 'violet',  name: 'Violet',  primary: 0x8a4bc9, light: 0xc494f5, dark: 0x492270, roof: 0x673599, hex: '#8a4bc9' },
    slate:   { id: 'slate',   name: 'Iron',    primary: 0x607080, light: 0xa4b4c4, dark: 0x313a42, roof: 0x485461, hex: '#607080' },
  };

  const PLAYER_COLORS = {
    1: { primary: 0x3b7dd8, light: 0x7cb4f5, dark: 0x1d3f75, hex: '#3b7dd8', name: 'Azure' },
    2: { primary: 0xc94038, light: 0xf08078, dark: 0x6e1d18, hex: '#c94038', name: 'Crimson' },
  };

  const RESOURCE_NODES = {
    gold_vein: {
      id: 'gold_vein',
      label: 'Gold Vein',
      resource: 'gold',
      amount: 600,
      gatherPerTrip: 12,
      gatherTime: 2.0,
      walkable: false,
      footprint: { w: 1, h: 1 },
    },
    tree: {
      id: 'tree',
      label: 'Forest',
      resource: 'wood',
      amount: 320,
      gatherPerTrip: 10,
      gatherTime: 1.8,
      walkable: false,
      footprint: { w: 1, h: 1 },
    },
    stone_rock: {
      id: 'stone_rock',
      label: 'Stone Deposit',
      resource: 'stone',
      amount: 450,
      gatherPerTrip: 10,
      gatherTime: 2.2,
      walkable: false,
      footprint: { w: 1, h: 1 },
    },
  };

  const BUILDINGS = {
    hq: {
      id: 'hq',
      label: 'Headquarters',
      shortLabel: 'HQ',
      description: 'Main keep. Trains workers, stores resources, grants +10 pop.',
      cost: { gold: 0, wood: 0, stone: 0 },
      buildTime: 0,
      hp: 1200,
      size: 3, // tiles (3x3)
      popProvided: 10,
      trainable: ['worker'],
      dropOff: ['gold', 'wood', 'stone'],
      vision: 8,
      buildable: false,
      hotkey: 'H',
    },
    barracks: {
      id: 'barracks',
      label: 'Barracks',
      shortLabel: 'Brks',
      description: 'Trains melee Soldiers. Grants +6 pop.',
      cost: { gold: 60, wood: 100, stone: 20 },
      buildTime: 6,
      hp: 550,
      size: 2,
      popProvided: 6,
      trainable: ['soldier'],
      dropOff: [],
      vision: 6,
      buildable: true,
      hotkey: 'B',
    },
    archery: {
      id: 'archery',
      label: 'Archery Range',
      shortLabel: 'Arch',
      description: 'Trains ranged Archers. Grants +6 pop.',
      cost: { gold: 70, wood: 120, stone: 30 },
      buildTime: 7,
      hp: 450,
      size: 2,
      popProvided: 6,
      trainable: ['archer'],
      dropOff: [],
      vision: 6,
      buildable: true,
      hotkey: 'R',
    },
    stable: {
      id: 'stable',
      label: 'Stable',
      shortLabel: 'Stbl',
      description: 'Trains fast Knights. Grants +6 pop.',
      cost: { gold: 120, wood: 140, stone: 50 },
      buildTime: 8,
      hp: 600,
      size: 2,
      popProvided: 6,
      trainable: ['knight'],
      dropOff: [],
      vision: 6,
      buildable: true,
      hotkey: 'K',
    },
    workshop: {
      id: 'workshop',
      label: 'Workshop',
      shortLabel: 'Wksp',
      description: 'Builds siege Catapults. Grants +4 pop.',
      cost: { gold: 150, wood: 180, stone: 100 },
      buildTime: 10,
      hp: 500,
      size: 2,
      popProvided: 4,
      trainable: ['catapult'],
      dropOff: [],
      vision: 6,
      buildable: true,
      hotkey: 'W',
    },
    gold_mine: {
      id: 'gold_mine',
      label: 'Gold Mine',
      shortLabel: 'Mine',
      description: 'Passive +3 gold/s and gold drop-off.',
      cost: { gold: 40, wood: 90, stone: 40 },
      buildTime: 6,
      hp: 400,
      size: 2,
      popProvided: 0,
      trainable: [],
      dropOff: ['gold'],
      passiveIncome: { gold: 3 },
      vision: 5,
      buildable: true,
      hotkey: 'G',
    },
    lumber_mill: {
      id: 'lumber_mill',
      label: 'Lumber Mill',
      shortLabel: 'Mill',
      description: 'Passive +3 wood/s and wood drop-off.',
      cost: { gold: 50, wood: 60, stone: 20 },
      buildTime: 5,
      hp: 380,
      size: 2,
      popProvided: 0,
      trainable: [],
      dropOff: ['wood'],
      passiveIncome: { wood: 3 },
      vision: 5,
      buildable: true,
      hotkey: 'L',
    },
    stone_quarry: {
      id: 'stone_quarry',
      label: 'Stone Quarry',
      shortLabel: 'Qrry',
      description: 'Passive +2 stone/s and stone drop-off.',
      cost: { gold: 60, wood: 90, stone: 10 },
      buildTime: 6,
      hp: 450,
      size: 2,
      popProvided: 0,
      trainable: [],
      dropOff: ['stone'],
      passiveIncome: { stone: 2 },
      vision: 5,
      buildable: true,
      hotkey: 'Q',
    },
    watchtower: {
      id: 'watchtower',
      label: 'Watchtower',
      shortLabel: 'Twr',
      description: 'Fires arrows at nearby enemy units.',
      cost: { gold: 60, wood: 70, stone: 80 },
      buildTime: 7,
      hp: 650,
      size: 1,
      popProvided: 0,
      trainable: [],
      dropOff: [],
      attackDamage: 16,
      attackRange: 6.2 * TILE_SIZE,
      attackCooldown: 1.15,
      vision: 7,
      buildable: true,
      hotkey: 'T',
    },
  };

  const UNITS = {
    worker: {
      id: 'worker',
      label: 'Worker',
      cost: { gold: 40, wood: 0, stone: 0 },
      popCost: 1,
      trainTime: 4,
      hp: 55,
      damage: 5,
      speed: 78, // px/sec
      range: 1.1 * TILE_SIZE,
      cooldown: 1.2,
      radius: 10,
      buildingBonus: 1,
      canGather: true,
      canBuild: true,
      hotkey: '1',
    },
    soldier: {
      id: 'soldier',
      label: 'Soldier',
      cost: { gold: 55, wood: 25, stone: 0 },
      popCost: 1,
      trainTime: 4.5,
      hp: 110,
      damage: 14,
      speed: 74,
      range: 1.15 * TILE_SIZE,
      cooldown: 0.95,
      radius: 11,
      buildingBonus: 1.0,
      canGather: false,
      canBuild: false,
      hotkey: '1',
    },
    archer: {
      id: 'archer',
      label: 'Archer',
      cost: { gold: 60, wood: 45, stone: 0 },
      popCost: 1,
      trainTime: 5,
      hp: 75,
      damage: 12,
      speed: 80,
      range: 5.0 * TILE_SIZE,
      cooldown: 1.1,
      radius: 10,
      buildingBonus: 0.75,
      canGather: false,
      canBuild: false,
      projectile: 'arrow',
      hotkey: '2',
    },
    knight: {
      id: 'knight',
      label: 'Knight',
      cost: { gold: 110, wood: 40, stone: 20 },
      popCost: 2,
      trainTime: 7,
      hp: 210,
      damage: 24,
      speed: 112,
      range: 1.25 * TILE_SIZE,
      cooldown: 1.0,
      radius: 13,
      buildingBonus: 1.1,
      canGather: false,
      canBuild: false,
      hotkey: '3',
    },
    catapult: {
      id: 'catapult',
      label: 'Catapult',
      cost: { gold: 140, wood: 140, stone: 80 },
      popCost: 3,
      trainTime: 9,
      hp: 180,
      damage: 45,
      speed: 48,
      range: 7.2 * TILE_SIZE,
      cooldown: 2.8,
      radius: 15,
      buildingBonus: 2.6, // devastating vs buildings
      splashRadius: 34,
      canGather: false,
      canBuild: false,
      projectile: 'boulder',
      hotkey: '4',
    },
  };

  const BUILD_ORDER = [
    'barracks',
    'archery',
    'stable',
    'workshop',
    'gold_mine',
    'lumber_mill',
    'stone_quarry',
    'watchtower',
  ];

  const TRAIN_QUEUE_MAX = 5;

  return {
    TILE_SIZE,
    MAP_WIDTH,
    MAP_HEIGHT,
    WORLD_WIDTH,
    WORLD_HEIGHT,
    SERVER_TICK_RATE,
    STATE_BROADCAST_RATE,
    MAX_PLAYERS_PER_ROOM,
    COUNTDOWN_SECONDS,
    DISCONNECT_GRACE_MS,
    RATE_LIMIT_PER_SEC,
    START_RESOURCES,
    MAX_POPULATION,
    STARTING_WORKERS,
    BANNER_COLORS,
    PLAYER_COLORS,
    RESOURCE_NODES,
    BUILDINGS,
    UNITS,
    BUILD_ORDER,
    TRAIN_QUEUE_MAX,
  };
});
