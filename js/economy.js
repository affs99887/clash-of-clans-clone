/* Clash Lite — js/economy.js
 * Global: Economy (resources, storage caps, collector production).
 * See ARCHITECTURE.md section 5.5.
 * May read/write: CONFIG, game. Never touches DOM / Render / Iso.
 *
 * Accrual model: each collector building carries its own `stored` float
 * (persisted on the Building). tick(dtMs)/catchUp(elapsedMs) advance it by
 * productionPerSec * dt, clamped to the collector's per-level storedCapacity.
 * There is no wall-clock bookkeeping — offline time arrives as elapsedMs from
 * main.js (derived from State.lastSavedAt), matching the countdown-ms model.
 *
 * collect() returns { amount, currency } — the CALLER (main/UI) shows the
 * "+N" floating text via Render.addFloatingText (per the call matrix, Economy
 * itself never calls Render).
 */

var Economy = (function () {

  /* ------------------------------------------------------------------ */
  /* helpers                                                             */
  /* ------------------------------------------------------------------ */

  function def(type) {
    if (typeof type !== 'string') return null;
    return CONFIG.buildings[type] || null;
  }

  // Config entry for a COMPLETED level (1-based). null if out of range.
  function levelEntry(type, level) {
    var d = def(type);
    if (!d || !d.levels || level < 1 || level > d.levels.length) return null;
    return d.levels[level - 1];
  }

  function validCurrency(c) {
    return c === 'gold' || c === 'elixir';
  }

  function findById(id) {
    if (!game || !game.buildings || id === null || id === undefined) return null;
    for (var i = 0; i < game.buildings.length; i++) {
      if (game.buildings[i].id === id) return game.buildings[i];
    }
    return null;
  }

  // A collector produces only when completed (level >= 1) and not
  // constructing (production pauses during upgrades too).
  function isProducing(b) {
    if (!b || b.level < 1 || b.constructing) return false;
    var d = def(b.type);
    return !!(d && d.produces);
  }

  /* ------------------------------------------------------------------ */
  /* caps & rates                                                        */
  /* ------------------------------------------------------------------ */

  // Storage caps = Town Hall storage at its level + every gold/elixir
  // storage's storageCapacity at its level. Level 0 (new build in progress)
  // contributes nothing; a storage being UPGRADED still counts at its
  // current level.
  function getCaps() {
    var caps = { gold: 0, elixir: 0 };
    if (!game || !game.buildings) return caps;
    for (var i = 0; i < game.buildings.length; i++) {
      var b = game.buildings[i];
      if (b.level < 1) continue;
      var entry = levelEntry(b.type, b.level);
      if (!entry) continue;
      if (b.type === 'townhall' && entry.storage) {
        caps.gold += entry.storage.gold || 0;
        caps.elixir += entry.storage.elixir || 0;
      } else if (b.type === 'goldstorage') {
        caps.gold += entry.storageCapacity || 0;
      } else if (b.type === 'elixirstorage') {
        caps.elixir += entry.storageCapacity || 0;
      }
    }
    return caps;
  }

  // Production per second from all currently-producing collectors.
  function getRates() {
    var rates = { gold: 0, elixir: 0 };
    if (!game || !game.buildings) return rates;
    for (var i = 0; i < game.buildings.length; i++) {
      var b = game.buildings[i];
      if (!isProducing(b)) continue;
      var entry = levelEntry(b.type, b.level);
      if (!entry) continue;
      var currency = def(b.type).produces;
      if (validCurrency(currency)) rates[currency] += entry.productionPerSec || 0;
    }
    return rates;
  }

  /* ------------------------------------------------------------------ */
  /* wallet                                                              */
  /* ------------------------------------------------------------------ */

  function canAfford(amount, currency) {
    if (!game || !game.resources || !validCurrency(currency)) return false;
    if (typeof amount !== 'number' || !isFinite(amount)) return false;
    if (amount <= 0) return true;
    return game.resources[currency] >= amount;
  }

  // Deduct if affordable -> true, else false (never a partial spend).
  function spend(amount, currency) {
    if (!canAfford(amount, currency)) return false;
    if (amount > 0) game.resources[currency] -= amount;
    return true;
  }

  // Add, capped at getCaps()[currency]. Returns the amount actually added.
  function gain(amount, currency) {
    if (!game || !game.resources || !validCurrency(currency)) return 0;
    if (typeof amount !== 'number' || !isFinite(amount) || amount <= 0) return 0;
    var cap = getCaps()[currency];
    var current = game.resources[currency];
    var space = cap - current;
    if (space <= 0) return 0;
    var added = Math.min(amount, space);
    game.resources[currency] = current + added;
    return added;
  }

  /* ------------------------------------------------------------------ */
  /* production accrual (tick + offline catch-up share the same logic)   */
  /* ------------------------------------------------------------------ */

  function accrue(dtMs) {
    if (!game || !game.buildings) return false;
    if (typeof dtMs !== 'number' || !(dtMs > 0)) return false;
    var dtSec = dtMs / 1000;
    for (var i = 0; i < game.buildings.length; i++) {
      var b = game.buildings[i];
      if (!isProducing(b)) continue;
      var entry = levelEntry(b.type, b.level);
      if (!entry) continue;
      var rate = entry.productionPerSec || 0;
      var cap = entry.storedCapacity || 0;
      if (rate <= 0 || cap <= 0) continue;
      var stored = (b.stored || 0) + rate * dtSec;
      b.stored = stored > cap ? cap : stored;
    }
    return false;
  }

  function tick(dtMs) {
    return accrue(dtMs);
  }

  function catchUp(elapsedMs) {
    return accrue(elapsedMs);
  }

  /* ------------------------------------------------------------------ */
  /* collecting                                                          */
  /* ------------------------------------------------------------------ */

  // Move floor(stored) of a collector into the matching resource, capped by
  // remaining storage space. Returns { amount: int, currency } — amount 0 if
  // there is nothing to collect, storage is full, or the id is invalid.
  function collect(buildingId) {
    var b = findById(buildingId);
    if (!b) return { amount: 0, currency: 'gold' };
    var d = def(b.type);
    if (!d || !validCurrency(d.produces)) return { amount: 0, currency: 'gold' };
    var currency = d.produces;

    var available = Math.floor(b.stored || 0);
    if (available <= 0) return { amount: 0, currency: currency };

    var cap = getCaps()[currency];
    var space = Math.floor(Math.max(0, cap - game.resources[currency]));
    var amount = Math.min(available, space);
    if (amount <= 0) return { amount: 0, currency: currency };

    game.resources[currency] += amount;
    b.stored -= amount;
    if (b.stored < 0) b.stored = 0;
    return { amount: amount, currency: currency };
  }

  /* ------------------------------------------------------------------ */
  /* public API                                                          */
  /* ------------------------------------------------------------------ */

  return {
    init: function () { /* no-op reset hook (main calls once at boot) */ },
    getCaps: getCaps,
    getRates: getRates,
    canAfford: canAfford,
    spend: spend,
    gain: gain,
    tick: tick,
    catchUp: catchUp,
    collect: collect
  };
})();
