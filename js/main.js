/* Clash Lite — js/main.js
 * Global: Main (integrator).
 * Boot sequence, requestAnimationFrame loop with a fixed-step simulation
 * accumulator (50 ms ticks), ALL canvas input (pan / zoom / click routing),
 * offline catch-up, autosave. The ONLY file with top-level execution: a
 * DOMContentLoaded listener (boots immediately if the DOM is already ready).
 */

var Main = (function () {
  'use strict';

  var canvas = null;
  var booted = false;

  // loop state
  var lastTs = null;        // last rAF timestamp
  var acc = 0;              // fixed-step accumulator (ms)
  var lastWallMs = 0;       // last frame wall-clock (Date.now())
  var refreshAccMs = 0;     // UI.refresh throttle
  var autosaveTimer = null;

  // input state
  var pointerDown = false;
  var dragging = false;
  var downX = 0, downY = 0;     // canvas coords at pointerdown
  var lastX = 0, lastY = 0;     // last pointer position (for pan deltas)
  var DRAG_THRESHOLD = 6;       // px of total movement before a press becomes a drag

  /* ------------------------------------------------------------------ */
  /* small guards                                                        */
  /* ------------------------------------------------------------------ */

  function has(name) {
    /* global window */
    try { return typeof window !== 'undefined' && typeof window[name] !== 'undefined' && window[name]; }
    catch (e) { return false; }
  }

  function cfg(key, fallback) {
    if (typeof CONFIG === 'undefined' || !CONFIG) return fallback;
    return (CONFIG[key] !== undefined) ? CONFIG[key] : fallback;
  }

  function tickMs() {
    var b = cfg('battle', null);
    return (b && b.tickMs) ? b.tickMs : 50;
  }

  function toast(msg) {
    if (has('UI') && UI.toast) { try { UI.toast(msg); } catch (e) {} }
  }

  function refreshUI() {
    if (has('UI') && UI.refresh) { try { UI.refresh(); } catch (e) {} }
  }

  function saveGame() {
    if (has('State') && State.save) { try { State.save(); } catch (e) {} }
  }

  function toastForReason(reason, currency) {
    switch (reason) {
      case 'cost': return 'Not enough ' + (currency === 'elixir' ? 'elixir' : 'gold');
      case 'builders': return 'All builders are busy';
      case 'count': return 'Maximum number built';
      case 'occupied': return "Can't place it there";
      case 'no-deploy': return "Can't deploy there";
      case 'no-troops': return 'No troops of that type left';
      case 'no-army': return 'Train some troops first!';
      case 'mode': return 'Not available right now';
      default: return "Can't do that";
    }
  }

  /* ------------------------------------------------------------------ */
  /* canvas sizing                                                       */
  /* ------------------------------------------------------------------ */

  function sizeCanvas() {
    if (!canvas) return;
    var w = (typeof window !== 'undefined' && window.innerWidth) ? window.innerWidth : 1280;
    var h = (typeof window !== 'undefined' && window.innerHeight) ? window.innerHeight : 800;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    if (has('Iso') && Iso.resize) { try { Iso.resize(w, h); } catch (e) {} }
  }

  // Pointer event -> canvas-local coordinates.
  function canvasXY(e) {
    var x = e.clientX, y = e.clientY;
    if (canvas && canvas.getBoundingClientRect) {
      try {
        var r = canvas.getBoundingClientRect();
        x -= r.left;
        y -= r.top;
      } catch (err) {}
    }
    return { x: x, y: y };
  }

  /* ------------------------------------------------------------------ */
  /* offline / hidden-tab catch-up                                       */
  /* ------------------------------------------------------------------ */

  function runCatchUp(elapsedMs) {
    var capMs = cfg('OFFLINE_CAP_MS', 86400000);
    var el = Math.min(Math.max(0, elapsedMs || 0), capMs);
    if (el <= 0) return false;
    var changed = false;
    if (has('Economy') && Economy.catchUp) { try { Economy.catchUp(el); } catch (e1) {} }
    if (has('Buildings') && Buildings.catchUp) { try { changed = Buildings.catchUp(el) || changed; } catch (e2) {} }
    if (has('Army') && Army.catchUp) { try { changed = Army.catchUp(el) || changed; } catch (e3) {} }
    return changed;
  }

  /* ------------------------------------------------------------------ */
  /* main loop                                                           */
  /* ------------------------------------------------------------------ */

  function frame(ts) {
    try { step(ts); } catch (e) {
      if (typeof console !== 'undefined' && console.error) console.error('Main loop error:', e);
    }
    if (typeof requestAnimationFrame !== 'undefined') requestAnimationFrame(frame);
  }

  function step(ts) {
    if (typeof ts !== 'number' || !isFinite(ts)) ts = 0;

    var nowWall = Date.now();
    var wallGap = nowWall - lastWallMs;
    lastWallMs = nowWall;

    if (lastTs === null) {
      // first frame (or resumed after a visibility catch-up): no sim step
      lastTs = ts;
      acc = 0;
    } else if (wallGap > 2000) {
      // the tab was frozen/hidden: treat the gap as offline time instead of
      // fast-forwarding the fixed-step loop (battles simply pause)
      var changed = runCatchUp(wallGap);
      lastTs = ts;
      acc = 0;
      if (changed) saveGame();
      refreshUI();
    } else {
      var dt = ts - lastTs;
      lastTs = ts;
      if (dt < 0) dt = 0;
      if (dt > 250) dt = 250;
      acc += dt;

      var TICK = tickMs();
      var dirty = false;
      var g = (typeof game !== 'undefined') ? game : null;
      while (acc >= TICK) {
        acc -= TICK;
        if (g && g.mode === 'battle' && g.battle && !g.battle.ended &&
            has('Battle') && Battle.tick) {
          Battle.tick(TICK);
        }
        // always run the village sim (production/construction/training
        // continue during battles)
        var b1 = (has('Buildings') && Buildings.tick) ? Buildings.tick(TICK) : false;
        var b2 = (has('Economy') && Economy.tick) ? Economy.tick(TICK) : false;
        var b3 = (has('Army') && Army.tick) ? Army.tick(TICK) : false;
        if (b1 || b2 || b3) dirty = true;
      }
      if (dirty) {
        saveGame();
        refreshUI();
      }
    }

    // battle just ended -> show the result overlay exactly once
    var gg = (typeof game !== 'undefined') ? game : null;
    if (gg && gg.battle && gg.battle.ended && !gg.battle.resultShown) {
      gg.battle.resultShown = true;
      if (has('UI') && UI.showBattleResult) {
        var summary = (has('Battle') && Battle.getSummary) ? Battle.getSummary() : null;
        try { UI.showBattleResult(summary); } catch (e) {}
      }
      refreshUI();
    }

    if (has('Render') && Render.draw) Render.draw(ts);

    // throttled UI repaint (~5 Hz)
    refreshAccMs += wallGap > 0 && wallGap < 2000 ? wallGap : 16;
    if (refreshAccMs >= 200) {
      refreshAccMs = 0;
      refreshUI();
    }
  }

  /* ------------------------------------------------------------------ */
  /* click routing                                                       */
  /* ------------------------------------------------------------------ */

  function handleClick(sx, sy) {
    var g = (typeof game !== 'undefined') ? game : null;
    if (!g) return;

    /* ---------- battle mode: deploy the selected troop ---------- */
    if (g.mode === 'battle') {
      if (!g.battle || g.battle.ended) return;
      var type = (has('UI') && UI.getSelectedTroopType) ? UI.getSelectedTroopType() : null;
      if (!type) { toast('No troops left'); return; }
      if (!has('Battle') || !Battle.deploy || !has('Iso') || !Iso.screenToGrid) return;
      var gp = Iso.screenToGrid(sx, sy);
      var r = Battle.deploy(gp.x, gp.y, type);
      if (r && r.ok) {
        refreshUI();
      } else {
        toast(toastForReason(r ? r.reason : 'invalid'));
      }
      return;
    }

    /* ---------- village mode ---------- */
    if (!has('Buildings')) return;

    // active placement/move session -> try to confirm at the ghost position
    var session = Buildings.getPlacement ? Buildings.getPlacement() : null;
    if (session) {
      var placedType = session.type;
      var res = Buildings.confirmPlacement ? Buildings.confirmPlacement() : { ok: false, reason: 'invalid' };
      if (res && res.ok) {
        saveGame();
        refreshUI();
        // wall chain-building: immediately start placing the next wall
        if (placedType === 'wall' && Buildings.startPlacement) {
          var again = Buildings.startPlacement('wall');
          if (again && again.ok && Buildings.moveGhost && has('Iso') && Iso.screenToGrid) {
            var wg = Iso.screenToGrid(sx, sy);
            Buildings.moveGhost(wg.x - session.size / 2, wg.y - session.size / 2);
          }
        }
      } else {
        var cur = null;
        if (typeof CONFIG !== 'undefined' && CONFIG.buildings && CONFIG.buildings[placedType]) {
          var lv1 = CONFIG.buildings[placedType].levels[0];
          if (lv1) cur = lv1.currency;
        }
        toast(toastForReason(res ? res.reason : 'invalid', cur));
      }
      return;
    }

    // plain click: select building / collect from collectors
    if (!has('Iso') || !Iso.pickTile) return;
    var t = Iso.pickTile(sx, sy);
    var b = Buildings.getAt ? Buildings.getAt(t.x, t.y) : null;
    g.selectedId = b ? b.id : null;
    if (b) {
      var def = (typeof CONFIG !== 'undefined' && CONFIG.buildings) ? CONFIG.buildings[b.type] : null;
      if (def && def.produces && (b.stored || 0) >= 1 && has('Economy') && Economy.collect) {
        var got = Economy.collect(b.id);
        if (got && got.amount > 0) {
          if (has('Render') && Render.addFloatingText) {
            var col = (typeof CONFIG !== 'undefined' && CONFIG.colors)
              ? (got.currency === 'elixir' ? CONFIG.colors.elixir : CONFIG.colors.gold)
              : '#ffffff';
            Render.addFloatingText(b.x + def.size / 2, b.y + def.size / 2, '+' + got.amount, col);
          }
          saveGame();
        }
      }
    }
    refreshUI();
  }

  function cancelActions() {
    if (has('Buildings') && Buildings.cancelPlacement) Buildings.cancelPlacement();
    if (has('UI') && UI.closePanels) UI.closePanels();
    var g = (typeof game !== 'undefined') ? game : null;
    if (g) g.selectedId = null;
    refreshUI();
  }

  /* ------------------------------------------------------------------ */
  /* input wiring                                                        */
  /* ------------------------------------------------------------------ */

  function onPointerDown(e) {
    if (e.button !== undefined && e.button !== 0) return; // primary button only
    var p = canvasXY(e);
    pointerDown = true;
    dragging = false;
    downX = p.x; downY = p.y;
    lastX = p.x; lastY = p.y;
    if (canvas.setPointerCapture && e.pointerId !== undefined) {
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    }
  }

  function onPointerMove(e) {
    var p = canvasXY(e);

    if (pointerDown) {
      if (!dragging) {
        var mx = p.x - downX, my = p.y - downY;
        if (Math.sqrt(mx * mx + my * my) > DRAG_THRESHOLD) dragging = true;
      }
      if (dragging && has('Iso') && Iso.panBy) {
        Iso.panBy(p.x - lastX, p.y - lastY);
      }
    }

    // placement ghost follows the cursor (centered under it) unless panning
    if (!dragging && has('Buildings') && Buildings.getPlacement && Buildings.moveGhost) {
      var session = Buildings.getPlacement();
      if (session && has('Iso') && Iso.screenToGrid) {
        var gp = Iso.screenToGrid(p.x, p.y);
        Buildings.moveGhost(gp.x - session.size / 2, gp.y - session.size / 2);
      }
    }

    lastX = p.x; lastY = p.y;
  }

  function onPointerUp(e) {
    if (e.button !== undefined && e.button !== 0) return;
    if (!pointerDown) return;
    var wasDrag = dragging;
    pointerDown = false;
    dragging = false;
    if (canvas.releasePointerCapture && e.pointerId !== undefined) {
      try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
    }
    if (wasDrag) return; // a pan, not a click
    var p = canvasXY(e);
    handleClick(p.x, p.y);
  }

  function onPointerCancel() {
    pointerDown = false;
    dragging = false;
  }

  function onWheel(e) {
    if (e.preventDefault) e.preventDefault();
    if (!has('Iso') || !Iso.zoomAt) return;
    var p = canvasXY(e);
    var factor = (e.deltaY < 0) ? 1.15 : (1 / 1.15);
    Iso.zoomAt(p.x, p.y, factor);
  }

  function onContextMenu(e) {
    if (e.preventDefault) e.preventDefault();
    cancelActions();
    return false;
  }

  function onKeyDown(e) {
    var key = e.key || '';
    if (key === 'Escape' || key === 'Esc') {
      cancelActions();
    } else if (key === '+' || key === '=') {
      if (has('Iso') && Iso.zoomAt && canvas) Iso.zoomAt(canvas.width / 2, canvas.height / 2, 1.15);
    } else if (key === '-' || key === '_') {
      if (has('Iso') && Iso.zoomAt && canvas) Iso.zoomAt(canvas.width / 2, canvas.height / 2, 1 / 1.15);
    }
  }

  function wireInput() {
    if (!canvas || !canvas.addEventListener) return;
    var hasPointer = (typeof window !== 'undefined') && ('onpointerdown' in window);
    if (hasPointer) {
      canvas.addEventListener('pointerdown', onPointerDown);
      canvas.addEventListener('pointermove', onPointerMove);
      canvas.addEventListener('pointerup', onPointerUp);
      canvas.addEventListener('pointercancel', onPointerCancel);
      canvas.addEventListener('pointerleave', function () { if (!pointerDown) onPointerCancel(); });
    } else {
      canvas.addEventListener('mousedown', onPointerDown);
      canvas.addEventListener('mousemove', onPointerMove);
      canvas.addEventListener('mouseup', onPointerUp);
      canvas.addEventListener('mouseleave', onPointerCancel);
    }
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', onContextMenu);
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('keydown', onKeyDown);
    }
  }

  /* ------------------------------------------------------------------ */
  /* lifecycle wiring                                                    */
  /* ------------------------------------------------------------------ */

  function wireLifecycle() {
    if (typeof window === 'undefined' || !window.addEventListener) return;

    window.addEventListener('resize', function () {
      sizeCanvas();
    });

    window.addEventListener('beforeunload', function () {
      saveGame();
    });

    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) {
          saveGame();
          lastWallMs = Date.now(); // freeze reference at hide time
        } else {
          var gap = Date.now() - lastWallMs;
          if (gap > 1000) {
            var changed = runCatchUp(gap);
            if (changed) saveGame();
          }
          lastWallMs = Date.now();
          lastTs = null; // drop the accumulator on the next frame
          refreshUI();
        }
      });
    }

    autosaveTimer = setInterval(function () {
      saveGame();
    }, cfg('AUTOSAVE_MS', 5000));
    void autosaveTimer;
  }

  /* ------------------------------------------------------------------ */
  /* boot                                                                */
  /* ------------------------------------------------------------------ */

  function boot() {
    if (booted) return;
    booted = true;

    canvas = (typeof document !== 'undefined' && document.getElementById)
      ? document.getElementById('game') : null;
    if (!canvas) {
      if (typeof console !== 'undefined' && console.error) {
        console.error('Clash Lite: #game canvas not found — cannot start.');
      }
      return;
    }

    sizeCanvas();
    if (has('Iso') && Iso.init) Iso.init(canvas);
    if (has('Render') && Render.init) Render.init(canvas);

    // load save or start fresh
    var loaded = false;
    if (has('State')) {
      if (State.load) { try { loaded = State.load(); } catch (e) {} }
      if (!loaded && State.newGame) State.newGame();
    }

    // occupancy first, then offline catch-up
    if (has('Buildings') && Buildings.init) Buildings.init();
    if (has('Economy') && Economy.init) Economy.init();
    if (has('Army') && Army.init) Army.init();

    if (loaded && has('State') && State.lastSavedAt) {
      var elapsed = Date.now() - State.lastSavedAt;
      var changed = runCatchUp(elapsed);
      if (changed || elapsed > 5000) saveGame();
    }

    if (has('UI')) {
      if (UI.init) UI.init();
      if (UI.showVillageUI) UI.showVillageUI();
      if (UI.refresh) UI.refresh();
    }

    wireInput();
    wireLifecycle();

    lastWallMs = Date.now();
    lastTs = null;
    acc = 0;
    if (typeof requestAnimationFrame !== 'undefined') {
      requestAnimationFrame(frame);
    }

    // debug handles (globals already exist via var, but make it explicit)
    if (typeof window !== 'undefined') {
      try {
        window.Main = api;
        window.game = (typeof game !== 'undefined') ? game : null;
      } catch (e2) {}
    }
  }

  var api = {
    init: boot,
    // exposed for debugging in the console
    getCanvas: function () { return canvas; }
  };

  /* ---- the one allowed top-level side effect: schedule boot ---- */
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading' && document.addEventListener) {
      document.addEventListener('DOMContentLoaded', boot);
    } else {
      // DOM already parsed (script is at the end of <body> anyway)
      boot();
    }
  }

  return api;
})();
