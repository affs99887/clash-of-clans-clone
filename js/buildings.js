/* Clash Lite — js/buildings.js
 * Global: Buildings (village building management).
 * Owns: the 40x40 occupancy grid, placement/move ghost sessions, buying,
 * upgrading, and construction timers (max CONFIG.MAX_BUILDERS concurrent).
 * See ARCHITECTURE.md section 5.4.
 * May read/write: CONFIG, game; may call Economy.canAfford / Economy.spend.
 * Never touches DOM / Render / Iso. Mutating APIs return
 * { ok: boolean, reason: string|null } and never throw.
 * No top-level side effects: everything happens inside the returned API.
 */

var Buildings = (function () {

  /* ------------------------------------------------------------------ */
  /* internal state                                                      */
  /* ------------------------------------------------------------------ */

  // occupancy[y * GRID_SIZE + x] = id of the building covering that tile
  // (0 = free). Rebuilt from game.buildings by rebuildOccupancy().
  var occupancy = null;

  // Active placement/move session (exact shape of getPlacement()) or null.
  var session = null;

  /* ------------------------------------------------------------------ */
  /* result helpers                                                      */
  /* ------------------------------------------------------------------ */

  function ok() { return { ok: true, reason: null }; }
  function fail(reason) { return { ok: false, reason: reason }; }

  /* ------------------------------------------------------------------ */
  /* config / lookup helpers                                             */
  /* ------------------------------------------------------------------ */

  function def(type) {
    if (typeof type !== 'string') return null;
    return CONFIG.buildings[type] || null;
  }

  function sizeOf(type) {
    var d = def(type);
    return d ? d.size : 1;
  }

  function isWallType(type) {
    var d = def(type);
    return !!d && d.category === 'wall';
  }

  function maxLevelOf(type) {
    var d = def(type);
    return (d && d.levels) ? d.levels.length : 0;
  }

  // Config entry for a level (1-based). null if out of range.
  function levelEntry(type, level) {
    var d = def(type);
    if (!d || !d.levels || level < 1 || level > d.levels.length) return null;
    return d.levels[level - 1];
  }

  function findById(id) {
    if (!game || !game.buildings || id === null || id === undefined) return null;
    var list = game.buildings;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return null;
  }

  function canAffordEntry(entry) {
    if (!entry) return false;
    if (!(entry.cost > 0)) return true;
    if (typeof Economy === 'undefined' || !Economy.canAfford) return false;
    return Economy.canAfford(entry.cost, entry.currency);
  }

  function spendEntry(entry) {
    if (!entry) return false;
    if (!(entry.cost > 0)) return true;
    if (typeof Economy === 'undefined' || !Economy.spend) return false;
    return Economy.spend(entry.cost, entry.currency);
  }

  /* ------------------------------------------------------------------ */
  /* occupancy grid                                                      */
  /* ------------------------------------------------------------------ */

  function ensureOccupancy() {
    var n = CONFIG.GRID_SIZE * CONFIG.GRID_SIZE;
    if (!occupancy || occupancy.length !== n) occupancy = new Array(n);
    for (var i = 0; i < n; i++) occupancy[i] = 0;
  }

  function rebuildOccupancy() {
    ensureOccupancy();
    if (!game || !game.buildings) return;
    var g = CONFIG.GRID_SIZE;
    for (var i = 0; i < game.buildings.length; i++) {
      var b = game.buildings[i];
      var s = sizeOf(b.type);
      for (var ty = b.y; ty < b.y + s; ty++) {
        for (var tx = b.x; tx < b.x + s; tx++) {
          if (tx < 0 || ty < 0 || tx >= g || ty >= g) continue;
          occupancy[ty * g + tx] = b.id;
        }
      }
    }
  }

  // True iff every tile of the footprint is inside the grid AND unoccupied
  // (ignoring building `ignoreId`; pass null/undefined for none).
  function isAreaFree(x, y, size, ignoreId) {
    if (typeof x !== 'number' || typeof y !== 'number' || !isFinite(x) || !isFinite(y)) return false;
    x = Math.floor(x);
    y = Math.floor(y);
    size = Math.max(1, Math.floor(size || 1));
    var g = CONFIG.GRID_SIZE;
    if (x < 0 || y < 0 || x + size > g || y + size > g) return false;
    if (!occupancy) rebuildOccupancy();
    if (ignoreId === undefined) ignoreId = null;
    for (var ty = y; ty < y + size; ty++) {
      for (var tx = x; tx < x + size; tx++) {
        var id = occupancy[ty * g + tx];
        if (id !== 0 && id !== ignoreId) return false;
      }
    }
    return true;
  }

  function getAt(gx, gy) {
    if (!game) return null;
    if (typeof gx !== 'number' || typeof gy !== 'number' || !isFinite(gx) || !isFinite(gy)) return null;
    var g = CONFIG.GRID_SIZE;
    var x = Math.floor(gx);
    var y = Math.floor(gy);
    if (x < 0 || y < 0 || x >= g || y >= g) return null;
    if (!occupancy) rebuildOccupancy();
    var id = occupancy[y * g + x];
    if (!id) return null;
    return findById(id);
  }

  /* ------------------------------------------------------------------ */
  /* counts / levels / builders                                          */
  /* ------------------------------------------------------------------ */

  function getCount(type) {
    if (!game || !game.buildings) return 0;
    var n = 0;
    for (var i = 0; i < game.buildings.length; i++) {
      if (game.buildings[i].type === type) n++;
    }
    return n;
  }

  function getByType(type) {
    var out = [];
    if (!game || !game.buildings) return out;
    for (var i = 0; i < game.buildings.length; i++) {
      if (game.buildings[i].type === type) out.push(game.buildings[i]);
    }
    return out;
  }

  function getTownHallLevel() {
    if (!game || !game.buildings) return 1;
    var lvl = 0;
    for (var i = 0; i < game.buildings.length; i++) {
      var b = game.buildings[i];
      if (b.type === 'townhall' && b.level > lvl) lvl = b.level;
    }
    return Math.max(1, lvl);
  }

  function getMaxCount(type) {
    var d = def(type);
    if (!d || !d.maxCount || d.maxCount.length === 0) return 0;
    var idx = getTownHallLevel() - 1;
    if (idx < 0) idx = 0;
    if (idx >= d.maxCount.length) idx = d.maxCount.length - 1;
    return d.maxCount[idx];
  }

  // Number of busy builders = buildings currently constructing.
  // Walls never construct, but exclude them defensively anyway.
  function busyBuilders() {
    if (!game || !game.buildings) return 0;
    var n = 0;
    for (var i = 0; i < game.buildings.length; i++) {
      var b = game.buildings[i];
      if (b.constructing === true && !isWallType(b.type)) n++;
    }
    return n;
  }

  /* ------------------------------------------------------------------ */
  /* placement / move sessions                                           */
  /* ------------------------------------------------------------------ */

  function startPlacement(type) {
    if (!game) return fail('invalid');
    var d = def(type);
    if (!d) return fail('invalid');
    if (getCount(type) >= getMaxCount(type)) return fail('count');
    var entry = levelEntry(type, 1);
    if (!entry) return fail('invalid');
    if (!canAffordEntry(entry)) return fail('cost');
    if (!isWallType(type) && busyBuilders() >= CONFIG.MAX_BUILDERS) return fail('builders');

    var size = d.size;
    var start = Math.floor((CONFIG.GRID_SIZE - size) / 2);
    session = {
      type: type,
      level: 1,
      x: start,
      y: start,
      size: size,
      valid: isAreaFree(start, start, size, null),
      movingId: null
    };
    return ok();
  }

  function startMove(buildingId) {
    if (!game) return fail('invalid');
    var b = findById(buildingId);
    if (!b) return fail('invalid');
    var size = sizeOf(b.type);
    session = {
      type: b.type,
      level: b.level,
      x: b.x,
      y: b.y,
      size: size,
      valid: isAreaFree(b.x, b.y, size, b.id),
      movingId: b.id
    };
    return ok();
  }

  function moveGhost(gx, gy) {
    if (!session) return;
    if (typeof gx !== 'number' || typeof gy !== 'number' || !isFinite(gx) || !isFinite(gy)) return;
    var max = CONFIG.GRID_SIZE - session.size;
    var x = Math.floor(gx);
    var y = Math.floor(gy);
    if (x < 0) x = 0;
    if (y < 0) y = 0;
    if (x > max) x = max;
    if (y > max) y = max;
    session.x = x;
    session.y = y;
    session.valid = isAreaFree(x, y, session.size, session.movingId);
  }

  function getPlacement() {
    return session;
  }

  function confirmPlacement() {
    if (!session || !game) return fail('invalid');
    var s = session;

    // Revalidate the area (session stays open on failure so the player can retry).
    if (!isAreaFree(s.x, s.y, s.size, s.movingId)) return fail('occupied');

    /* -------- move an existing building (free, no builder) -------- */
    if (s.movingId !== null && s.movingId !== undefined) {
      var moved = findById(s.movingId);
      if (!moved) { session = null; return fail('invalid'); }
      moved.x = s.x;
      moved.y = s.y;
      session = null;
      rebuildOccupancy();
      return ok();
    }

    /* -------- buy + place a new building -------- */
    if (getCount(s.type) >= getMaxCount(s.type)) return fail('count');
    var entry = levelEntry(s.type, 1);
    if (!entry) return fail('invalid');
    if (!canAffordEntry(entry)) return fail('cost');
    var wall = isWallType(s.type);
    if (!wall && busyBuilders() >= CONFIG.MAX_BUILDERS) return fail('builders');

    if (!spendEntry(entry)) return fail('cost');

    var nb = {
      id: game.nextId++,
      type: s.type,
      level: 0,
      x: s.x,
      y: s.y,
      constructing: false,
      constructionKind: null,
      pendingLevel: 0,
      buildRemainingMs: 0,
      buildTotalMs: 0,
      stored: 0
    };
    var timeMs = Math.max(0, (entry.buildTimeSec || 0) * 1000);
    if (timeMs <= 0) {
      // Walls (buildTimeSec 0): complete instantly, never construct,
      // never occupy a builder.
      nb.level = 1;
    } else {
      nb.constructing = true;
      nb.constructionKind = 'build';
      nb.pendingLevel = 1;
      nb.buildRemainingMs = timeMs;
      nb.buildTotalMs = timeMs;
    }
    game.buildings.push(nb);
    session = null;
    rebuildOccupancy();
    return ok();
  }

  function cancelPlacement() {
    session = null;
  }

  /* ------------------------------------------------------------------ */
  /* upgrades                                                            */
  /* ------------------------------------------------------------------ */

  function canUpgrade(buildingId) {
    if (!game) return fail('invalid');
    var b = findById(buildingId);
    if (!b) return fail('invalid');
    var d = def(b.type);
    if (!d) return fail('invalid');
    if (b.level >= maxLevelOf(b.type)) return fail('maxlevel');
    if (b.constructing) return fail('constructing');
    if (!isWallType(b.type) && busyBuilders() >= CONFIG.MAX_BUILDERS) return fail('builders');
    var entry = levelEntry(b.type, b.level + 1);
    if (!entry) return fail('maxlevel');
    if (!canAffordEntry(entry)) return fail('cost');
    return ok();
  }

  function upgrade(buildingId) {
    var check = canUpgrade(buildingId);
    if (!check.ok) return check;
    var b = findById(buildingId);
    if (!b) return fail('invalid');
    var entry = levelEntry(b.type, b.level + 1);
    if (!entry) return fail('maxlevel');
    if (!spendEntry(entry)) return fail('cost');

    var timeMs = Math.max(0, (entry.buildTimeSec || 0) * 1000);
    if (timeMs <= 0) {
      // Walls: upgrade applies instantly, no builder, no construction state.
      b.level = b.level + 1;
    } else {
      b.constructing = true;
      b.constructionKind = 'upgrade';
      b.pendingLevel = b.level + 1;
      b.buildRemainingMs = timeMs;
      b.buildTotalMs = timeMs;
    }
    return ok();
  }

  /* ------------------------------------------------------------------ */
  /* construction timers                                                 */
  /* ------------------------------------------------------------------ */

  function finishConstruction(building) {
    if (!building) return;
    if (building.pendingLevel > 0) building.level = building.pendingLevel;
    building.constructing = false;
    building.constructionKind = null;
    building.pendingLevel = 0;
    building.buildRemainingMs = 0;
    building.buildTotalMs = 0;
  }

  // Advance all running constructions by dtMs. Returns true if anything
  // completed (main saves + refreshes UI on true).
  function tick(dtMs) {
    if (!game || !game.buildings) return false;
    if (typeof dtMs !== 'number' || !(dtMs > 0)) return false;
    var completed = false;
    for (var i = 0; i < game.buildings.length; i++) {
      var b = game.buildings[i];
      if (!b.constructing) continue;
      b.buildRemainingMs -= dtMs;
      if (b.buildRemainingMs <= 0) {
        finishConstruction(b);
        completed = true;
      }
    }
    return completed;
  }

  function catchUp(elapsedMs) {
    return tick(elapsedMs);
  }

  /* ------------------------------------------------------------------ */
  /* init                                                                */
  /* ------------------------------------------------------------------ */

  function init() {
    session = null;
    rebuildOccupancy();
  }

  /* ------------------------------------------------------------------ */
  /* public API                                                          */
  /* ------------------------------------------------------------------ */

  return {
    init: init,
    rebuildOccupancy: rebuildOccupancy,
    isAreaFree: isAreaFree,
    canPlaceAt: isAreaFree, // alias, kept for readability
    getAt: getAt,
    getCount: getCount,
    getMaxCount: getMaxCount,
    getTownHallLevel: getTownHallLevel,
    busyBuilders: busyBuilders,
    startPlacement: startPlacement,
    startMove: startMove,
    moveGhost: moveGhost,
    getPlacement: getPlacement,
    confirmPlacement: confirmPlacement,
    cancelPlacement: cancelPlacement,
    canUpgrade: canUpgrade,
    upgrade: upgrade,
    finishConstruction: finishConstruction,
    tick: tick,
    catchUp: catchUp,

    // Convenience aliases (additive; not part of the binding contract).
    getByType: getByType,
    thLevel: getTownHallLevel,
    countByType: getCount,
    maxAllowed: getMaxCount
  };
})();
