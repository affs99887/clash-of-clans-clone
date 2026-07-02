/* Clash Lite — js/battle.js
 * Global: Battle.
 * Battle lifecycle + procedural enemy village generation (ARCHITECTURE.md 3.4, 3.5, 3.8, 5.8).
 * Calls Combat, Buildings (getTownHallLevel/cancelPlacement), Economy.gain, State.save,
 * Render.clearEffects (guarded). Never touches DOM/UI.
 */

var Battle = (function () {

  /* ------------------------------------------------------------------ */
  /* helpers                                                              */
  /* ------------------------------------------------------------------ */

  function nextId() {
    if (typeof game !== 'undefined' && game) return game.nextId++;
    return Math.floor(Math.random() * 1e9); // defensive fallback
  }

  function troopTypes() {
    return Object.keys(CONFIG.troops);
  }

  function armyTotal() {
    if (!game || !game.army) return 0;
    var total = 0;
    var types = troopTypes();
    for (var i = 0; i < types.length; i++) total += game.army[types[i]] || 0;
    return total;
  }

  function deployedTotal(battle) {
    var total = 0;
    for (var k in battle.deployed) {
      if (battle.deployed.hasOwnProperty(k)) total += battle.deployed[k];
    }
    return total;
  }

  function randInt(lo, hi) { // inclusive
    return lo + Math.floor(Math.random() * (hi - lo + 1));
  }

  /* ------------------------------------------------------------------ */
  /* enemy generation                                                     */
  /* ------------------------------------------------------------------ */

  var INSIDE_TYPES = { cannon: 1, archertower: 1, mortar: 1, goldstorage: 1, elixirstorage: 1 };

  function makeBattleBuilding(type, level, x, y) {
    var def = CONFIG.buildings[type];
    if (!def) return null;
    var lvl = Math.max(1, Math.min(level, def.levels.length));
    var lv = def.levels[lvl - 1];
    return {
      id: nextId(),
      type: type,
      level: lvl,
      x: x, y: y,
      size: def.size,
      hp: lv.hp,
      maxHp: lv.hp,
      destroyed: false,
      cooldownMs: 0,
      targetId: null,
      facing: 0,
      lootGold: 0,
      lootElixir: 0
    };
  }

  function rectFree(occ, x, y, size) {
    var n = CONFIG.GRID_SIZE;
    if (x < 0 || y < 0 || x + size > n || y + size > n) return false;
    for (var ty = y; ty < y + size; ty++) {
      for (var tx = x; tx < x + size; tx++) {
        if (occ[ty * n + tx]) return false;
      }
    }
    return true;
  }

  function markRect(occ, x, y, size) {
    var n = CONFIG.GRID_SIZE;
    for (var ty = y; ty < y + size; ty++) {
      for (var tx = x; tx < x + size; tx++) {
        if (tx >= 0 && ty >= 0 && tx < n && ty < n) occ[ty * n + tx] = 1;
      }
    }
  }

  // Footprint intersects the closed ring square [C-r, C+r]^2 ?
  function intersectsRingSquare(x, y, size, c, r) {
    return !(x + size - 1 < c - r || x > c + r || y + size - 1 < c - r || y > c + r);
  }

  // Try random spots in [loX..hiX]x[loY..hiY] (with extra predicate), then a
  // wrap-around scan from a random offset. Returns {x,y} or null.
  function findSpot(occ, size, loX, hiX, loY, hiY, extraOk) {
    if (hiX < loX || hiY < loY) return null;
    var i, x, y;
    for (i = 0; i < 250; i++) {
      x = randInt(loX, hiX);
      y = randInt(loY, hiY);
      if (rectFree(occ, x, y, size) && (!extraOk || extraOk(x, y))) return { x: x, y: y };
    }
    var w = hiX - loX + 1, h = hiY - loY + 1, total = w * h;
    var start = Math.floor(Math.random() * total);
    for (i = 0; i < total; i++) {
      var idx = (start + i) % total;
      x = loX + (idx % w);
      y = loY + Math.floor(idx / w);
      if (rectFree(occ, x, y, size) && (!extraOk || extraOk(x, y))) return { x: x, y: y };
    }
    return null;
  }

  // Integer loot split for one currency: TH 30%, storages 55%, collectors 15%.
  // Missing groups fold into the Town Hall; remainder goes to the Town Hall.
  function distributeLoot(total, th, storages, collectors, field) {
    if (total <= 0) return;
    var i;
    var thShare = 0.30;
    var storShare = storages.length > 0 ? 0.55 : 0;
    var colShare = collectors.length > 0 ? 0.15 : 0;
    thShare = 1 - storShare - colShare;

    var assigned = 0;
    for (i = 0; i < storages.length; i++) {
      var sAmt = Math.floor(total * storShare / storages.length);
      storages[i][field] += sAmt;
      assigned += sAmt;
    }
    for (i = 0; i < collectors.length; i++) {
      var cAmt = Math.floor(total * colShare / collectors.length);
      collectors[i][field] += cAmt;
      assigned += cAmt;
    }
    th[field] += total - assigned; // TH share + all rounding remainder
  }

  function generateEnemy(thLevel) {
    var n = CONFIG.GRID_SIZE;
    var c = n / 2; // 20
    var lvl = Math.max(1, Math.min(5, Math.floor(thLevel) || 1));
    var gen = CONFIG.enemyVillages[String(lvl)];
    if (!gen) gen = CONFIG.enemyVillages['1'];

    var occ = new Array(n * n);
    for (var z = 0; z < occ.length; z++) occ[z] = 0;

    var buildings = [];
    var i, j, spec, spot;

    // --- Town Hall (4x4) dead center ---
    var thSize = CONFIG.buildings.townhall.size;
    var thX = c - Math.floor(thSize / 2);
    var th = makeBattleBuilding('townhall', gen.thLevel, thX, thX);
    markRect(occ, th.x, th.y, th.size);
    buildings.push(th);

    // --- split the building list into inside / outside groups ---
    var inside = [], outside = [];
    for (i = 0; i < gen.buildings.length; i++) {
      spec = gen.buildings[i];
      if (!CONFIG.buildings[spec.type]) continue;
      for (j = 0; j < spec.count; j++) {
        (INSIDE_TYPES[spec.type] ? inside : outside).push(spec);
      }
    }

    var r = gen.wallRingRadius;

    // --- defenses + storages strictly inside the ring ---
    for (i = 0; i < inside.length; i++) {
      spec = inside[i];
      var sz = CONFIG.buildings[spec.type].size;
      var lo = c - r + 1, hi = c + r - sz; // footprint chebyshev < r
      spot = findSpot(occ, sz, lo, hi, lo, hi, null);
      if (!spot) { // interior full — drop just outside instead (never fail)
        spot = findSpot(occ, sz, 3, n - 3 - sz, 3, n - 3 - sz, null);
      }
      if (!spot) continue;
      var bIn = makeBattleBuilding(spec.type, spec.level, spot.x, spot.y);
      markRect(occ, bIn.x, bIn.y, bIn.size);
      buildings.push(bIn);
    }

    // --- wall ring: square perimeter at radius r around center, skip occupied ---
    var wallLvl = gen.wallLevel;
    function addWall(tx, ty) {
      if (tx < 0 || ty < 0 || tx >= n || ty >= n) return;
      if (occ[ty * n + tx]) return;
      var w = makeBattleBuilding('wall', wallLvl, tx, ty);
      occ[ty * n + tx] = 1;
      buildings.push(w);
    }
    for (var t = c - r; t <= c + r; t++) {
      addWall(t, c - r);
      addWall(t, c + r);
    }
    for (var t2 = c - r + 1; t2 <= c + r - 1; t2++) {
      addWall(c - r, t2);
      addWall(c + r, t2);
    }

    // --- collectors / barracks / army camps outside the walls ---
    function outsideOk(x, y, size) {
      return !intersectsRingSquare(x, y, size, c, r);
    }
    for (i = 0; i < outside.length; i++) {
      spec = outside[i];
      var osz = CONFIG.buildings[spec.type].size;
      spot = findSpot(occ, osz, 3, n - 3 - osz, 3, n - 3 - osz, function (x, y) {
        return outsideOk(x, y, osz);
      });
      if (!spot) { // no room outside — anywhere free with a 1-tile edge margin
        spot = findSpot(occ, osz, 1, n - 1 - osz, 1, n - 1 - osz, null);
      }
      if (!spot) continue;
      var bOut = makeBattleBuilding(spec.type, spec.level, spot.x, spot.y);
      markRect(occ, bOut.x, bOut.y, bOut.size);
      buildings.push(bOut);
    }

    // --- bake loot onto TH / storages / collectors ---
    var lootGold = Math.floor((gen.storedGold || 0) * CONFIG.battle.lootFraction);
    var lootElixir = Math.floor((gen.storedElixir || 0) * CONFIG.battle.lootFraction);
    var goldStor = [], elixStor = [], goldCol = [], elixCol = [];
    for (i = 0; i < buildings.length; i++) {
      var b = buildings[i];
      if (b.type === 'goldstorage') goldStor.push(b);
      else if (b.type === 'elixirstorage') elixStor.push(b);
      else if (b.type === 'goldmine') goldCol.push(b);
      else if (b.type === 'elixircollector') elixCol.push(b);
    }
    distributeLoot(lootGold, th, goldStor, goldCol, 'lootGold');
    distributeLoot(lootElixir, th, elixStor, elixCol, 'lootElixir');

    return {
      buildings: buildings,
      lootAvailable: { gold: lootGold, elixir: lootElixir }
    };
  }

  /* ------------------------------------------------------------------ */
  /* battle state helpers                                                 */
  /* ------------------------------------------------------------------ */

  function computeNoDeploy(buildings) {
    var n = CONFIG.GRID_SIZE;
    var infl = CONFIG.battle.noDeployInflation;
    var map = new Array(n * n);
    for (var z = 0; z < map.length; z++) map[z] = 0;
    for (var i = 0; i < buildings.length; i++) {
      var b = buildings[i];
      var x0 = Math.max(0, b.x - infl);
      var y0 = Math.max(0, b.y - infl);
      var x1 = Math.min(n - 1, b.x + b.size - 1 + infl);
      var y1 = Math.min(n - 1, b.y + b.size - 1 + infl);
      for (var ty = y0; ty <= y1; ty++) {
        for (var tx = x0; tx <= x1; tx++) map[ty * n + tx] = 1;
      }
    }
    return map;
  }

  function computeStars(battle) {
    var pct = destructionPct(battle);
    var s = 0;
    if (pct >= 50) s++;
    if (battle.thDestroyed) s++;
    if (pct >= 100) s++;
    return s;
  }

  function destructionPct(battle) {
    if (!battle || battle.totalWeight <= 0) return 0;
    return Math.floor(battle.destroyedWeight / battle.totalWeight * 100);
  }

  /* ------------------------------------------------------------------ */
  /* API                                                                  */
  /* ------------------------------------------------------------------ */

  var api = {

    start: function () {
      if (!game || game.mode !== 'village' || game.battle) {
        return { ok: false, reason: 'mode' };
      }
      if (armyTotal() <= 0) {
        return { ok: false, reason: 'no-army' };
      }

      var thLevel = 1;
      if (typeof Buildings !== 'undefined' && Buildings && Buildings.getTownHallLevel) {
        thLevel = Buildings.getTownHallLevel() || 1;
      }
      thLevel = Math.max(1, Math.min(5, thLevel));

      var gen = generateEnemy(thLevel);

      var totalWeight = 0;
      for (var i = 0; i < gen.buildings.length; i++) {
        if (gen.buildings[i].type !== 'wall') totalWeight++;
      }

      var deployed = {};
      var types = troopTypes();
      for (var k = 0; k < types.length; k++) deployed[types[k]] = 0;

      game.battle = {
        enemyTH: thLevel,
        timeLeftMs: CONFIG.battle.durationSec * 1000,
        tick: 0,
        buildings: gen.buildings,
        troops: [],
        projectiles: [],
        noDeploy: computeNoDeploy(gen.buildings),
        deployed: deployed,
        totalWeight: totalWeight,
        destroyedWeight: 0,
        thDestroyed: false,
        stars: 0,
        loot: { gold: 0, elixir: 0 },
        lootAvailable: gen.lootAvailable,
        ended: false,
        result: null,
        resultShown: false
      };

      game.mode = 'battle';
      game.selectedId = null;

      if (typeof Buildings !== 'undefined' && Buildings && Buildings.cancelPlacement) {
        Buildings.cancelPlacement();
      }
      if (typeof Render !== 'undefined' && Render && Render.clearEffects) {
        Render.clearEffects();
      }

      return { ok: true, reason: null };
    },

    generateEnemy: generateEnemy,

    canDeployAt: function (gx, gy) {
      if (!game || !game.battle) return false;
      var n = CONFIG.GRID_SIZE;
      var tx = Math.floor(gx), ty = Math.floor(gy);
      if (tx < 0 || ty < 0 || tx >= n || ty >= n) return false;
      return game.battle.noDeploy[ty * n + tx] === 0;
    },

    deploy: function (gx, gy, type) {
      var battle = game ? game.battle : null;
      if (!battle || battle.ended || game.mode !== 'battle') {
        return { ok: false, reason: 'mode' };
      }
      if (!CONFIG.troops[type]) {
        return { ok: false, reason: 'invalid' };
      }
      if (!game.army[type] || game.army[type] <= 0) {
        return { ok: false, reason: 'no-troops' };
      }
      if (!api.canDeployAt(gx, gy)) {
        return { ok: false, reason: 'no-deploy' };
      }

      game.army[type]--;            // consumed permanently
      battle.deployed[type]++;
      if (typeof Combat !== 'undefined' && Combat && Combat.spawnTroop) {
        Combat.spawnTroop(battle, type, gx, gy);
      }
      return { ok: true, reason: null };
    },

    tick: function (dtMs) {
      var battle = game ? game.battle : null;
      if (!battle || battle.ended) return;
      if (typeof dtMs !== 'number' || !(dtMs > 0)) dtMs = CONFIG.battle.tickMs;

      battle.timeLeftMs -= dtMs;
      if (battle.timeLeftMs < 0) battle.timeLeftMs = 0;

      if (typeof Combat !== 'undefined' && Combat && Combat.tick) {
        Combat.tick(battle, dtMs);
      }

      battle.stars = computeStars(battle);

      var pct = destructionPct(battle);
      var outOfTroops = battle.troops.length === 0 &&
                        armyTotal() === 0 &&
                        deployedTotal(battle) > 0;

      if (battle.timeLeftMs <= 0 || pct >= 100 || outOfTroops) {
        battle.ended = true;
        battle.result = battle.stars > 0 ? 'victory' : 'defeat';
      }
    },

    getDestructionPct: function () {
      return destructionPct(game ? game.battle : null);
    },

    getStars: function () {
      var battle = game ? game.battle : null;
      return battle ? battle.stars : 0;
    },

    endEarly: function () {
      var battle = game ? game.battle : null;
      if (!battle || battle.ended) return;
      battle.stars = computeStars(battle);
      battle.ended = true;
      battle.result = battle.stars > 0 ? 'victory' : 'defeat';
    },

    getSummary: function () {
      var battle = game ? game.battle : null;
      if (!battle) return null;
      var stars = battle.stars;
      var result = battle.result || (stars > 0 ? 'victory' : 'defeat');
      var trophyDelta = (result === 'victory')
        ? CONFIG.battle.trophyWinBase + CONFIG.battle.trophyPerStar * stars
        : -CONFIG.battle.trophyLoss;
      var usedMs = CONFIG.battle.durationSec * 1000 - battle.timeLeftMs;
      if (usedMs < 0) usedMs = 0;
      return {
        result: result,
        stars: stars,
        destructionPct: destructionPct(battle),
        loot: {
          gold: Math.floor(battle.loot.gold),
          elixir: Math.floor(battle.loot.elixir)
        },
        trophyDelta: trophyDelta,
        timeUsedSec: Math.min(CONFIG.battle.durationSec, Math.round(usedMs / 1000))
      };
    },

    finish: function () {
      if (!game || !game.battle) return null;
      var summary = api.getSummary();

      if (typeof Economy !== 'undefined' && Economy && Economy.gain) {
        Economy.gain(summary.loot.gold, 'gold');      // capped by storage inside gain
        Economy.gain(summary.loot.elixir, 'elixir');
      }
      game.trophies = Math.max(0, game.trophies + summary.trophyDelta);

      game.battle = null;
      game.mode = 'village';

      if (typeof State !== 'undefined' && State && State.save) State.save();
      if (typeof Render !== 'undefined' && Render && Render.clearEffects) {
        Render.clearEffects();
      }
      return summary;
    }
  };

  return api;
})();
