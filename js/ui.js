/* Clash Lite — js/ui.js
 * Global: UI. Owns everything INSIDE the container divs of index.html
 * (#hud-top #hud-actions #shop-panel #train-panel #action-bar #battle-hud
 *  #battle-tray #result-overlay #toasts). No top-level side effects.
 */

var UI = (function () {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* internal state                                                      */
  /* ------------------------------------------------------------------ */

  var els = {};          // container elements by id
  var refs = {};         // dynamic sub-element refs (hud numbers, bars...)
  var shopCards = {};    // type -> { root, costEl, countEl, reasonEl }
  var troopCards = {};   // type -> { plusBtn, minusBtn, ownedEl, queuedEl }
  var trayBtns = {};     // type -> { root, badge }
  var queueRows = [];    // [{ id, fill, timeEl }]
  var queueSig = null;
  var abSig = null;      // action bar rebuild signature
  var abRefs = {};       // action bar dynamic refs
  var infoOpen = false;  // action bar "Info" toggle persists across rebuilds
  var selectedTroop = null;
  var initialized = false;

  var SHOP_ORDER = ['goldmine', 'elixircollector', 'goldstorage', 'elixirstorage',
    'barracks', 'armycamp', 'cannon', 'archertower', 'mortar', 'wall'];
  var TROOP_ORDER = ['barbarian', 'archer', 'goblin', 'giant', 'wallbreaker'];
  var CUR_ICON = { gold: '🪙', elixir: '💧' }; // 🪙 💧

  /* ------------------------------------------------------------------ */
  /* small helpers                                                       */
  /* ------------------------------------------------------------------ */

  function $(id) { return document.getElementById(id); }

  function mk(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }

  function clearNode(n) { if (n) { while (n.firstChild) n.removeChild(n.firstChild); } }
  function show(el) { if (el) el.classList.remove('hidden'); }
  function hide(el) { if (el) el.classList.add('hidden'); }
  function isHidden(el) { return !el || el.classList.contains('hidden'); }
  function setText(el, t) { if (el && el.textContent !== t) el.textContent = t; }

  function fmt(n) {
    n = Math.floor(Number(n) || 0);
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function fmtClock(ms) { // m:ss
    var s = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
    var m = Math.floor(s / 60), r = s % 60;
    return m + ':' + (r < 10 ? '0' : '') + r;
  }

  function fmtShort(ms) { // "37s" or "1:23"
    var s = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
    return s < 60 ? (s + 's') : fmtClock(ms);
  }

  function curName(c) { return c === 'elixir' ? 'elixir' : 'gold'; }

  function reasonText(reason, currency) {
    switch (reason) {
      case 'cost': return 'Not enough ' + curName(currency);
      case 'builders': return 'All builders are busy';
      case 'count': return 'Maximum number built';
      case 'occupied': return "Can't place it there";
      case 'maxlevel': return 'Already at max level';
      case 'constructing': return 'Already under construction';
      case 'capacity': return 'Army camps are full';
      case 'queue': return 'Training queue is full';
      case 'no-barracks': return 'Build a Barracks first';
      case 'no-army': return 'Train some troops first!';
      case 'no-deploy': return "Can't deploy there";
      case 'no-troops': return 'No troops of that type left';
      case 'mode': return 'Not available right now';
      default: return "Can't do that";
    }
  }

  function findBuilding(id) {
    if (!game || !game.buildings) return null;
    for (var i = 0; i < game.buildings.length; i++) {
      if (game.buildings[i].id === id) return game.buildings[i];
    }
    return null;
  }

  function colorFor(currency) {
    var c = (CONFIG && CONFIG.colors) || {};
    return currency === 'elixir' ? (c.elixir || '#d96cf0') : (c.gold || '#f6c945');
  }

  function deployedTotal(bt) {
    if (!bt || !bt.deployed) return 0;
    var n = 0;
    for (var k in bt.deployed) { if (bt.deployed.hasOwnProperty(k)) n += bt.deployed[k] || 0; }
    return n;
  }

  function saveGame() {
    if (typeof State !== 'undefined' && State.save) { try { State.save(); } catch (e) {} }
  }

  /* ------------------------------------------------------------------ */
  /* procedural mini icons (inline canvases calling Sprites)             */
  /* ------------------------------------------------------------------ */

  function drawBuildingIcon(cv, type) {
    try {
      if (!cv) return;
      var ctx = cv.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, cv.width, cv.height);
      var def = CONFIG.buildings[type];
      var size = def ? def.size : 3;
      var tileW = (CONFIG.iso && CONFIG.iso.tileW) || 64;
      var zoom = Math.min(0.85, (cv.width - 10) / (size * tileW));
      if (typeof Sprites !== 'undefined' && Sprites.drawBuilding) {
        Sprites.drawBuilding(ctx, type, 1, cv.width / 2, cv.height * 0.68, zoom, { time: 0 });
      }
    } catch (e) { /* half-drawn icon is fine */ }
  }

  function drawTroopIcon(cv, type) {
    try {
      if (!cv) return;
      var ctx = cv.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, cv.width, cv.height);
      var zoom = (type === 'giant') ? 0.7 : 1.0;
      if (typeof Sprites !== 'undefined' && Sprites.drawTroop) {
        Sprites.drawTroop(ctx, type, cv.width / 2, cv.height * 0.85, zoom,
          { facing: Math.PI / 4, walkPhase: 0, moving: false, attacking: false, time: 0 });
      }
    } catch (e) {}
  }

  /* ------------------------------------------------------------------ */
  /* build: top HUD                                                      */
  /* ------------------------------------------------------------------ */

  function buildHudTop() {
    var root = els.hudTop;
    if (!root) return;
    clearNode(root);

    function resourcePill(kind) {
      var pill = mk('div', 'hud-pill res-pill res-' + kind);
      pill.appendChild(mk('span', 'res-icon', CUR_ICON[kind]));
      var body = mk('div', 'res-body');
      var barWrap = mk('div', 'res-bar');
      var fill = mk('div', 'res-fill res-fill-' + kind);
      barWrap.appendChild(fill);
      var text = mk('div', 'res-text', '0 / 0');
      body.appendChild(barWrap);
      body.appendChild(text);
      pill.appendChild(body);
      var rate = mk('span', 'res-rate', '');
      pill.appendChild(rate);
      refs[kind + 'Fill'] = fill;
      refs[kind + 'Text'] = text;
      refs[kind + 'Rate'] = rate;
      return pill;
    }

    var left = mk('div', 'hud-group');
    left.appendChild(resourcePill('gold'));
    left.appendChild(resourcePill('elixir'));
    root.appendChild(left);

    var right = mk('div', 'hud-group hud-group-right');

    var trophyPill = mk('div', 'hud-pill small-pill');
    trophyPill.appendChild(mk('span', 'pill-icon', '🏆')); // 🏆
    refs.trophyText = mk('span', 'pill-text', '0');
    trophyPill.appendChild(refs.trophyText);
    trophyPill.title = 'Trophies';
    right.appendChild(trophyPill);

    var builderPill = mk('div', 'hud-pill small-pill');
    builderPill.appendChild(mk('span', 'pill-icon', '🔨')); // 🔨
    refs.builderText = mk('span', 'pill-text', 'Builders 2/2');
    builderPill.appendChild(refs.builderText);
    builderPill.title = 'Free builders / total';
    right.appendChild(builderPill);

    // settings mini-menu
    var wrap = mk('div', 'settings-wrap');
    var gear = mk('button', 'btn icon-btn', '⚙️'); // ⚙️
    gear.title = 'Settings';
    var menu = mk('div', 'settings-menu hidden');

    var saveItem = mk('button', 'menu-item', 'Save now');
    saveItem.addEventListener('click', function () {
      hide(menu);
      saveGame();
      api.toast('Game saved');
    });
    menu.appendChild(saveItem);

    var resetItem = mk('button', 'menu-item danger-item', 'Reset game');
    resetItem.addEventListener('click', function () {
      hide(menu);
      var ok = true;
      try { ok = window.confirm('Reset the game? All progress will be lost.'); } catch (e) {}
      if (!ok) return;
      if (typeof State !== 'undefined' && State.reset) { try { State.reset(); } catch (e2) {} }
      saveGame();
      try { window.location.reload(); } catch (e3) {
        // fallback: re-init modules in place
        if (typeof Buildings !== 'undefined' && Buildings.init) { try { Buildings.init(); } catch (e4) {} }
        api.showVillageUI();
        if (typeof Iso !== 'undefined' && Iso.centerOnGrid) { try { Iso.centerOnGrid(20, 20); } catch (e5) {} }
        api.refresh();
      }
    });
    menu.appendChild(resetItem);

    gear.addEventListener('click', function () {
      if (isHidden(menu)) show(menu); else hide(menu);
    });
    wrap.appendChild(gear);
    wrap.appendChild(menu);
    refs.settingsMenu = menu;
    right.appendChild(wrap);

    root.appendChild(right);
  }

  /* ------------------------------------------------------------------ */
  /* build: bottom action buttons                                        */
  /* ------------------------------------------------------------------ */

  function buildHudActions() {
    var root = els.hudActions;
    if (!root) return;
    clearNode(root);

    var shopBtn = mk('button', 'btn big-btn', 'Shop');
    shopBtn.addEventListener('click', function () { togglePanel('shop'); });
    root.appendChild(shopBtn);

    var armyBtn = mk('button', 'btn big-btn', 'Army');
    armyBtn.addEventListener('click', function () { togglePanel('train'); });
    root.appendChild(armyBtn);

    var atkBtn = mk('button', 'btn big-btn attack-btn', '⚔️ Attack!'); // ⚔️
    atkBtn.addEventListener('click', onAttack);
    root.appendChild(atkBtn);
  }

  function togglePanel(which) {
    var shop = els.shopPanel, train = els.trainPanel;
    if (which === 'shop') {
      if (isHidden(shop)) { show(shop); hide(train); refreshShop(); }
      else hide(shop);
    } else {
      if (isHidden(train)) { show(train); hide(shop); refreshTrain(); }
      else hide(train);
    }
  }

  function onAttack() {
    if (typeof Battle === 'undefined' || !Battle.start) return;
    var r = Battle.start();
    if (r && r.ok) {
      api.showBattleUI();
      if (typeof Iso !== 'undefined' && Iso.centerOnGrid) { try { Iso.centerOnGrid(20, 20); } catch (e) {} }
      api.refresh();
    } else {
      api.toast(reasonText(r ? r.reason : 'mode', 'gold'));
    }
  }

  /* ------------------------------------------------------------------ */
  /* build: shop panel                                                   */
  /* ------------------------------------------------------------------ */

  function buildShopPanel() {
    var root = els.shopPanel;
    if (!root) return;
    clearNode(root);
    shopCards = {};

    var head = mk('div', 'panel-head');
    head.appendChild(mk('span', 'panel-title', 'Shop'));
    var close = mk('button', 'btn icon-btn close-btn', '✕');
    close.addEventListener('click', function () { hide(root); });
    head.appendChild(close);
    root.appendChild(head);

    var grid = mk('div', 'shop-grid');
    root.appendChild(grid);

    for (var i = 0; i < SHOP_ORDER.length; i++) {
      (function (type) {
        var def = CONFIG.buildings[type];
        if (!def) return;
        var lv1 = def.levels[0];

        var card = mk('button', 'card shop-card');
        var cv = mk('canvas', 'card-icon');
        cv.width = 84; cv.height = 64;
        drawBuildingIcon(cv, type);
        card.appendChild(cv);

        card.appendChild(mk('div', 'card-name', def.name));

        var cost = mk('div', 'card-cost cost-' + lv1.currency,
          CUR_ICON[lv1.currency] + ' ' + fmt(lv1.cost));
        card.appendChild(cost);

        var count = mk('div', 'card-count', '0/0');
        card.appendChild(count);

        var reason = mk('div', 'card-reason', '');
        card.appendChild(reason);

        card.addEventListener('click', function () {
          if (typeof Buildings === 'undefined' || !Buildings.startPlacement) return;
          var r = Buildings.startPlacement(type);
          if (r && r.ok) {
            api.closePanels();
            api.refresh();
          } else {
            api.toast(reasonText(r ? r.reason : 'invalid', lv1.currency));
          }
        });

        grid.appendChild(card);
        shopCards[type] = { root: card, countEl: count, reasonEl: reason };
      })(SHOP_ORDER[i]);
    }
  }

  function refreshShop() {
    if (!game || isHidden(els.shopPanel)) return;
    var haveB = (typeof Buildings !== 'undefined');
    var haveE = (typeof Economy !== 'undefined');
    var busy = (haveB && Buildings.busyBuilders) ? Buildings.busyBuilders() : 0;
    var maxB = CONFIG.MAX_BUILDERS;

    for (var type in shopCards) {
      if (!shopCards.hasOwnProperty(type)) continue;
      var c = shopCards[type];
      var def = CONFIG.buildings[type];
      if (!def) continue;
      var lv1 = def.levels[0];
      var owned = (haveB && Buildings.getCount) ? Buildings.getCount(type) : 0;
      var max = (haveB && Buildings.getMaxCount) ? Buildings.getMaxCount(type) : 0;
      setText(c.countEl, owned + '/' + max);

      var reason = null;
      if (owned >= max) reason = 'count';
      else if (haveE && Economy.canAfford && !Economy.canAfford(lv1.cost, lv1.currency)) reason = 'cost';
      else if (type !== 'wall' && busy >= maxB) reason = 'builders';

      var disabled = !!reason;
      if (c.root.disabled !== disabled) c.root.disabled = disabled;
      if (disabled) {
        c.root.classList.add('disabled');
        var txt = (reason === 'count') ? 'Max built'
          : (reason === 'cost') ? ('Need ' + curName(lv1.currency))
          : 'Builders busy';
        setText(c.reasonEl, txt);
        c.root.title = reasonText(reason, lv1.currency);
      } else {
        c.root.classList.remove('disabled');
        setText(c.reasonEl, '');
        c.root.title = 'Build ' + def.name;
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* build: army / training panel                                        */
  /* ------------------------------------------------------------------ */

  function buildTrainPanel() {
    var root = els.trainPanel;
    if (!root) return;
    clearNode(root);
    troopCards = {};
    queueRows = [];
    queueSig = null;

    var head = mk('div', 'panel-head');
    head.appendChild(mk('span', 'panel-title', 'Army'));
    refs.armyCapText = mk('span', 'panel-sub', '0/0');
    head.appendChild(refs.armyCapText);
    var close = mk('button', 'btn icon-btn close-btn', '✕');
    close.addEventListener('click', function () { hide(root); });
    head.appendChild(close);
    root.appendChild(head);

    var grid = mk('div', 'troop-grid');
    root.appendChild(grid);

    for (var i = 0; i < TROOP_ORDER.length; i++) {
      (function (type) {
        var def = CONFIG.troops[type];
        if (!def) return;

        var card = mk('div', 'card troop-card');
        var cv = mk('canvas', 'card-icon troop-icon');
        cv.width = 64; cv.height = 56;
        drawTroopIcon(cv, type);
        card.appendChild(cv);

        card.appendChild(mk('div', 'card-name', def.name));
        card.appendChild(mk('div', 'card-cost cost-elixir',
          CUR_ICON.elixir + ' ' + fmt(def.cost)));
        card.appendChild(mk('div', 'card-sub', 'Housing ' + def.housing));

        var counts = mk('div', 'troop-counts');
        var owned = mk('span', 'troop-owned', 'x0');
        var queued = mk('span', 'troop-queued', '');
        counts.appendChild(owned);
        counts.appendChild(queued);
        card.appendChild(counts);

        var row = mk('div', 'train-row');
        var minus = mk('button', 'btn mini-btn', '−');
        minus.title = 'Remove last queued ' + def.name;
        minus.addEventListener('click', function () { cancelLastOfType(type); });
        var plus = mk('button', 'btn mini-btn plus-btn', '+');
        plus.title = 'Train ' + def.name;
        plus.addEventListener('click', function () { trainOne(type); });
        row.appendChild(minus);
        row.appendChild(plus);
        card.appendChild(row);

        grid.appendChild(card);
        troopCards[type] = { plusBtn: plus, minusBtn: minus, ownedEl: owned, queuedEl: queued };
      })(TROOP_ORDER[i]);
    }

    var qhead = mk('div', 'queue-head');
    qhead.appendChild(mk('span', 'panel-sub', 'Training queue'));
    refs.queueCountText = mk('span', 'panel-sub', '0/' + (CONFIG.army ? CONFIG.army.maxQueue : 20));
    qhead.appendChild(refs.queueCountText);
    root.appendChild(qhead);

    refs.queueList = mk('div', 'queue-list');
    root.appendChild(refs.queueList);
  }

  function trainOne(type) {
    if (typeof Army === 'undefined' || !Army.train) return;
    var r = Army.train(type);
    if (r && r.ok) { saveGame(); api.refresh(); }
    else api.toast(reasonText(r ? r.reason : 'invalid', 'elixir'));
  }

  function cancelLastOfType(type) {
    if (typeof Army === 'undefined' || !Army.cancelTrain || !game) return;
    var q = game.trainingQueue || [];
    for (var i = q.length - 1; i >= 0; i--) {
      if (q[i].type === type) {
        var r = Army.cancelTrain(q[i].id);
        if (r && r.ok) { saveGame(); api.refresh(); }
        else api.toast(reasonText(r ? r.reason : 'invalid', 'elixir'));
        return;
      }
    }
  }

  function cancelEntry(entryId) {
    if (typeof Army === 'undefined' || !Army.cancelTrain) return;
    var r = Army.cancelTrain(entryId);
    if (r && r.ok) { saveGame(); api.refresh(); }
    else api.toast(reasonText(r ? r.reason : 'invalid', 'elixir'));
  }

  function refreshTrain() {
    if (!game || isHidden(els.trainPanel)) return;
    var haveA = (typeof Army !== 'undefined');
    var used = (haveA && Army.getUsedHousing) ? Army.getUsedHousing() : 0;
    var cap = (haveA && Army.getCapacity) ? Army.getCapacity() : 0;
    setText(refs.armyCapText, '⚔ ' + used + '/' + cap);

    var q = (haveA && Army.getQueue) ? (Army.getQueue() || []) : (game.trainingQueue || []);
    var maxQ = (CONFIG.army && CONFIG.army.maxQueue) || 20;
    setText(refs.queueCountText, q.length + '/' + maxQ);

    // per-type queued counts
    var queuedBy = {};
    var i;
    for (i = 0; i < q.length; i++) queuedBy[q[i].type] = (queuedBy[q[i].type] || 0) + 1;

    for (var type in troopCards) {
      if (!troopCards.hasOwnProperty(type)) continue;
      var tc = troopCards[type];
      setText(tc.ownedEl, 'x' + ((game.army && game.army[type]) || 0));
      var qn = queuedBy[type] || 0;
      setText(tc.queuedEl, qn > 0 ? ('+' + qn) : '');
      var can = (haveA && Army.canTrain) ? Army.canTrain(type) : { ok: false, reason: 'invalid' };
      var dis = !(can && can.ok);
      if (tc.plusBtn.disabled !== dis) tc.plusBtn.disabled = dis;
      tc.plusBtn.title = dis ? reasonText(can ? can.reason : 'invalid', 'elixir')
        : ('Train ' + (CONFIG.troops[type] ? CONFIG.troops[type].name : type));
      var mdis = qn === 0;
      if (tc.minusBtn.disabled !== mdis) tc.minusBtn.disabled = mdis;
    }

    // queue rows: rebuild only when membership changes
    var sig = '';
    for (i = 0; i < q.length; i++) sig += q[i].id + ':' + q[i].type + ';';
    if (sig !== queueSig) {
      queueSig = sig;
      rebuildQueueRows(q);
    }
    // live head progress + times
    for (i = 0; i < queueRows.length && i < q.length; i++) {
      var entry = q[i], row = queueRows[i];
      if (i === 0) {
        var frac = entry.totalMs > 0 ? (1 - entry.remainingMs / entry.totalMs) : 1;
        row.fill.style.width = Math.max(0, Math.min(100, frac * 100)) + '%';
        setText(row.timeEl, fmtShort(entry.remainingMs));
      } else {
        row.fill.style.width = '0%';
        setText(row.timeEl, fmtShort(entry.totalMs));
      }
    }
  }

  function rebuildQueueRows(q) {
    var list = refs.queueList;
    if (!list) return;
    clearNode(list);
    queueRows = [];
    if (q.length === 0) {
      list.appendChild(mk('div', 'queue-empty', 'Queue is empty'));
      return;
    }
    for (var i = 0; i < q.length; i++) {
      (function (entry, idx) {
        var def = CONFIG.troops[entry.type] || { name: entry.type };
        var row = mk('div', 'queue-row' + (idx === 0 ? ' queue-head-row' : ''));
        row.appendChild(mk('span', 'queue-name', def.name));
        var bar = mk('div', 'queue-bar');
        var fill = mk('div', 'queue-fill');
        bar.appendChild(fill);
        row.appendChild(bar);
        var time = mk('span', 'queue-time', '');
        row.appendChild(time);
        var x = mk('button', 'btn icon-btn tiny-btn', '✕');
        x.title = 'Cancel (full refund)';
        x.addEventListener('click', function () { cancelEntry(entry.id); });
        row.appendChild(x);
        list.appendChild(row);
        queueRows.push({ id: entry.id, fill: fill, timeEl: time });
      })(q[i], i);
    }
  }

  /* ------------------------------------------------------------------ */
  /* selection action bar                                                */
  /* ------------------------------------------------------------------ */

  function refreshActionBar() {
    var bar = els.actionBar;
    if (!bar) return;
    if (!game || game.mode !== 'village' || game.selectedId === null || game.selectedId === undefined) {
      hide(bar); abSig = null; return;
    }
    var b = findBuilding(game.selectedId);
    var def = b ? CONFIG.buildings[b.type] : null;
    if (!b || !def) { hide(bar); abSig = null; return; }

    var sig = b.id + '|' + b.level + '|' + (b.constructing ? 1 : 0) + '|' + (b.constructionKind || '');
    if (sig !== abSig) {
      abSig = sig;
      buildActionBar(b, def);
    }
    updateActionBarDynamic(b, def);
    show(bar);
  }

  function buildActionBar(b, def) {
    var bar = els.actionBar;
    clearNode(bar);
    abRefs = {};

    var head = mk('div', 'ab-head');
    var title = def.name + (b.level > 0 ? (' — Level ' + b.level) : ' — building…');
    head.appendChild(mk('span', 'ab-title', title));
    var x = mk('button', 'btn icon-btn tiny-btn', '✕');
    x.title = 'Deselect';
    x.addEventListener('click', function () {
      if (game) game.selectedId = null;
      api.refresh();
    });
    head.appendChild(x);
    bar.appendChild(head);

    // info stats block (toggled)
    abRefs.stats = mk('div', 'ab-stats' + (infoOpen ? '' : ' hidden'));
    fillStats(abRefs.stats, b, def);
    bar.appendChild(abRefs.stats);

    var row = mk('div', 'ab-row');

    var infoBtn = mk('button', 'btn ab-btn', 'Info');
    infoBtn.addEventListener('click', function () {
      infoOpen = !infoOpen;
      if (infoOpen) show(abRefs.stats); else hide(abRefs.stats);
    });
    row.appendChild(infoBtn);

    if (b.constructing) {
      // live countdown chip instead of Upgrade (no cancel API in contract)
      var chip = mk('div', 'ab-chip');
      chip.appendChild(mk('span', null,
        (b.constructionKind === 'upgrade' ? 'Upgrading to Lv ' + b.pendingLevel : 'Building') + ' — '));
      abRefs.buildTime = mk('span', 'ab-time', '');
      chip.appendChild(abRefs.buildTime);
      var barWrap = mk('div', 'ab-progress');
      abRefs.buildFill = mk('div', 'ab-progress-fill');
      barWrap.appendChild(abRefs.buildFill);
      chip.appendChild(barWrap);
      row.appendChild(chip);
    } else {
      var maxLevel = def.levels.length;
      if (b.level < maxLevel) {
        var next = def.levels[b.level]; // levels[level] = next level (levels[0] is L1)
        var up = mk('button', 'btn ab-btn upgrade-btn');
        up.appendChild(mk('span', null, 'Upgrade '));
        up.appendChild(mk('span', 'cost-' + next.currency,
          CUR_ICON[next.currency] + ' ' + fmt(next.cost)));
        up.addEventListener('click', function () {
          if (typeof Buildings === 'undefined' || !Buildings.upgrade) return;
          var r = Buildings.upgrade(b.id);
          if (r && r.ok) {
            saveGame();
            api.toast('Upgrade started');
            api.refresh();
          } else {
            api.toast(reasonText(r ? r.reason : 'invalid', next.currency));
          }
        });
        abRefs.upgradeBtn = up;
        abRefs.upgradeCurrency = next.currency;
        row.appendChild(up);
      } else {
        row.appendChild(mk('span', 'ab-chip max-chip', 'Max level'));
      }
    }

    var mv = mk('button', 'btn ab-btn', 'Move');
    mv.addEventListener('click', function () {
      if (typeof Buildings === 'undefined' || !Buildings.startMove) return;
      var r = Buildings.startMove(b.id);
      if (r && r.ok) { api.closePanels(); api.refresh(); }
      else api.toast(reasonText(r ? r.reason : 'invalid', 'gold'));
    });
    row.appendChild(mv);

    if (def.produces) {
      var col = mk('button', 'btn ab-btn collect-btn');
      col.appendChild(mk('span', null, 'Collect '));
      abRefs.collectAmt = mk('span', 'cost-' + def.produces, CUR_ICON[def.produces] + ' 0');
      col.appendChild(abRefs.collectAmt);
      col.addEventListener('click', function () {
        if (typeof Economy === 'undefined' || !Economy.collect) return;
        var r = Economy.collect(b.id);
        if (r && r.amount > 0) {
          var s = def.size || 3;
          if (typeof Render !== 'undefined' && Render.addFloatingText) {
            try {
              Render.addFloatingText(b.x + s / 2, b.y + s / 2, '+' + r.amount, colorFor(r.currency));
            } catch (e) {}
          }
          saveGame();
          api.refresh();
        } else {
          api.toast('Nothing to collect yet');
        }
      });
      abRefs.collectBtn = col;
      row.appendChild(col);
    }

    bar.appendChild(row);
  }

  function fillStats(node, b, def) {
    clearNode(node);
    var lv = Math.max(1, b.level || b.pendingLevel || 1);
    if (lv > def.levels.length) lv = def.levels.length;
    var L = def.levels[lv - 1];
    if (!L) return;

    function line(label, val) {
      var d = mk('div', 'stat-line');
      d.appendChild(mk('span', 'stat-label', label));
      d.appendChild(mk('span', 'stat-val', val));
      node.appendChild(d);
    }

    line('HP', fmt(L.hp));
    if (def.produces) {
      line('Production', (L.productionPerSec || 0) + '/s ' + CUR_ICON[def.produces]);
      line('Holds', fmt(L.storedCapacity || 0));
    }
    if (L.storageCapacity) line('Capacity', fmt(L.storageCapacity));
    if (L.storage) line('Stores', fmt(L.storage.gold) + ' ' + CUR_ICON.gold + ' / ' + fmt(L.storage.elixir) + ' ' + CUR_ICON.elixir);
    if (L.troopCapacity) line('Housing', String(L.troopCapacity));
    if (L.trainTimeMult) line('Train speed', 'x' + (Math.round(100 / L.trainTimeMult) / 100));
    if (L.dps) {
      line('DPS', String(L.dps));
      line('Range', String(L.range) + (L.minRange ? (' (min ' + L.minRange + ')') : ''));
    }
    line('Size', def.size + 'x' + def.size);
  }

  function updateActionBarDynamic(b, def) {
    if (b.constructing && abRefs.buildTime) {
      setText(abRefs.buildTime, fmtShort(b.buildRemainingMs));
      if (abRefs.buildFill) {
        var frac = b.buildTotalMs > 0 ? (1 - b.buildRemainingMs / b.buildTotalMs) : 1;
        abRefs.buildFill.style.width = Math.max(0, Math.min(100, frac * 100)) + '%';
      }
    }
    if (abRefs.upgradeBtn && typeof Buildings !== 'undefined' && Buildings.canUpgrade) {
      var can = Buildings.canUpgrade(b.id);
      var dis = !(can && can.ok);
      if (abRefs.upgradeBtn.disabled !== dis) abRefs.upgradeBtn.disabled = dis;
      abRefs.upgradeBtn.title = dis ? reasonText(can ? can.reason : 'invalid', abRefs.upgradeCurrency)
        : 'Upgrade to level ' + (b.level + 1);
    }
    if (abRefs.collectBtn) {
      var amt = Math.floor(b.stored || 0);
      setText(abRefs.collectAmt, CUR_ICON[def.produces] + ' ' + fmt(amt));
      var cdis = amt < 1;
      if (abRefs.collectBtn.disabled !== cdis) abRefs.collectBtn.disabled = cdis;
    }
  }

  /* ------------------------------------------------------------------ */
  /* battle HUD + tray                                                   */
  /* ------------------------------------------------------------------ */

  function buildBattleHud() {
    var root = els.battleHud;
    if (!root) return;
    clearNode(root);

    var card = mk('div', 'bhud-card');

    var timeBox = mk('div', 'bhud-item');
    timeBox.appendChild(mk('span', 'bhud-label', '⏱'));
    refs.btTime = mk('span', 'bhud-val', '3:00');
    timeBox.appendChild(refs.btTime);
    card.appendChild(timeBox);

    var destBox = mk('div', 'bhud-item');
    refs.btDest = mk('span', 'bhud-val dest-val', '0%');
    destBox.appendChild(refs.btDest);
    card.appendChild(destBox);

    var starBox = mk('div', 'bhud-stars');
    refs.btStars = [];
    for (var i = 0; i < 3; i++) {
      var st = mk('span', 'star', '★');
      starBox.appendChild(st);
      refs.btStars.push(st);
    }
    card.appendChild(starBox);

    var lootBox = mk('div', 'bhud-item bhud-loot');
    refs.btLootGold = mk('span', 'cost-gold', CUR_ICON.gold + ' +0');
    refs.btLootElixir = mk('span', 'cost-elixir', CUR_ICON.elixir + ' +0');
    lootBox.appendChild(refs.btLootGold);
    lootBox.appendChild(refs.btLootElixir);
    card.appendChild(lootBox);

    refs.btnEndBattle = mk('button', 'btn danger-btn', 'End Battle');
    refs.btnEndBattle.addEventListener('click', function () {
      if (typeof Battle !== 'undefined' && Battle.endEarly) Battle.endEarly();
      api.refresh(); // main detects ended and shows the overlay
    });
    card.appendChild(refs.btnEndBattle);

    refs.btnFindAnother = mk('button', 'btn', 'Find Another');
    refs.btnFindAnother.addEventListener('click', onFindAnother);
    card.appendChild(refs.btnFindAnother);

    refs.btnReturnHome = mk('button', 'btn', 'Return Home');
    refs.btnReturnHome.addEventListener('click', onReturnHomeNoAttack);
    card.appendChild(refs.btnReturnHome);

    root.appendChild(card);
  }

  // Scouting actions (deploy phase only, nothing deployed yet): abandon the
  // generated village without a trophy penalty.
  function onFindAnother() {
    if (!game || !game.battle || game.battle.ended || deployedTotal(game.battle) > 0) return;
    game.battle = null;
    game.mode = 'village';
    if (typeof Render !== 'undefined' && Render.clearEffects) { try { Render.clearEffects(); } catch (e) {} }
    if (typeof Battle === 'undefined' || !Battle.start) { api.showVillageUI(); api.refresh(); return; }
    var r = Battle.start();
    if (r && r.ok) {
      api.showBattleUI();
      if (typeof Iso !== 'undefined' && Iso.centerOnGrid) { try { Iso.centerOnGrid(20, 20); } catch (e2) {} }
    } else {
      api.showVillageUI();
      api.toast(reasonText(r ? r.reason : 'mode', 'gold'));
    }
    api.refresh();
  }

  function onReturnHomeNoAttack() {
    if (!game || !game.battle || game.battle.ended || deployedTotal(game.battle) > 0) return;
    game.battle = null;
    game.mode = 'village';
    if (typeof Render !== 'undefined' && Render.clearEffects) { try { Render.clearEffects(); } catch (e) {} }
    saveGame();
    api.showVillageUI();
    if (typeof Iso !== 'undefined' && Iso.centerOnGrid) { try { Iso.centerOnGrid(20, 20); } catch (e) {} }
    api.refresh();
  }

  function buildBattleTray() {
    var root = els.battleTray;
    if (!root) return;
    clearNode(root);
    trayBtns = {};

    var card = mk('div', 'tray-card');
    for (var i = 0; i < TROOP_ORDER.length; i++) {
      (function (type) {
        var def = CONFIG.troops[type];
        if (!def) return;
        var btn = mk('button', 'tray-btn');
        btn.title = def.name;
        var cv = mk('canvas', 'tray-icon');
        cv.width = 44; cv.height = 40;
        drawTroopIcon(cv, type);
        btn.appendChild(cv);
        var badge = mk('span', 'tray-badge', '0');
        btn.appendChild(badge);
        btn.appendChild(mk('span', 'tray-name', def.name));
        btn.addEventListener('click', function () {
          if (game && game.army && (game.army[type] || 0) > 0) {
            selectedTroop = type;
            refreshBattle();
          }
        });
        card.appendChild(btn);
        trayBtns[type] = { root: btn, badge: badge };
      })(TROOP_ORDER[i]);
    }
    root.appendChild(card);
    refs.trayHint = mk('div', 'tray-hint', 'Click the map to deploy');
    root.appendChild(refs.trayHint);
  }

  function refreshBattle() {
    if (!game || game.mode !== 'battle' || !game.battle) return;
    var bt = game.battle;

    setText(refs.btTime, fmtClock(bt.timeLeftMs));

    var pct = 0;
    if (typeof Battle !== 'undefined' && Battle.getDestructionPct) pct = Battle.getDestructionPct();
    else if (bt.totalWeight > 0) pct = Math.floor(bt.destroyedWeight / bt.totalWeight * 100);
    setText(refs.btDest, pct + '%');

    var stars = (typeof Battle !== 'undefined' && Battle.getStars) ? Battle.getStars() : (bt.stars || 0);
    if (refs.btStars) {
      for (var i = 0; i < refs.btStars.length; i++) {
        if (i < stars) refs.btStars[i].classList.add('lit');
        else refs.btStars[i].classList.remove('lit');
      }
    }

    if (bt.loot) {
      setText(refs.btLootGold, CUR_ICON.gold + ' +' + fmt(bt.loot.gold));
      setText(refs.btLootElixir, CUR_ICON.elixir + ' +' + fmt(bt.loot.elixir));
    }

    var dep = deployedTotal(bt);
    var scouting = (dep === 0 && !bt.ended);
    if (refs.btnEndBattle) { if (scouting || bt.ended) hide(refs.btnEndBattle); else show(refs.btnEndBattle); }
    if (refs.btnFindAnother) { if (scouting) show(refs.btnFindAnother); else hide(refs.btnFindAnother); }
    if (refs.btnReturnHome) { if (scouting) show(refs.btnReturnHome); else hide(refs.btnReturnHome); }

    // tray: normalize selection, then paint counts + selected state
    api.getSelectedTroopType();
    for (var type in trayBtns) {
      if (!trayBtns.hasOwnProperty(type)) continue;
      var tb = trayBtns[type];
      var n = (game.army && game.army[type]) || 0;
      setText(tb.badge, String(n));
      var dis = n <= 0;
      if (tb.root.disabled !== dis) tb.root.disabled = dis;
      if (type === selectedTroop && n > 0) tb.root.classList.add('selected');
      else tb.root.classList.remove('selected');
    }
  }

  /* ------------------------------------------------------------------ */
  /* HUD refresh (village)                                               */
  /* ------------------------------------------------------------------ */

  function refreshHud() {
    if (!game) return;
    var caps = { gold: 0, elixir: 0 };
    var rates = { gold: 0, elixir: 0 };
    if (typeof Economy !== 'undefined') {
      if (Economy.getCaps) { try { caps = Economy.getCaps() || caps; } catch (e) {} }
      if (Economy.getRates) { try { rates = Economy.getRates() || rates; } catch (e2) {} }
    }

    var kinds = ['gold', 'elixir'];
    for (var i = 0; i < kinds.length; i++) {
      var k = kinds[i];
      var have = Math.floor((game.resources && game.resources[k]) || 0);
      var cap = Math.max(0, Math.floor(caps[k] || 0));
      setText(refs[k + 'Text'], fmt(have) + ' / ' + fmt(cap));
      if (refs[k + 'Fill']) {
        var p = cap > 0 ? Math.max(0, Math.min(100, have / cap * 100)) : 0;
        refs[k + 'Fill'].style.width = p + '%';
        if (p >= 100) refs[k + 'Fill'].classList.add('full');
        else refs[k + 'Fill'].classList.remove('full');
      }
      var rate = rates[k] || 0;
      setText(refs[k + 'Rate'], rate > 0 ? ('+' + (Math.round(rate * 10) / 10) + '/s') : '');
    }

    setText(refs.trophyText, fmt(game.trophies || 0));

    var busy = 0;
    if (typeof Buildings !== 'undefined' && Buildings.busyBuilders) {
      try { busy = Buildings.busyBuilders() || 0; } catch (e3) {}
    }
    var free = Math.max(0, CONFIG.MAX_BUILDERS - busy);
    setText(refs.builderText, 'Builders ' + free + '/' + CONFIG.MAX_BUILDERS);
  }

  /* ------------------------------------------------------------------ */
  /* public API                                                          */
  /* ------------------------------------------------------------------ */

  var api = {

    init: function () {
      els.hudTop = $('hud-top');
      els.hudActions = $('hud-actions');
      els.shopPanel = $('shop-panel');
      els.trainPanel = $('train-panel');
      els.actionBar = $('action-bar');
      els.battleHud = $('battle-hud');
      els.battleTray = $('battle-tray');
      els.overlay = $('result-overlay');
      els.toasts = $('toasts');

      buildHudTop();
      buildHudActions();
      buildShopPanel();
      buildTrainPanel();
      buildBattleHud();
      buildBattleTray();

      abSig = null;
      queueSig = null;
      selectedTroop = null;
      initialized = true;
    },

    refresh: function () {
      if (!initialized || !game) return;
      if (game.mode === 'battle' && game.battle) {
        refreshBattle();
      } else {
        refreshHud();
        refreshShop();
        refreshTrain();
        refreshActionBar();
      }
    },

    toast: function (msg) {
      var box = els.toasts || $('toasts');
      if (!box || !msg) return;
      var t = mk('div', 'toast', String(msg));
      box.appendChild(t);
      while (box.children.length > 3) box.removeChild(box.firstChild);
      setTimeout(function () {
        t.classList.add('toast-out');
        setTimeout(function () {
          if (t.parentNode) t.parentNode.removeChild(t);
        }, 350);
      }, 2200);
    },

    showVillageUI: function () {
      show(els.hudTop);
      show(els.hudActions);
      hide(els.battleHud);
      hide(els.battleTray);
      hide(els.overlay);
      if (refs.settingsMenu) hide(refs.settingsMenu);
      api.closePanels();
      api.refresh();
    },

    showBattleUI: function () {
      hide(els.hudTop);
      hide(els.hudActions);
      hide(els.actionBar);
      hide(els.overlay);
      api.closePanels();
      show(els.battleHud);
      show(els.battleTray);
      selectedTroop = null;
      api.getSelectedTroopType(); // pick first available
      refreshBattle();
    },

    showBattleResult: function (summary) {
      var ov = els.overlay || $('result-overlay');
      if (!ov) return;
      if (!summary && typeof Battle !== 'undefined' && Battle.getSummary) {
        try { summary = Battle.getSummary(); } catch (e) {}
      }
      if (!summary) return;
      clearNode(ov);

      var card = mk('div', 'result-card ' + (summary.result === 'victory' ? 'victory' : 'defeat'));
      card.appendChild(mk('h1', 'result-title',
        summary.result === 'victory' ? 'VICTORY!' : 'DEFEAT'));

      var starsRow = mk('div', 'result-stars');
      for (var i = 0; i < 3; i++) {
        starsRow.appendChild(mk('span', 'result-star' + (i < (summary.stars || 0) ? ' lit' : ''), '★'));
      }
      card.appendChild(starsRow);

      var stats = mk('div', 'result-stats');
      function statRow(label, valNode) {
        var r = mk('div', 'result-row');
        r.appendChild(mk('span', 'result-label', label));
        r.appendChild(valNode);
        stats.appendChild(r);
      }
      statRow('Destruction', mk('span', 'result-val', (summary.destructionPct || 0) + '%'));
      var lootVal = mk('span', 'result-val');
      lootVal.appendChild(mk('span', 'cost-gold', CUR_ICON.gold + ' +' + fmt(summary.loot ? summary.loot.gold : 0)));
      lootVal.appendChild(mk('span', 'cost-elixir', ' ' + CUR_ICON.elixir + ' +' + fmt(summary.loot ? summary.loot.elixir : 0)));
      statRow('Loot', lootVal);
      var td = summary.trophyDelta || 0;
      statRow('Trophies', mk('span', 'result-val ' + (td >= 0 ? 'trophy-up' : 'trophy-down'),
        (td >= 0 ? '+' : '') + td + ' 🏆'));
      if (typeof summary.timeUsedSec === 'number') {
        statRow('Time', mk('span', 'result-val', fmtClock(summary.timeUsedSec * 1000)));
      }
      card.appendChild(stats);

      var cont = mk('button', 'btn big-btn continue-btn', 'Continue');
      cont.addEventListener('click', function () {
        if (typeof Battle !== 'undefined' && Battle.finish) { try { Battle.finish(); } catch (e) {} }
        api.showVillageUI();
        if (typeof Iso !== 'undefined' && Iso.centerOnGrid) { try { Iso.centerOnGrid(20, 20); } catch (e2) {} }
        api.refresh();
      });
      card.appendChild(cont);

      ov.appendChild(card);
      show(ov);
    },

    closePanels: function () {
      hide(els.shopPanel);
      hide(els.trainPanel);
      if (refs.settingsMenu) hide(refs.settingsMenu);
    },

    getSelectedTroopType: function () {
      if (!game || !game.army) return null;
      if (selectedTroop && (game.army[selectedTroop] || 0) > 0) return selectedTroop;
      for (var i = 0; i < TROOP_ORDER.length; i++) {
        var t = TROOP_ORDER[i];
        if ((game.army[t] || 0) > 0) { selectedTroop = t; return t; }
      }
      selectedTroop = null;
      return null;
    }
  };

  return api;
})();
