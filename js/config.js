/* Clash Lite — js/config.js
 * Global: CONFIG (pure data, no functions, no side effects).
 * See ARCHITECTURE.md section 4. levels[0] is LEVEL 1. maxCount[0] applies at TH level 1.
 * Damage per hit = dps * attackSpeedSec. All times in seconds here; game state uses ms.
 */

var CONFIG = {
  GRID_SIZE: 40,
  SAVE_KEY: 'clash_lite_save_v1',
  MAX_BUILDERS: 2,
  AUTOSAVE_MS: 5000,
  OFFLINE_CAP_MS: 86400000, // cap offline catch-up at 24h

  iso: { tileW: 64, tileH: 32 },

  camera: { minZoom: 0.45, maxZoom: 2.5, initialZoom: 0.8 },

  colors: {
    gold: '#f6c945',
    elixir: '#d96cf0',
    hpHigh: '#5ad95a',
    hpMid: '#f0c030',
    hpLow: '#e04b3a',
    valid: 'rgba(90, 220, 100, 0.45)',
    invalid: 'rgba(230, 60, 50, 0.45)',
    selection: '#ffe98a',
    noDeploy: 'rgba(220, 50, 40, 0.16)',
    trophy: '#b78ff5',
    textLight: '#f2ede2',
    panelBg: 'rgba(18, 22, 32, 0.92)'
  },

  battle: {
    durationSec: 180,
    tickRate: 20,
    tickMs: 50,
    noDeployInflation: 1,
    lootFraction: 0.6,
    trophyWinBase: 15,
    trophyPerStar: 5,
    trophyLoss: 10
  },

  army: { maxQueue: 20 },

  /* ------------------------------------------------------------------ */
  /* BUILDINGS                                                           */
  /* ------------------------------------------------------------------ */
  buildings: {

    townhall: {
      id: 'townhall', name: 'Town Hall', size: 4, category: 'townhall',
      maxCount: [1, 1, 1, 1, 1],
      levels: [
        { cost: 0,     currency: 'gold', hp: 1500, buildTimeSec: 0,   storage: { gold: 1000,  elixir: 1000 } },
        { cost: 1000,  currency: 'gold', hp: 2100, buildTimeSec: 45,  storage: { gold: 2500,  elixir: 2500 } },
        { cost: 3000,  currency: 'gold', hp: 2800, buildTimeSec: 70,  storage: { gold: 5000,  elixir: 5000 } },
        { cost: 7000,  currency: 'gold', hp: 3600, buildTimeSec: 95,  storage: { gold: 10000, elixir: 10000 } },
        { cost: 14000, currency: 'gold', hp: 4500, buildTimeSec: 120, storage: { gold: 20000, elixir: 20000 } }
      ]
    },

    goldmine: {
      id: 'goldmine', name: 'Gold Mine', size: 3, category: 'resource', produces: 'gold',
      maxCount: [1, 2, 3, 3, 4],
      levels: [
        { cost: 75,   currency: 'elixir', hp: 400, buildTimeSec: 6,   productionPerSec: 1.6,  storedCapacity: 300 },
        { cost: 200,  currency: 'elixir', hp: 480, buildTimeSec: 15,  productionPerSec: 2.8,  storedCapacity: 600 },
        { cost: 500,  currency: 'elixir', hp: 580, buildTimeSec: 30,  productionPerSec: 4.5,  storedCapacity: 1100 },
        { cost: 1200, currency: 'elixir', hp: 700, buildTimeSec: 60,  productionPerSec: 7.0,  storedCapacity: 1800 },
        { cost: 2800, currency: 'elixir', hp: 840, buildTimeSec: 100, productionPerSec: 10.0, storedCapacity: 3000 }
      ]
    },

    elixircollector: {
      id: 'elixircollector', name: 'Elixir Collector', size: 3, category: 'resource', produces: 'elixir',
      maxCount: [1, 2, 3, 3, 4],
      levels: [
        { cost: 75,   currency: 'gold', hp: 400, buildTimeSec: 6,   productionPerSec: 1.6,  storedCapacity: 300 },
        { cost: 200,  currency: 'gold', hp: 480, buildTimeSec: 15,  productionPerSec: 2.8,  storedCapacity: 600 },
        { cost: 500,  currency: 'gold', hp: 580, buildTimeSec: 30,  productionPerSec: 4.5,  storedCapacity: 1100 },
        { cost: 1200, currency: 'gold', hp: 700, buildTimeSec: 60,  productionPerSec: 7.0,  storedCapacity: 1800 },
        { cost: 2800, currency: 'gold', hp: 840, buildTimeSec: 100, productionPerSec: 10.0, storedCapacity: 3000 }
      ]
    },

    goldstorage: {
      id: 'goldstorage', name: 'Gold Storage', size: 3, category: 'resource',
      maxCount: [1, 2, 2, 3, 4],
      levels: [
        { cost: 150,  currency: 'elixir', hp: 800,  buildTimeSec: 10,  storageCapacity: 1500 },
        { cost: 400,  currency: 'elixir', hp: 1000, buildTimeSec: 25,  storageCapacity: 3000 },
        { cost: 1000, currency: 'elixir', hp: 1300, buildTimeSec: 45,  storageCapacity: 6000 },
        { cost: 2400, currency: 'elixir', hp: 1600, buildTimeSec: 80,  storageCapacity: 12000 },
        { cost: 5000, currency: 'elixir', hp: 2000, buildTimeSec: 120, storageCapacity: 25000 }
      ]
    },

    elixirstorage: {
      id: 'elixirstorage', name: 'Elixir Storage', size: 3, category: 'resource',
      maxCount: [1, 2, 2, 3, 4],
      levels: [
        { cost: 150,  currency: 'gold', hp: 800,  buildTimeSec: 10,  storageCapacity: 1500 },
        { cost: 400,  currency: 'gold', hp: 1000, buildTimeSec: 25,  storageCapacity: 3000 },
        { cost: 1000, currency: 'gold', hp: 1300, buildTimeSec: 45,  storageCapacity: 6000 },
        { cost: 2400, currency: 'gold', hp: 1600, buildTimeSec: 80,  storageCapacity: 12000 },
        { cost: 5000, currency: 'gold', hp: 2000, buildTimeSec: 120, storageCapacity: 25000 }
      ]
    },

    barracks: {
      id: 'barracks', name: 'Barracks', size: 3, category: 'army',
      maxCount: [1, 1, 1, 1, 1],
      levels: [
        { cost: 100,  currency: 'elixir', hp: 450, buildTimeSec: 8,   trainTimeMult: 1.0 },
        { cost: 300,  currency: 'elixir', hp: 550, buildTimeSec: 20,  trainTimeMult: 0.9 },
        { cost: 800,  currency: 'elixir', hp: 650, buildTimeSec: 40,  trainTimeMult: 0.8 },
        { cost: 2000, currency: 'elixir', hp: 750, buildTimeSec: 70,  trainTimeMult: 0.7 },
        { cost: 4500, currency: 'elixir', hp: 850, buildTimeSec: 110, trainTimeMult: 0.6 }
      ]
    },

    armycamp: {
      id: 'armycamp', name: 'Army Camp', size: 4, category: 'army',
      maxCount: [1, 1, 2, 2, 3],
      levels: [
        { cost: 120,  currency: 'elixir', hp: 350, buildTimeSec: 10,  troopCapacity: 20 },
        { cost: 350,  currency: 'elixir', hp: 450, buildTimeSec: 25,  troopCapacity: 30 },
        { cost: 900,  currency: 'elixir', hp: 550, buildTimeSec: 45,  troopCapacity: 40 },
        { cost: 2200, currency: 'elixir', hp: 650, buildTimeSec: 80,  troopCapacity: 50 },
        { cost: 4800, currency: 'elixir', hp: 750, buildTimeSec: 120, troopCapacity: 60 }
      ]
    },

    cannon: {
      id: 'cannon', name: 'Cannon', size: 3, category: 'defense',
      maxCount: [2, 3, 4, 5, 6],
      levels: [
        { cost: 100,  currency: 'gold', hp: 420, buildTimeSec: 8,   dps: 9,  range: 6,   attackSpeedSec: 0.8, projectileSpeed: 10 },
        { cost: 250,  currency: 'gold', hp: 500, buildTimeSec: 18,  dps: 12, range: 6,   attackSpeedSec: 0.8, projectileSpeed: 10 },
        { cost: 600,  currency: 'gold', hp: 600, buildTimeSec: 35,  dps: 16, range: 6.5, attackSpeedSec: 0.8, projectileSpeed: 10 },
        { cost: 1500, currency: 'gold', hp: 720, buildTimeSec: 65,  dps: 21, range: 6.5, attackSpeedSec: 0.8, projectileSpeed: 11 },
        { cost: 3500, currency: 'gold', hp: 860, buildTimeSec: 100, dps: 27, range: 7,   attackSpeedSec: 0.8, projectileSpeed: 11 }
      ]
    },

    archertower: {
      id: 'archertower', name: 'Archer Tower', size: 3, category: 'defense',
      maxCount: [0, 1, 2, 3, 4],
      levels: [
        { cost: 200,  currency: 'gold', hp: 380, buildTimeSec: 12,  dps: 11, range: 8,   attackSpeedSec: 0.6, projectileSpeed: 14 },
        { cost: 500,  currency: 'gold', hp: 460, buildTimeSec: 25,  dps: 14, range: 8,   attackSpeedSec: 0.6, projectileSpeed: 14 },
        { cost: 1200, currency: 'gold', hp: 560, buildTimeSec: 45,  dps: 18, range: 8.5, attackSpeedSec: 0.6, projectileSpeed: 14 },
        { cost: 2800, currency: 'gold', hp: 680, buildTimeSec: 80,  dps: 23, range: 8.5, attackSpeedSec: 0.6, projectileSpeed: 15 },
        { cost: 6000, currency: 'gold', hp: 810, buildTimeSec: 115, dps: 29, range: 9,   attackSpeedSec: 0.6, projectileSpeed: 15 }
      ]
    },

    mortar: {
      id: 'mortar', name: 'Mortar', size: 3, category: 'defense',
      maxCount: [0, 0, 1, 2, 3],
      levels: [
        { cost: 800,   currency: 'gold', hp: 400, buildTimeSec: 20,  dps: 4,   range: 11,   minRange: 4, attackSpeedSec: 5, splashRadius: 1.5, projectileSpeed: 5 },
        { cost: 1800,  currency: 'gold', hp: 480, buildTimeSec: 40,  dps: 5.5, range: 11,   minRange: 4, attackSpeedSec: 5, splashRadius: 1.5, projectileSpeed: 5 },
        { cost: 4000,  currency: 'gold', hp: 580, buildTimeSec: 65,  dps: 7,   range: 11.5, minRange: 4, attackSpeedSec: 5, splashRadius: 1.6, projectileSpeed: 5 },
        { cost: 8000,  currency: 'gold', hp: 700, buildTimeSec: 95,  dps: 9,   range: 11.5, minRange: 4, attackSpeedSec: 5, splashRadius: 1.6, projectileSpeed: 5.5 },
        { cost: 16000, currency: 'gold', hp: 840, buildTimeSec: 125, dps: 11,  range: 12,   minRange: 4, attackSpeedSec: 5, splashRadius: 1.7, projectileSpeed: 5.5 }
      ]
    },

    wall: {
      id: 'wall', name: 'Wall', size: 1, category: 'wall',
      maxCount: [24, 50, 75, 100, 125],
      levels: [
        { cost: 15,  currency: 'gold', hp: 200,  buildTimeSec: 0 },
        { cost: 60,  currency: 'gold', hp: 500,  buildTimeSec: 0 },
        { cost: 200, currency: 'gold', hp: 1000, buildTimeSec: 0 }
      ]
    }
  },

  /* ------------------------------------------------------------------ */
  /* TROOPS (single level each; all cost elixir)                         */
  /* ------------------------------------------------------------------ */
  troops: {
    barbarian: {
      id: 'barbarian', name: 'Barbarian', cost: 25, currency: 'elixir', housing: 1,
      hp: 90, dps: 15, speed: 1.6, range: 0.5, attackSpeedSec: 1.0, trainTimeSec: 1.5,
      targetPreference: 'any', projectile: null, projectileSpeed: 0,
      isWallBreaker: false, explodeDamage: 0, wallDamageMult: 1, explodeSplash: 0
    },
    archer: {
      id: 'archer', name: 'Archer', cost: 40, currency: 'elixir', housing: 1,
      hp: 45, dps: 12, speed: 1.9, range: 3.5, attackSpeedSec: 1.0, trainTimeSec: 2,
      targetPreference: 'any', projectile: 'arrow', projectileSpeed: 12,
      isWallBreaker: false, explodeDamage: 0, wallDamageMult: 1, explodeSplash: 0
    },
    goblin: {
      id: 'goblin', name: 'Goblin', cost: 30, currency: 'elixir', housing: 1,
      hp: 60, dps: 20, speed: 2.6, range: 0.5, attackSpeedSec: 1.0, trainTimeSec: 1.5,
      targetPreference: 'resource', projectile: null, projectileSpeed: 0,
      isWallBreaker: false, explodeDamage: 0, wallDamageMult: 1, explodeSplash: 0
    },
    giant: {
      id: 'giant', name: 'Giant', cost: 150, currency: 'elixir', housing: 5,
      hp: 500, dps: 12, speed: 1.0, range: 0.6, attackSpeedSec: 1.5, trainTimeSec: 4,
      targetPreference: 'defense', projectile: null, projectileSpeed: 0,
      isWallBreaker: false, explodeDamage: 0, wallDamageMult: 1, explodeSplash: 0
    },
    wallbreaker: {
      id: 'wallbreaker', name: 'Wall Breaker', cost: 80, currency: 'elixir', housing: 2,
      hp: 45, dps: 0, speed: 2.4, range: 0.5, attackSpeedSec: 1.0, trainTimeSec: 3,
      targetPreference: 'wall', projectile: null, projectileSpeed: 0,
      isWallBreaker: true, explodeDamage: 90, wallDamageMult: 12, explodeSplash: 1.5
    }
  },

  /* ------------------------------------------------------------------ */
  /* NEW GAME                                                            */
  /* ------------------------------------------------------------------ */
  startingResources: { gold: 500, elixir: 500 },

  // Non-overlapping on the 40x40 grid. TH 4x4 at (18,18); 3x3 buildings around it;
  // a short wall line south of the cannon.
  startingVillage: [
    { type: 'townhall',        level: 1, x: 18, y: 18 },
    { type: 'goldmine',        level: 1, x: 13, y: 18 },
    { type: 'elixircollector', level: 1, x: 23, y: 18 },
    { type: 'cannon',          level: 1, x: 18, y: 23 },
    { type: 'wall', level: 1, x: 16, y: 27 },
    { type: 'wall', level: 1, x: 17, y: 27 },
    { type: 'wall', level: 1, x: 18, y: 27 },
    { type: 'wall', level: 1, x: 19, y: 27 },
    { type: 'wall', level: 1, x: 20, y: 27 },
    { type: 'wall', level: 1, x: 21, y: 27 },
    { type: 'wall', level: 1, x: 22, y: 27 },
    { type: 'wall', level: 1, x: 23, y: 27 }
  ],

  /* ------------------------------------------------------------------ */
  /* ENEMY VILLAGE GENERATION (per player Town Hall level)               */
  /* buildings lists EXCLUDE townhall (always 1, centered) and walls     */
  /* (ring described by wallRingRadius/wallLevel). Lootable amount =     */
  /* stored * battle.lootFraction, split over TH/storages/collectors.    */
  /* ------------------------------------------------------------------ */
  enemyVillages: {
    '1': {
      thLevel: 1, wallRingRadius: 6, wallLevel: 1,
      storedGold: 700, storedElixir: 700,
      buildings: [
        { type: 'cannon',          level: 1, count: 1 },
        { type: 'goldmine',        level: 1, count: 2 },
        { type: 'elixircollector', level: 1, count: 2 },
        { type: 'goldstorage',     level: 1, count: 1 },
        { type: 'elixirstorage',   level: 1, count: 1 },
        { type: 'barracks',        level: 1, count: 1 }
      ]
    },
    '2': {
      thLevel: 2, wallRingRadius: 7, wallLevel: 1,
      storedGold: 1600, storedElixir: 1600,
      buildings: [
        { type: 'cannon',          level: 2, count: 2 },
        { type: 'archertower',     level: 1, count: 1 },
        { type: 'goldmine',        level: 2, count: 2 },
        { type: 'elixircollector', level: 2, count: 2 },
        { type: 'goldstorage',     level: 2, count: 1 },
        { type: 'elixirstorage',   level: 2, count: 1 },
        { type: 'barracks',        level: 2, count: 1 },
        { type: 'armycamp',        level: 1, count: 1 }
      ]
    },
    '3': {
      thLevel: 3, wallRingRadius: 8, wallLevel: 2,
      storedGold: 3600, storedElixir: 3600,
      buildings: [
        { type: 'cannon',          level: 3, count: 3 },
        { type: 'archertower',     level: 2, count: 2 },
        { type: 'mortar',          level: 1, count: 1 },
        { type: 'goldmine',        level: 3, count: 3 },
        { type: 'elixircollector', level: 3, count: 3 },
        { type: 'goldstorage',     level: 3, count: 2 },
        { type: 'elixirstorage',   level: 3, count: 2 },
        { type: 'barracks',        level: 3, count: 1 },
        { type: 'armycamp',        level: 2, count: 1 }
      ]
    },
    '4': {
      thLevel: 4, wallRingRadius: 9, wallLevel: 2,
      storedGold: 7000, storedElixir: 7000,
      buildings: [
        { type: 'cannon',          level: 4, count: 4 },
        { type: 'archertower',     level: 3, count: 3 },
        { type: 'mortar',          level: 2, count: 2 },
        { type: 'goldmine',        level: 4, count: 3 },
        { type: 'elixircollector', level: 4, count: 3 },
        { type: 'goldstorage',     level: 4, count: 2 },
        { type: 'elixirstorage',   level: 4, count: 2 },
        { type: 'barracks',        level: 4, count: 1 },
        { type: 'armycamp',        level: 3, count: 2 }
      ]
    },
    '5': {
      thLevel: 5, wallRingRadius: 10, wallLevel: 3,
      storedGold: 13000, storedElixir: 13000,
      buildings: [
        { type: 'cannon',          level: 5, count: 5 },
        { type: 'archertower',     level: 4, count: 4 },
        { type: 'mortar',          level: 3, count: 3 },
        { type: 'goldmine',        level: 5, count: 4 },
        { type: 'elixircollector', level: 5, count: 4 },
        { type: 'goldstorage',     level: 5, count: 3 },
        { type: 'elixirstorage',   level: 5, count: 3 },
        { type: 'barracks',        level: 5, count: 1 },
        { type: 'armycamp',        level: 4, count: 2 }
      ]
    }
  }
};
