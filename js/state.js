/* Clash Lite — js/state.js
 * Globals: State, game.
 * Pure data + persistence. No catch-up logic here (Economy/Buildings/Army own it;
 * main.js calls their catchUp(elapsedMs) using State.lastSavedAt).
 * Battles and transient UI state (selectedId) are NEVER persisted.
 */

var game = null;

var State = (function () {

  /* ---------- helpers ---------- */

  function num(v, fallback) {
    return (typeof v === 'number' && isFinite(v)) ? v : fallback;
  }

  function int(v, fallback) {
    v = num(v, fallback);
    return Math.floor(v);
  }

  function troopTypes() {
    return Object.keys(CONFIG.troops);
  }

  function emptyArmy() {
    var a = {};
    var types = troopTypes();
    for (var i = 0; i < types.length; i++) a[types[i]] = 0;
    return a;
  }

  function makeBuilding(id, type, level, x, y) {
    return {
      id: id,
      type: type,
      level: level,
      x: x,
      y: y,
      constructing: false,
      constructionKind: null,
      pendingLevel: 0,
      buildRemainingMs: 0,
      buildTotalMs: 0,
      stored: 0
    };
  }

  function normalizeBuilding(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var def = CONFIG.buildings[raw.type];
    if (!def) return null;

    var maxLevel = def.levels.length;
    var b = makeBuilding(
      int(raw.id, 0),
      raw.type,
      int(raw.level, 1),
      int(raw.x, 0),
      int(raw.y, 0)
    );

    if (b.level < 0) b.level = 0;
    if (b.level > maxLevel) b.level = maxLevel;

    var size = def.size;
    var max = CONFIG.GRID_SIZE - size;
    if (b.x < 0) b.x = 0;
    if (b.y < 0) b.y = 0;
    if (b.x > max) b.x = max;
    if (b.y > max) b.y = max;

    b.constructing = raw.constructing === true;
    if (b.constructing) {
      b.constructionKind = (raw.constructionKind === 'upgrade') ? 'upgrade' : 'build';
      b.pendingLevel = int(raw.pendingLevel, b.level + 1);
      if (b.pendingLevel < 1) b.pendingLevel = 1;
      if (b.pendingLevel > maxLevel) b.pendingLevel = maxLevel;
      b.buildTotalMs = Math.max(0, num(raw.buildTotalMs, 0));
      b.buildRemainingMs = Math.max(0, Math.min(num(raw.buildRemainingMs, 0), b.buildTotalMs));
      if (b.buildTotalMs <= 0) {
        // Corrupt timer: just complete it.
        b.level = b.pendingLevel;
        b.constructing = false;
        b.constructionKind = null;
        b.pendingLevel = 0;
        b.buildRemainingMs = 0;
        b.buildTotalMs = 0;
      }
    }

    b.stored = Math.max(0, num(raw.stored, 0));
    return b;
  }

  function serializeBuilding(b) {
    return {
      id: b.id,
      type: b.type,
      level: b.level,
      x: b.x,
      y: b.y,
      constructing: !!b.constructing,
      constructionKind: b.constructionKind || null,
      pendingLevel: b.pendingLevel || 0,
      buildRemainingMs: b.buildRemainingMs || 0,
      buildTotalMs: b.buildTotalMs || 0,
      stored: b.stored || 0
    };
  }

  function getStorage() {
    try {
      if (typeof localStorage !== 'undefined') return localStorage;
    } catch (e) { /* blocked (private mode etc.) */ }
    return null;
  }

  /* ---------- API ---------- */

  var api = {

    // Epoch ms of the save that was loaded this boot (null if fresh game).
    // main.js uses this for offline catch-up.
    lastSavedAt: null,

    newGame: function () {
      var nextId = 1;
      var buildings = [];
      var layout = CONFIG.startingVillage;
      for (var i = 0; i < layout.length; i++) {
        var entry = layout[i];
        if (!CONFIG.buildings[entry.type]) continue;
        buildings.push(makeBuilding(nextId++, entry.type, entry.level, entry.x, entry.y));
      }

      game = {
        mode: 'village',
        resources: {
          gold: CONFIG.startingResources.gold,
          elixir: CONFIG.startingResources.elixir
        },
        trophies: 0,
        buildings: buildings,
        army: emptyArmy(),
        trainingQueue: [],
        nextId: nextId,
        battle: null,
        selectedId: null
      };

      api.lastSavedAt = null;
      return game;
    },

    save: function () {
      if (!game) return false;
      var store = getStorage();
      if (!store) return false;

      var i;
      var buildings = [];
      for (i = 0; i < game.buildings.length; i++) {
        buildings.push(serializeBuilding(game.buildings[i]));
      }

      var queue = [];
      for (i = 0; i < game.trainingQueue.length; i++) {
        var q = game.trainingQueue[i];
        queue.push({ id: q.id, type: q.type, remainingMs: q.remainingMs, totalMs: q.totalMs });
      }

      var army = emptyArmy();
      var types = troopTypes();
      for (i = 0; i < types.length; i++) {
        army[types[i]] = Math.max(0, int(game.army[types[i]], 0));
      }

      var data = {
        version: 1,
        savedAt: Date.now(),
        mode: 'village', // battles never persist
        resources: {
          gold: num(game.resources.gold, 0),
          elixir: num(game.resources.elixir, 0)
        },
        trophies: Math.max(0, int(game.trophies, 0)),
        buildings: buildings,
        army: army,
        trainingQueue: queue,
        nextId: int(game.nextId, 1)
      };

      try {
        store.setItem(CONFIG.SAVE_KEY, JSON.stringify(data));
        return true;
      } catch (e) {
        return false;
      }
    },

    load: function () {
      var store = getStorage();
      if (!store) return false;

      var raw = null;
      try {
        raw = store.getItem(CONFIG.SAVE_KEY);
      } catch (e) {
        return false;
      }
      if (!raw) return false;

      var data = null;
      try {
        data = JSON.parse(raw);
      } catch (e) {
        return false;
      }
      if (!data || typeof data !== 'object' || !Array.isArray(data.buildings)) return false;

      var i;
      var buildings = [];
      var maxId = 0;
      for (i = 0; i < data.buildings.length; i++) {
        var b = normalizeBuilding(data.buildings[i]);
        if (!b) continue;
        buildings.push(b);
        if (b.id > maxId) maxId = b.id;
      }
      if (buildings.length === 0) return false; // hopeless save; caller starts a new game

      var army = emptyArmy();
      if (data.army && typeof data.army === 'object') {
        var types = troopTypes();
        for (i = 0; i < types.length; i++) {
          army[types[i]] = Math.max(0, int(data.army[types[i]], 0));
        }
      }

      var queue = [];
      if (Array.isArray(data.trainingQueue)) {
        for (i = 0; i < data.trainingQueue.length; i++) {
          var q = data.trainingQueue[i];
          if (!q || !CONFIG.troops[q.type]) continue;
          var totalMs = Math.max(1, num(q.totalMs, CONFIG.troops[q.type].trainTimeSec * 1000));
          var entry = {
            id: int(q.id, 0),
            type: q.type,
            remainingMs: Math.max(0, Math.min(num(q.remainingMs, totalMs), totalMs)),
            totalMs: totalMs
          };
          queue.push(entry);
          if (entry.id > maxId) maxId = entry.id;
        }
      }

      var res = (data.resources && typeof data.resources === 'object') ? data.resources : {};

      game = {
        mode: 'village',           // never resume into a battle
        resources: {
          gold: Math.max(0, num(res.gold, 0)),
          elixir: Math.max(0, num(res.elixir, 0))
        },
        trophies: Math.max(0, int(data.trophies, 0)),
        buildings: buildings,
        army: army,
        trainingQueue: queue,
        nextId: Math.max(int(data.nextId, 1), maxId + 1),
        battle: null,
        selectedId: null
      };

      api.lastSavedAt = num(data.savedAt, null) || null;
      return true;
    },

    reset: function () {
      var store = getStorage();
      if (store) {
        try {
          store.removeItem(CONFIG.SAVE_KEY);
        } catch (e) { /* ignore */ }
      }
      return api.newGame();
    }
  };

  return api;
})();
