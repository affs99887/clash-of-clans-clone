/* Clash Lite — js/combat.js
 * Global: Combat.
 * Pure battle simulation over a BattleState (see ARCHITECTURE.md 3.4-3.7, 5.7).
 * Reads CONFIG, uses game.nextId for entity ids, calls Render effect helpers (guarded).
 * Never touches DOM/UI/Iso. No top-level side effects.
 */

var Combat = (function () {

  /* ------------------------------------------------------------------ */
  /* constants / helpers                                                  */
  /* ------------------------------------------------------------------ */

  var STUCK_RETARGET_MS = 400;   // stuck this long -> attack the blocking wall
  var RANGE_SLACK = 0.15;        // attack-range tolerance (tiles)
  var EPS = 1e-6;

  var PREFERENCE_SETS = {
    resource: { goldmine: 1, elixircollector: 1, goldstorage: 1, elixirstorage: 1 },
    defense:  { cannon: 1, archertower: 1, mortar: 1 },
    wall:     { wall: 1 }
    // 'any' handled specially (any non-wall)
  };

  var DEFENSE_TYPES = { cannon: 1, archertower: 1, mortar: 1 };

  // wall occupancy: gridWalls[ty*40+tx] = alive wall BattleBuilding or null.
  // Rebuilt at the start of every Combat.tick, cleared per-cell on wall death
  // so troops later in the same tick see the opening immediately.
  var gridWalls = null;

  function nextId() {
    if (typeof game !== 'undefined' && game) return game.nextId++;
    return Math.floor(Math.random() * 1e9); // defensive fallback, never expected
  }

  function levelObj(b) {
    var def = CONFIG.buildings[b.type];
    if (!def) return null;
    var idx = Math.max(1, Math.min(b.level, def.levels.length)) - 1;
    return def.levels[idx];
  }

  function centerOf(b) {
    return { x: b.x + b.size / 2, y: b.y + b.size / 2 };
  }

  // Distance from point to the nearest edge of a building's footprint rect
  // (rect spans [b.x, b.x+size] x [b.y, b.y+size] in continuous grid coords).
  // 0 when the point is inside the rect.
  function distToRect(px, py, b) {
    var dx = 0, dy = 0;
    if (px < b.x) dx = b.x - px;
    else if (px > b.x + b.size) dx = px - (b.x + b.size);
    if (py < b.y) dy = b.y - py;
    else if (py > b.y + b.size) dy = py - (b.y + b.size);
    return Math.sqrt(dx * dx + dy * dy);
  }

  // Nearest point of the footprint rect to (px,py).
  function nearestRectPoint(px, py, b) {
    var nx = Math.max(b.x, Math.min(px, b.x + b.size));
    var ny = Math.max(b.y, Math.min(py, b.y + b.size));
    return { x: nx, y: ny };
  }

  function dist2(ax, ay, bx, by) {
    var dx = bx - ax, dy = by - ay;
    return dx * dx + dy * dy;
  }

  function findBuilding(battle, id) {
    if (id === null || id === undefined) return null;
    var arr = battle.buildings;
    for (var i = 0; i < arr.length; i++) {
      if (arr[i].id === id) return arr[i];
    }
    return null;
  }

  function findTroop(battle, id) {
    if (id === null || id === undefined) return null;
    var arr = battle.troops;
    for (var i = 0; i < arr.length; i++) {
      if (arr[i].id === id) return arr[i];
    }
    return null;
  }

  /* ---------- guarded Render effects ---------- */

  function fxBurst(gx, gy, color, count) {
    if (typeof Render !== 'undefined' && Render && Render.addParticleBurst) {
      Render.addParticleBurst(gx, gy, color, count);
    }
  }

  function fxText(gx, gy, text, color) {
    if (typeof Render !== 'undefined' && Render && Render.addFloatingText) {
      Render.addFloatingText(gx, gy, text, color);
    }
  }

  /* ------------------------------------------------------------------ */
  /* wall occupancy                                                       */
  /* ------------------------------------------------------------------ */

  function rebuildWallGrid(battle) {
    var n = CONFIG.GRID_SIZE;
    if (!gridWalls || gridWalls.length !== n * n) gridWalls = new Array(n * n);
    for (var i = 0; i < gridWalls.length; i++) gridWalls[i] = null;
    var arr = battle.buildings;
    for (var j = 0; j < arr.length; j++) {
      var b = arr[j];
      if (b.type !== 'wall' || b.destroyed) continue;
      for (var yy = b.y; yy < b.y + b.size; yy++) {
        for (var xx = b.x; xx < b.x + b.size; xx++) {
          if (xx >= 0 && yy >= 0 && xx < n && yy < n) gridWalls[yy * n + xx] = b;
        }
      }
    }
  }

  function wallAt(gx, gy) {
    var n = CONFIG.GRID_SIZE;
    var tx = Math.floor(gx), ty = Math.floor(gy);
    if (tx < 0 || ty < 0 || tx >= n || ty >= n || !gridWalls) return null;
    var w = gridWalls[ty * n + tx];
    return (w && !w.destroyed) ? w : null;
  }

  function clearWallFromGrid(b) {
    if (!gridWalls) return;
    var n = CONFIG.GRID_SIZE;
    for (var yy = b.y; yy < b.y + b.size; yy++) {
      for (var xx = b.x; xx < b.x + b.size; xx++) {
        if (xx >= 0 && yy >= 0 && xx < n && yy < n && gridWalls[yy * n + xx] === b) {
          gridWalls[yy * n + xx] = null;
        }
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* damage / death / destruction                                         */
  /* ------------------------------------------------------------------ */

  function damageTroop(troop, dmg) {
    if (!troop || troop.state === 'dead' || troop.hp <= 0) return;
    troop.hp -= dmg;
    if (troop.hp <= 0) {
      troop.hp = 0;
      troop.state = 'dead';
      fxBurst(troop.x, troop.y, '#e8e2d2', 10);
    }
  }

  function damageBuilding(battle, b, dmg) {
    if (!b || b.destroyed) return;
    b.hp -= dmg;
    if (b.hp > 0) return;

    b.hp = 0;
    b.destroyed = true;

    var c = centerOf(b);
    fxBurst(c.x, c.y, b.type === 'wall' ? '#b8a888' : '#c8b090', b.type === 'wall' ? 8 : 16);

    if (b.type === 'wall') {
      clearWallFromGrid(b); // stops blocking immediately
      return;
    }

    battle.destroyedWeight++;
    if (b.type === 'townhall') battle.thDestroyed = true;

    var lg = b.lootGold || 0;
    var le = b.lootElixir || 0;
    if (lg > 0) {
      battle.loot.gold += lg;
      fxText(c.x, c.y, '+' + Math.floor(lg), CONFIG.colors.gold);
    }
    if (le > 0) {
      battle.loot.elixir += le;
      fxText(c.x, c.y - 0.6, '+' + Math.floor(le), CONFIG.colors.elixir);
    }
  }

  /* ------------------------------------------------------------------ */
  /* projectiles                                                          */
  /* ------------------------------------------------------------------ */

  function spawnProjectile(battle, opts) {
    var p = {
      id: nextId(),
      kind: opts.kind,
      sx: opts.sx, sy: opts.sy,
      tx: opts.tx, ty: opts.ty,
      x: opts.sx, y: opts.sy,
      progress: 0,
      speed: opts.speed,
      damage: opts.damage,
      splashRadius: opts.splashRadius || 0,
      targetTroopId: (opts.targetTroopId !== undefined) ? opts.targetTroopId : null,
      targetBuildingId: (opts.targetBuildingId !== undefined) ? opts.targetBuildingId : null
    };
    battle.projectiles.push(p);
    return p;
  }

  function tickProjectiles(battle, dtMs) {
    var dtSec = dtMs / 1000;
    var arr = battle.projectiles;
    for (var i = 0; i < arr.length; i++) {
      var p = arr[i];
      if (p.progress >= 1) continue; // already spent, awaiting cleanup

      // Homing shots (defense cannon/arrow at a troop) track the live target;
      // mortar shells never re-aim; troop arrows aim at a fixed building point.
      if (p.kind !== 'mortar' && p.targetTroopId !== null) {
        var tt = findTroop(battle, p.targetTroopId);
        if (tt && tt.state !== 'dead' && tt.hp > 0) {
          p.tx = tt.x;
          p.ty = tt.y;
        }
      }

      var dx = p.tx - p.sx, dy = p.ty - p.sy;
      var dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < EPS) {
        p.progress = 1;
      } else {
        p.progress += (p.speed * dtSec) / dist;
      }
      if (p.progress >= 1) {
        p.progress = 1;
        p.x = p.tx;
        p.y = p.ty;
        impactProjectile(battle, p);
      } else {
        p.x = p.sx + dx * p.progress;
        p.y = p.sy + dy * p.progress;
      }
    }
  }

  function impactProjectile(battle, p) {
    if (p.splashRadius > 0) {
      // Area damage to every troop within the splash radius of the landing point.
      var r2 = p.splashRadius * p.splashRadius;
      var troops = battle.troops;
      for (var i = 0; i < troops.length; i++) {
        var t = troops[i];
        if (t.state === 'dead' || t.hp <= 0) continue;
        if (dist2(t.x, t.y, p.tx, p.ty) <= r2) damageTroop(t, p.damage);
      }
      fxBurst(p.tx, p.ty, '#e07840', 12);
      return;
    }
    if (p.targetTroopId !== null) {
      var troop = findTroop(battle, p.targetTroopId);
      if (troop && troop.state !== 'dead' && troop.hp > 0) damageTroop(troop, p.damage);
      // else: target died mid-flight, shot fizzles
      return;
    }
    if (p.targetBuildingId !== null) {
      var b = findBuilding(battle, p.targetBuildingId);
      if (b && !b.destroyed) damageBuilding(battle, b, p.damage);
    }
  }

  /* ------------------------------------------------------------------ */
  /* troop AI                                                             */
  /* ------------------------------------------------------------------ */

  function acquireTarget(battle, troop, cfg) {
    var pref = cfg.targetPreference || 'any';
    var best = pickNearest(battle, troop, pref);
    if (!best && pref !== 'any') best = pickNearest(battle, troop, 'any');
    troop.targetId = best ? best.id : null;
    return best;
  }

  function pickNearest(battle, troop, pref) {
    var set = PREFERENCE_SETS[pref] || null; // null => 'any' (non-wall)
    var best = null, bestD = Infinity;
    var arr = battle.buildings;
    for (var i = 0; i < arr.length; i++) {
      var b = arr[i];
      if (b.destroyed) continue;
      if (set) {
        if (!set[b.type]) continue;
      } else {
        if (b.type === 'wall') continue;
      }
      var d = distToRect(troop.x, troop.y, b);
      if (d < bestD) { bestD = d; best = b; }
    }
    return best;
  }

  function explodeWallBreaker(battle, troop, cfg) {
    var bx = troop.x, by = troop.y;
    troop.hp = 0;
    troop.state = 'dead';
    fxBurst(bx, by, '#f0a030', 18);
    var arr = battle.buildings;
    for (var i = 0; i < arr.length; i++) {
      var b = arr[i];
      if (b.destroyed) continue;
      if (distToRect(bx, by, b) <= cfg.explodeSplash) {
        var mult = (b.type === 'wall') ? cfg.wallDamageMult : 1;
        damageBuilding(battle, b, cfg.explodeDamage * mult);
      }
    }
  }

  function troopAttack(battle, troop, target, cfg) {
    var c = centerOf(target);
    troop.facing = Math.atan2(c.y - troop.y, c.x - troop.x);
    troop.state = 'attacking';

    if (cfg.isWallBreaker) {
      explodeWallBreaker(battle, troop, cfg);
      return;
    }

    if (troop.cooldownMs > 0) return;
    var dmg = cfg.dps * cfg.attackSpeedSec;
    if (cfg.projectile === 'arrow') {
      spawnProjectile(battle, {
        kind: 'arrow',
        sx: troop.x, sy: troop.y,
        tx: c.x, ty: c.y,
        speed: cfg.projectileSpeed || 12,
        damage: dmg,
        splashRadius: 0,
        targetTroopId: null,
        targetBuildingId: target.id
      });
    } else {
      damageBuilding(battle, target, dmg);
    }
    troop.cooldownMs = cfg.attackSpeedSec * 1000;
  }

  // One movement step with wall blocking + axis-slide. Returns true if the
  // troop made real progress toward the goal (resets stuckMs).
  function troopMove(troop, goalX, goalY, step) {
    var dx = goalX - troop.x, dy = goalY - troop.y;
    var dist = Math.sqrt(dx * dx + dy * dy);
    if (dist < EPS) return false;
    if (step > dist) step = dist;

    var nx = troop.x + (dx / dist) * step;
    var ny = troop.y + (dy / dist) * step;

    // Candidate list: direct, then axis slides (full step along one axis).
    var candidates = [{ x: nx, y: ny }];
    if (Math.abs(dx) > EPS) candidates.push({ x: troop.x + (dx > 0 ? step : -step), y: troop.y });
    if (Math.abs(dy) > EPS) candidates.push({ x: troop.x, y: troop.y + (dy > 0 ? step : -step) });
    // When heading is nearly axis-aligned, allow a perpendicular sidestep too.
    if (Math.abs(dy) <= EPS) {
      candidates.push({ x: troop.x, y: troop.y + step });
      candidates.push({ x: troop.x, y: troop.y - step });
    }
    if (Math.abs(dx) <= EPS) {
      candidates.push({ x: troop.x + step, y: troop.y });
      candidates.push({ x: troop.x - step, y: troop.y });
    }

    var curD = dist;
    for (var i = 0; i < candidates.length; i++) {
      var cnd = candidates[i];
      var cx = Math.max(0.2, Math.min(CONFIG.GRID_SIZE - 0.2, cnd.x));
      var cy = Math.max(0.2, Math.min(CONFIG.GRID_SIZE - 0.2, cnd.y));
      if (wallAt(cx, cy)) continue; // may not enter an alive wall tile
      var nd = Math.sqrt(dist2(cx, cy, goalX, goalY));
      if (nd < curD - EPS) {
        troop.facing = Math.atan2(cy - troop.y, cx - troop.x);
        troop.x = cx;
        troop.y = cy;
        return true;
      }
    }
    return false;
  }

  // Wall blocking the direct route right now (for the stuck fallback).
  function findBlockingWall(troop, goalX, goalY) {
    var dx = goalX - troop.x, dy = goalY - troop.y;
    var dist = Math.sqrt(dx * dx + dy * dy);
    if (dist < EPS) return null;
    // Probe a few points ahead along the direct line.
    for (var f = 0.35; f <= 1.45; f += 0.35) {
      var w = wallAt(troop.x + (dx / dist) * f, troop.y + (dy / dist) * f);
      if (w) return w;
    }
    // Otherwise the nearest alive wall within 2 tiles.
    var best = null, bestD = 2;
    if (gridWalls) {
      var n = CONFIG.GRID_SIZE;
      var tx0 = Math.max(0, Math.floor(troop.x) - 2), tx1 = Math.min(n - 1, Math.floor(troop.x) + 2);
      var ty0 = Math.max(0, Math.floor(troop.y) - 2), ty1 = Math.min(n - 1, Math.floor(troop.y) + 2);
      for (var ty = ty0; ty <= ty1; ty++) {
        for (var tx = tx0; tx <= tx1; tx++) {
          var wb = gridWalls[ty * n + tx];
          if (!wb || wb.destroyed) continue;
          var d = distToRect(troop.x, troop.y, wb);
          if (d < bestD) { bestD = d; best = wb; }
        }
      }
    }
    return best;
  }

  function tickTroop(battle, troop, dtMs) {
    if (troop.state === 'dead' || troop.hp <= 0) return;
    var cfg = CONFIG.troops[troop.type];
    if (!cfg) return;
    var dtSec = dtMs / 1000;

    if (troop.cooldownMs > 0) troop.cooldownMs = Math.max(0, troop.cooldownMs - dtMs);

    // --- acquire ---
    var target = findBuilding(battle, troop.targetId);
    if (!target || target.destroyed) {
      troop.stuckMs = 0;
      target = acquireTarget(battle, troop, cfg);
    }
    if (!target) {
      troop.state = 'idle';
      return;
    }

    // --- in range? attack ---
    var d = distToRect(troop.x, troop.y, target);
    if (d <= cfg.range + RANGE_SLACK) {
      troop.stuckMs = 0;
      troopAttack(battle, troop, target, cfg);
      return;
    }

    // --- move toward the nearest point of the target footprint ---
    var goal = nearestRectPoint(troop.x, troop.y, target);
    var moved = troopMove(troop, goal.x, goal.y, cfg.speed * dtSec);
    if (moved) {
      troop.state = 'moving';
      troop.walkPhase += cfg.speed * dtSec * 1.6;
      troop.stuckMs = 0;
    } else {
      troop.stuckMs += dtMs;
      if (troop.stuckMs > STUCK_RETARGET_MS) {
        var wall = findBlockingWall(troop, goal.x, goal.y);
        if (wall && wall.id !== troop.targetId) {
          troop.targetId = wall.id; // chew through the blocking wall
          troop.stuckMs = 0;
        } else if (!wall) {
          // Not actually wall-blocked (pinned by geometry) — re-acquire.
          troop.targetId = null;
          troop.stuckMs = 0;
        } else {
          troop.stuckMs = 0; // already targeting this wall; keep trying
        }
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* defense AI                                                           */
  /* ------------------------------------------------------------------ */

  function defenseTargetValid(battle, b, lv, troop) {
    if (!troop || troop.state === 'dead' || troop.hp <= 0) return false;
    var c = centerOf(b);
    var d = Math.sqrt(dist2(c.x, c.y, troop.x, troop.y));
    var minR = lv.minRange || 0;
    return d >= minR && d <= lv.range;
  }

  function acquireDefenseTarget(battle, b, lv) {
    var c = centerOf(b);
    var best = null, bestD = Infinity;
    var minR = lv.minRange || 0;
    var troops = battle.troops;
    for (var i = 0; i < troops.length; i++) {
      var t = troops[i];
      if (t.state === 'dead' || t.hp <= 0) continue;
      var d = Math.sqrt(dist2(c.x, c.y, t.x, t.y));
      if (d < minR || d > lv.range) continue;
      if (d < bestD) { bestD = d; best = t; }
    }
    return best;
  }

  function tickDefense(battle, b, dtMs) {
    if (b.destroyed || !DEFENSE_TYPES[b.type]) return;
    var lv = levelObj(b);
    if (!lv) return;

    b.cooldownMs -= dtMs;
    if (b.cooldownMs < 0) b.cooldownMs = 0;

    var target = findTroop(battle, b.targetId);
    if (!defenseTargetValid(battle, b, lv, target)) {
      target = acquireDefenseTarget(battle, b, lv);
      b.targetId = target ? target.id : null;
    }
    if (!target) return;

    var c = centerOf(b);
    b.facing = Math.atan2(target.y - c.y, target.x - c.x);

    if (b.cooldownMs > 0) return;

    var dmg = lv.dps * lv.attackSpeedSec;
    if (b.type === 'mortar') {
      spawnProjectile(battle, {
        kind: 'mortar',
        sx: c.x, sy: c.y,
        tx: target.x, ty: target.y,       // fixed landing point (non-homing)
        speed: lv.projectileSpeed,
        damage: dmg,
        splashRadius: lv.splashRadius || 0,
        targetTroopId: null,
        targetBuildingId: null
      });
    } else {
      spawnProjectile(battle, {
        kind: (b.type === 'cannon') ? 'cannon' : 'arrow',
        sx: c.x, sy: c.y,
        tx: target.x, ty: target.y,
        speed: lv.projectileSpeed,
        damage: dmg,
        splashRadius: 0,
        targetTroopId: target.id,          // homing
        targetBuildingId: null
      });
    }
    b.cooldownMs = lv.attackSpeedSec * 1000;
  }

  /* ------------------------------------------------------------------ */
  /* API                                                                  */
  /* ------------------------------------------------------------------ */

  var api = {

    tick: function (battle, dtMs) {
      if (!battle || !battle.buildings) return;
      if (typeof dtMs !== 'number' || !(dtMs > 0)) dtMs = CONFIG.battle.tickMs;

      rebuildWallGrid(battle);

      var i;

      // 1) troops: acquire -> move -> attack
      for (i = 0; i < battle.troops.length; i++) {
        tickTroop(battle, battle.troops[i], dtMs);
      }

      // 2) defenses: acquire -> fire
      for (i = 0; i < battle.buildings.length; i++) {
        tickDefense(battle, battle.buildings[i], dtMs);
      }

      // 3) projectiles: move -> impact
      tickProjectiles(battle, dtMs);

      // 4) cleanup: drop dead troops and spent projectiles
      var troops = battle.troops;
      for (i = troops.length - 1; i >= 0; i--) {
        if (troops[i].state === 'dead' || troops[i].hp <= 0) troops.splice(i, 1);
      }
      var projs = battle.projectiles;
      for (i = projs.length - 1; i >= 0; i--) {
        if (projs[i].progress >= 1) projs.splice(i, 1);
      }

      battle.tick++;
    },

    spawnTroop: function (battle, type, x, y) {
      if (!battle || !CONFIG.troops[type]) return null;
      var cfg = CONFIG.troops[type];
      var n = CONFIG.GRID_SIZE;
      var troop = {
        id: nextId(),
        type: type,
        x: Math.max(0.2, Math.min(n - 0.2, x)),
        y: Math.max(0.2, Math.min(n - 0.2, y)),
        hp: cfg.hp,
        maxHp: cfg.hp,
        state: 'idle',
        targetId: null,
        cooldownMs: 0,
        facing: 0,
        walkPhase: 0,
        stuckMs: 0
      };
      battle.troops.push(troop);
      return troop;
    }
  };

  return api;
})();
