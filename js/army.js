/* Clash Lite — js/army.js
 * Global: Army (troop training queue + camp housing).
 * See ARCHITECTURE.md section 5.6.
 * May read/write: CONFIG, game; may call Economy.canAfford/spend/gain.
 * Never touches DOM / Render / Iso.
 *
 * Housing is reserved for the WHOLE queue at enqueue time (canTrain checks
 * used + queued + new housing against capacity), so a finishing troop always
 * fits — no pause logic. trainTimeMult is read from the barracks' CURRENT
 * completed level at enqueue time and baked into the entry's totalMs.
 * Only the HEAD queue entry counts down; leftover time rolls into the next.
 */

var Army = (function () {

  /* ------------------------------------------------------------------ */
  /* result helpers                                                      */
  /* ------------------------------------------------------------------ */

  function ok() { return { ok: true, reason: null }; }
  function fail(reason) { return { ok: false, reason: reason }; }

  /* ------------------------------------------------------------------ */
  /* lookup helpers                                                      */
  /* ------------------------------------------------------------------ */

  function troopDef(type) {
    if (typeof type !== 'string') return null;
    return CONFIG.troops[type] || null;
  }

  // Highest COMPLETED barracks level (0 = none usable; level-0 barracks
  // still under initial construction don't count; an upgrading barracks
  // counts at its current level).
  function barracksLevel() {
    if (!game || !game.buildings) return 0;
    var lvl = 0;
    for (var i = 0; i < game.buildings.length; i++) {
      var b = game.buildings[i];
      if (b.type === 'barracks' && b.level > lvl) lvl = b.level;
    }
    return lvl;
  }

  function trainTimeMultAt(level) {
    var d = CONFIG.buildings.barracks;
    if (!d || !d.levels || level < 1 || level > d.levels.length) return 1;
    var entry = d.levels[level - 1];
    return (entry && typeof entry.trainTimeMult === 'number') ? entry.trainTimeMult : 1;
  }

  /* ------------------------------------------------------------------ */
  /* capacity / housing                                                  */
  /* ------------------------------------------------------------------ */

  // Sum of troopCapacity of all army camps with level >= 1 (a camp being
  // upgraded counts at its current level; level 0 contributes nothing).
  function getCapacity() {
    if (!game || !game.buildings) return 0;
    var d = CONFIG.buildings.armycamp;
    if (!d || !d.levels) return 0;
    var total = 0;
    for (var i = 0; i < game.buildings.length; i++) {
      var b = game.buildings[i];
      if (b.type !== 'armycamp' || b.level < 1) continue;
      var entry = d.levels[Math.min(b.level, d.levels.length) - 1];
      if (entry) total += entry.troopCapacity || 0;
    }
    return total;
  }

  // Housing used by troops already in the army.
  function getUsedHousing() {
    if (!game || !game.army) return 0;
    var total = 0;
    for (var t in CONFIG.troops) {
      if (!Object.prototype.hasOwnProperty.call(CONFIG.troops, t)) continue;
      var n = game.army[t] || 0;
      total += n * (CONFIG.troops[t].housing || 0);
    }
    return total;
  }

  // Housing reserved by everything still in the training queue.
  function getQueuedHousing() {
    if (!game || !game.trainingQueue) return 0;
    var total = 0;
    for (var i = 0; i < game.trainingQueue.length; i++) {
      var d = troopDef(game.trainingQueue[i].type);
      if (d) total += d.housing || 0;
    }
    return total;
  }

  function getQueue() {
    return (game && game.trainingQueue) ? game.trainingQueue : [];
  }

  function totalTroops() {
    if (!game || !game.army) return 0;
    var total = 0;
    for (var t in game.army) {
      if (Object.prototype.hasOwnProperty.call(game.army, t)) total += game.army[t] || 0;
    }
    return total;
  }

  /* ------------------------------------------------------------------ */
  /* training                                                            */
  /* ------------------------------------------------------------------ */

  function canTrain(type) {
    if (!game) return fail('invalid');
    var d = troopDef(type);
    if (!d) return fail('invalid');
    if (barracksLevel() < 1) return fail('no-barracks');
    if (typeof Economy === 'undefined' || !Economy.canAfford ||
        !Economy.canAfford(d.cost, d.currency || 'elixir')) return fail('cost');
    if (getUsedHousing() + getQueuedHousing() + (d.housing || 0) > getCapacity()) return fail('capacity');
    if (game.trainingQueue.length >= CONFIG.army.maxQueue) return fail('queue');
    return ok();
  }

  function train(type) {
    var check = canTrain(type);
    if (!check.ok) return check;
    var d = troopDef(type);
    if (typeof Economy === 'undefined' || !Economy.spend ||
        !Economy.spend(d.cost, d.currency || 'elixir')) return fail('cost');

    var mult = trainTimeMultAt(barracksLevel());
    var totalMs = Math.max(1, Math.round((d.trainTimeSec || 0) * 1000 * mult));
    game.trainingQueue.push({
      id: game.nextId++,
      type: type,
      remainingMs: totalMs,
      totalMs: totalMs
    });
    return ok();
  }

  // Remove a queue entry (any position, even a partially-trained head) and
  // refund the FULL cost (capped by storage via Economy.gain).
  function cancelTrain(entryId) {
    if (!game || !game.trainingQueue) return fail('invalid');
    for (var i = 0; i < game.trainingQueue.length; i++) {
      var entry = game.trainingQueue[i];
      if (entry.id !== entryId) continue;
      game.trainingQueue.splice(i, 1);
      var d = troopDef(entry.type);
      if (d && typeof Economy !== 'undefined' && Economy.gain) {
        Economy.gain(d.cost, d.currency || 'elixir');
      }
      return ok();
    }
    return fail('invalid');
  }

  /* ------------------------------------------------------------------ */
  /* queue advancement (tick + offline catch-up share the same logic)    */
  /* ------------------------------------------------------------------ */

  // Only the head entry counts down; when it finishes, its leftover time
  // rolls into the next head (so catchUp completes as many as are due).
  // Returns true if any troop finished.
  function advance(dtMs) {
    if (!game || !game.trainingQueue || !game.army) return false;
    if (typeof dtMs !== 'number' || !(dtMs > 0)) return false;
    var finished = false;
    var carry = dtMs;
    while (game.trainingQueue.length > 0) {
      var head = game.trainingQueue[0];
      if (head.remainingMs > carry) {
        head.remainingMs -= carry;
        break;
      }
      carry -= head.remainingMs;
      game.trainingQueue.shift();
      if (typeof game.army[head.type] !== 'number') game.army[head.type] = 0;
      game.army[head.type] += 1;
      finished = true;
    }
    return finished;
  }

  function tick(dtMs) {
    return advance(dtMs);
  }

  function catchUp(elapsedMs) {
    return advance(elapsedMs);
  }

  /* ------------------------------------------------------------------ */
  /* public API                                                          */
  /* ------------------------------------------------------------------ */

  return {
    init: function () { /* no-op reset hook (main calls once at boot) */ },
    getCapacity: getCapacity,
    getUsedHousing: getUsedHousing,
    getQueuedHousing: getQueuedHousing,
    getQueue: getQueue,
    canTrain: canTrain,
    train: train,
    cancelTrain: cancelTrain,
    tick: tick,
    catchUp: catchUp,

    // Convenience (additive; not part of the binding contract).
    totalTroops: totalTroops
  };
})();
