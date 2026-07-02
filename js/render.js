/* Clash Lite — js/render.js
 * Global: Render — owns the whole canvas scene.
 *
 * Reads `game` + CONFIG, calls Iso.*, Sprites.*, Buildings.getPlacement()
 * (guarded). Never mutates game state — only its own effect lists.
 *
 * Village scene: backdrop -> ground bake (grass checker, faint grid, map edge)
 * -> painter-sorted trees + buildings (wall connections, construction scaffold
 * + progress bar, collect-ready icons, selection ring) -> placement ghost ->
 * effects.
 * Battle scene: backdrop -> ground -> no-deploy red wash (while deploying) ->
 * painter-sorted buildings + troops (rubble, damage, turret facing) ->
 * projectiles (mortar arc + shadow) -> HP bars -> effects.
 */

var Render = (function () {
  'use strict';

  var canvas = null;
  var ctx = null;
  var lastNow = null;
  var lastErrMsg = null;

  // self-managed effects (grid-anchored)
  var texts = [];      // {gx, gy, text, color, age, life, jx}
  var parts = [];      // {gx, gy, px, py, vx, vy, age, life, color, size}
  var rings = [];      // {gx, gy, age, life, color}
  var MAX_TEXTS = 48;
  var MAX_PARTS = 480;
  var MAX_RINGS = 32;

  // cached layers
  var ground = null;             // {cv, wx0, wy0}
  var ndCv = null;               // no-deploy overlay canvas
  var ndRef = null;              // battle object it was baked for
  var trees = null;              // [{gx, gy, seed}]
  var bgGrad = null, bgW = 0, bgH = 0;

  // approximate sprite heights (local px at zoom 1) for bars/icons
  var HEIGHTS = {
    townhall: 112, goldmine: 46, elixircollector: 66, goldstorage: 52,
    elixirstorage: 82, barracks: 58, armycamp: 44, cannon: 42,
    archertower: 100, mortar: 40, wall: 34
  };

  var DEFENSE_TYPES = { cannon: true, archertower: true, mortar: true };

  function cfg() { return (typeof CONFIG !== 'undefined') ? CONFIG : null; }

  function colors() {
    var c = cfg();
    return (c && c.colors) ? c.colors : {};
  }

  function gridSize() {
    var c = cfg();
    return (c && c.GRID_SIZE) ? c.GRID_SIZE : 40;
  }

  function halfTileW() {
    var c = cfg();
    return ((c && c.iso) ? c.iso.tileW : 64) / 2;
  }

  function halfTileH() {
    var c = cfg();
    return ((c && c.iso) ? c.iso.tileH : 32) / 2;
  }

  function buildingSize(type) {
    var c = cfg();
    var def = (c && c.buildings) ? c.buildings[type] : null;
    return (def && def.size) ? def.size : 3;
  }

  function heightOf(type) {
    return HEIGHTS[type] || 50;
  }

  function hash2(x, y) {
    var n = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return (n ^ (n >>> 16)) >>> 0;
  }

  function mulberry(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ------------------------------------------------------------------ */
  /* baked layers                                                        */
  /* ------------------------------------------------------------------ */

  // world-space tile corner (baked at world scale 1)
  function wpt(gx, gy) {
    return { x: (gx - gy) * halfTileW(), y: (gx + gy) * halfTileH() };
  }

  function ensureGround() {
    if (ground) return ground;
    if (typeof document === 'undefined' || !document.createElement) return null;
    var n = gridSize();
    var htw = halfTileW(), hth = halfTileH();
    var pad = 150;
    var wx0 = -n * htw - pad;
    var wy0 = -pad;
    var W = 2 * n * htw + pad * 2;
    var H = 2 * n * hth + pad * 2 + 30;

    var cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    var g = cv.getContext('2d');
    if (!g) return null;

    function P(gx, gy) {
      var p = wpt(gx, gy);
      return { x: p.x - wx0, y: p.y - wy0 };
    }

    var cN = P(0, 0), cE = P(n, 0), cS = P(n, n), cW = P(0, n);
    var cx = cN.x, cy = (cN.y + cS.y) / 2;

    // soft surrounding meadow so the outer trees have something to stand on
    g.save();
    g.translate(cx, cy);
    g.scale(2, 1);
    var rg = g.createRadialGradient(0, 0, n * hth * 0.5, 0, 0, n * hth + pad * 0.95);
    rg.addColorStop(0, 'rgba(74, 104, 56, 0.6)');
    rg.addColorStop(0.75, 'rgba(58, 84, 46, 0.35)');
    rg.addColorStop(1, 'rgba(50, 72, 42, 0)');
    g.fillStyle = rg;
    g.beginPath();
    g.arc(0, 0, n * hth + pad, 0, Math.PI * 2);
    g.fill();
    g.restore();

    // map edge: earthy cliff under-layers
    function edgeDia(off, col) {
      g.beginPath();
      g.moveTo(cN.x, cN.y + off);
      g.lineTo(cE.x, cE.y + off);
      g.lineTo(cS.x, cS.y + off);
      g.lineTo(cW.x, cW.y + off);
      g.closePath();
      g.fillStyle = col;
      g.fill();
    }
    edgeDia(20, '#4c3a26');
    edgeDia(10, '#63482e');

    // base grass
    edgeDia(0, '#79b24b');

    // subtle checker + deterministic patches
    var tx, ty;
    for (ty = 0; ty < n; ty++) {
      for (tx = 0; tx < n; tx++) {
        var hsh = hash2(tx, ty);
        var col = null;
        if (hsh % 13 === 0) col = 'rgba(60, 96, 40, 0.14)';
        else if (hsh % 17 === 0) col = 'rgba(190, 200, 90, 0.1)';
        else if ((tx + ty) % 2 === 0) col = 'rgba(255, 255, 255, 0.035)';
        if (!col) continue;
        var p0 = P(tx, ty), p1 = P(tx + 1, ty), p2 = P(tx + 1, ty + 1), p3 = P(tx, ty + 1);
        g.beginPath();
        g.moveTo(p0.x, p0.y);
        g.lineTo(p1.x, p1.y);
        g.lineTo(p2.x, p2.y);
        g.lineTo(p3.x, p3.y);
        g.closePath();
        g.fillStyle = col;
        g.fill();
      }
    }

    // faint grid lines
    g.strokeStyle = 'rgba(28, 60, 22, 0.12)';
    g.lineWidth = 1;
    g.beginPath();
    var i, a, b;
    for (i = 0; i <= n; i++) {
      a = P(i, 0); b = P(i, n);
      g.moveTo(a.x, a.y); g.lineTo(b.x, b.y);
      a = P(0, i); b = P(n, i);
      g.moveTo(a.x, a.y); g.lineTo(b.x, b.y);
    }
    g.stroke();

    // tiny flowers / pebbles
    for (i = 0; i < 90; i++) {
      var fx = hash2(i, 101) % n + 0.5;
      var fy = hash2(i, 202) % n + 0.5;
      var fp = P(fx, fy);
      g.beginPath();
      g.arc(fp.x, fp.y, 1.6, 0, Math.PI * 2);
      g.fillStyle = (i % 3 === 0) ? 'rgba(246, 236, 150, 0.5)' : 'rgba(255, 255, 255, 0.35)';
      g.fill();
    }

    // crisp map edge outline
    g.beginPath();
    g.moveTo(cN.x, cN.y);
    g.lineTo(cE.x, cE.y);
    g.lineTo(cS.x, cS.y);
    g.lineTo(cW.x, cW.y);
    g.closePath();
    g.strokeStyle = 'rgba(52, 84, 36, 0.9)';
    g.lineWidth = 3;
    g.stroke();
    g.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    g.lineWidth = 1.2;
    g.stroke();

    ground = { cv: cv, wx0: wx0, wy0: wy0 };
    return ground;
  }

  function ensureNoDeploy(battle) {
    if (ndRef === battle && ndCv) return ndCv;
    ndRef = battle;
    ndCv = null;
    if (typeof document === 'undefined' || !document.createElement) return null;
    if (!battle || !battle.noDeploy || !battle.noDeploy.length) return null;
    var n = gridSize();
    var htw = halfTileW(), hth = halfTileH();
    var pad = 6;
    var wx0 = -n * htw - pad, wy0 = -pad;

    var cv = document.createElement('canvas');
    cv.width = 2 * n * htw + pad * 2;
    cv.height = 2 * n * hth + pad * 2;
    var g = cv.getContext('2d');
    if (!g) return null;

    // One compound path for all blocked tiles -> seamless wash.
    g.beginPath();
    for (var ty = 0; ty < n; ty++) {
      for (var tx = 0; tx < n; tx++) {
        if (battle.noDeploy[ty * n + tx] !== 1) continue;
        var p0 = wpt(tx, ty), p1 = wpt(tx + 1, ty), p2 = wpt(tx + 1, ty + 1), p3 = wpt(tx, ty + 1);
        g.moveTo(p0.x - wx0, p0.y - wy0);
        g.lineTo(p1.x - wx0, p1.y - wy0);
        g.lineTo(p2.x - wx0, p2.y - wy0);
        g.lineTo(p3.x - wx0, p3.y - wy0);
        g.closePath();
      }
    }
    g.fillStyle = colors().noDeploy || 'rgba(220, 50, 40, 0.16)';
    g.fill();

    ndCv = cv;
    ndCv._wx0 = wx0;
    ndCv._wy0 = wy0;
    return ndCv;
  }

  function ensureTrees() {
    if (trees) return trees;
    trees = [];
    var rnd = mulberry(1337);
    var n = gridSize();
    var tries = 0;
    while (trees.length < 30 && tries < 500) {
      tries++;
      var gx = -7 + rnd() * (n + 14);
      var gy = -7 + rnd() * (n + 14);
      // strictly outside the buildable square, with a little margin
      if (gx > -1.4 && gx < n + 1.4 && gy > -1.4 && gy < n + 1.4) continue;
      var ok = true;
      for (var i = 0; i < trees.length; i++) {
        var dx = trees[i].gx - gx, dy = trees[i].gy - gy;
        if (dx * dx + dy * dy < 4.5) { ok = false; break; }
      }
      if (!ok) continue;
      trees.push({ gx: gx, gy: gy, seed: Math.floor(rnd() * 1e9) });
    }
    return trees;
  }

  function drawBakedLayer(cv, wx0, wy0, w, h) {
    var cam = Iso.getCamera();
    var z = cam.zoom;
    var sx = (wx0 - cam.x) * z + w / 2;
    var sy = (wy0 - cam.y) * z + h / 2;
    ctx.drawImage(cv, sx, sy, cv.width * z, cv.height * z);
  }

  /* ------------------------------------------------------------------ */
  /* scene helpers                                                       */
  /* ------------------------------------------------------------------ */

  function paintBackdrop(w, h) {
    if (!bgGrad || bgW !== w || bgH !== h) {
      bgGrad = ctx.createLinearGradient(0, 0, 0, h);
      bgGrad.addColorStop(0, '#27403a');
      bgGrad.addColorStop(0.55, '#1c2f2a');
      bgGrad.addColorStop(1, '#131f1e');
      bgW = w; bgH = h;
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);
  }

  function footprintPath(x, y, size) {
    var p0 = Iso.gridToScreen(x, y);
    var p1 = Iso.gridToScreen(x + size, y);
    var p2 = Iso.gridToScreen(x + size, y + size);
    var p3 = Iso.gridToScreen(x, y + size);
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.lineTo(p3.x, p3.y);
    ctx.closePath();
  }

  function drawSelection(b, size, now, zoom) {
    var pulse = 0.55 + 0.35 * Math.sin(now / 170);
    footprintPath(b.x, b.y, size);
    ctx.fillStyle = 'rgba(255, 233, 138, 0.1)';
    ctx.fill();
    ctx.strokeStyle = colors().selection || '#ffe98a';
    ctx.globalAlpha = pulse;
    ctx.lineWidth = Math.max(1.5, 2.6 * zoom);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function wallKey(x, y) { return x * 64 + y; }

  function wallBitsFor(x, y, map) {
    return {
      n: !!map[wallKey(x, y - 1)],
      e: !!map[wallKey(x + 1, y)],
      s: !!map[wallKey(x, y + 1)],
      w: !!map[wallKey(x - 1, y)]
    };
  }

  function drawBarList(bars) {
    for (var i = 0; i < bars.length; i++) {
      var bar = bars[i];
      var bw = Math.max(18, bar.w);
      var bh = 4;
      var x0 = bar.x - bw / 2;
      var y0 = bar.y;
      ctx.fillStyle = 'rgba(8, 10, 14, 0.72)';
      ctx.fillRect(x0 - 1, y0 - 1, bw + 2, bh + 2);
      var frac = bar.frac < 0 ? 0 : (bar.frac > 1 ? 1 : bar.frac);
      var col;
      if (bar.kind === 'build') {
        col = colors().gold || '#f6c945';
      } else {
        col = frac > 0.55 ? (colors().hpHigh || '#5ad95a')
          : frac > 0.28 ? (colors().hpMid || '#f0c030')
            : (colors().hpLow || '#e04b3a');
      }
      ctx.fillStyle = col;
      ctx.fillRect(x0, y0, bw * frac, bh);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x0 - 0.5, y0 - 0.5, bw + 1, bh + 1);
    }
  }

  function drawCollectIcons(icons, now) {
    var C = colors();
    for (var i = 0; i < icons.length; i++) {
      var ic = icons[i];
      var z = ic.z;
      var bob = Math.sin(now / 260 + ic.x * 0.013) * 3.2 * z;
      var x = ic.x;
      var y = ic.y + bob;
      var r = Math.max(5, 7.5 * z);
      if (ic.kind === 'gold') {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = '#c99a1e';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x - r * 0.12, y - r * 0.12, r * 0.72, 0, Math.PI * 2);
        ctx.fillStyle = C.gold || '#f6c945';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x - r * 0.3, y - r * 0.32, r * 0.22, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 250, 220, 0.85)';
        ctx.fill();
      } else {
        // elixir drop
        ctx.beginPath();
        ctx.moveTo(x, y - r * 1.35);
        ctx.quadraticCurveTo(x + r, y - r * 0.25, x + r * 0.66, y + r * 0.42);
        ctx.arc(x, y + r * 0.42, r * 0.66, 0, Math.PI, false);
        ctx.quadraticCurveTo(x - r, y - r * 0.25, x, y - r * 1.35);
        ctx.closePath();
        ctx.fillStyle = C.elixir || '#d96cf0';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x - r * 0.22, y, r * 0.24, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255, 235, 255, 0.8)';
        ctx.fill();
      }
      ctx.strokeStyle = 'rgba(40, 30, 10, 0.5)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  function cullMargin(size, zoom) {
    return (size * 64 + 220) * zoom;
  }

  /* ------------------------------------------------------------------ */
  /* village scene                                                       */
  /* ------------------------------------------------------------------ */

  function drawVillage(g, now, w, h) {
    var cam = Iso.getCamera();
    var z = cam.zoom;
    var timeS = now / 1000;

    var gr = ensureGround();
    if (gr) drawBakedLayer(gr.cv, gr.wx0, gr.wy0, w, h);

    // wall adjacency map
    var wallMap = {};
    var i, b;
    for (i = 0; i < g.buildings.length; i++) {
      b = g.buildings[i];
      if (b.type === 'wall') wallMap[wallKey(b.x, b.y)] = 1;
    }

    // painter list: trees + buildings
    var items = [];
    var tr = ensureTrees();
    for (i = 0; i < tr.length; i++) {
      items.push({ k: tr[i].gx + tr[i].gy + 1, tree: tr[i] });
    }
    for (i = 0; i < g.buildings.length; i++) {
      b = g.buildings[i];
      items.push({ k: b.x + b.y + buildingSize(b.type), b: b });
    }
    items.sort(function (p, q) { return p.k - q.k; });

    var bars = [];
    var icons = [];

    for (i = 0; i < items.length; i++) {
      var it = items[i];
      if (it.tree) {
        var tp = Iso.gridToScreen(it.tree.gx, it.tree.gy);
        var tm = 120 * z;
        if (tp.x < -tm || tp.x > w + tm || tp.y < -tm || tp.y > h + tm) continue;
        Sprites.drawTree(ctx, tp.x, tp.y, z, it.tree.seed);
        continue;
      }
      b = it.b;
      var size = buildingSize(b.type);
      var a = Iso.gridToScreen(b.x + size / 2, b.y + size / 2);
      var m = cullMargin(size, z);
      if (a.x < -m || a.x > w + m || a.y < -m || a.y > h + m) continue;

      if (g.selectedId != null && b.id === g.selectedId) drawSelection(b, size, now, z);

      var opts = { time: timeS };
      if (b.type === 'wall') opts.wallBits = wallBitsFor(b.x, b.y, wallMap);
      var progress = 0;
      if (b.constructing) {
        progress = b.buildTotalMs > 0 ? 1 - b.buildRemainingMs / b.buildTotalMs : 1;
        opts.construction = true;
        opts.progress = progress;
      }
      Sprites.drawBuilding(ctx, b.type, b.level, a.x, a.y, z, opts);

      if (b.constructing) {
        bars.push({
          x: a.x,
          y: a.y - (heightOf(b.type) + 16) * z,
          w: 46 * z,
          frac: progress,
          kind: 'build'
        });
      }

      var def = (cfg() && cfg().buildings) ? cfg().buildings[b.type] : null;
      if (def && def.produces && b.stored >= 10) {
        icons.push({
          x: a.x,
          y: a.y - (heightOf(b.type) + 20) * z,
          z: z,
          kind: def.produces === 'gold' ? 'gold' : 'elixir'
        });
      }
    }

    // placement ghost on top
    if (typeof Buildings !== 'undefined' && Buildings && Buildings.getPlacement) {
      var pl = Buildings.getPlacement();
      if (pl) {
        footprintPath(pl.x, pl.y, pl.size);
        ctx.fillStyle = pl.valid ? (colors().valid || 'rgba(90,220,100,0.45)')
          : (colors().invalid || 'rgba(230,60,50,0.45)');
        ctx.fill();
        ctx.strokeStyle = pl.valid ? 'rgba(120, 240, 130, 0.9)' : 'rgba(240, 80, 70, 0.9)';
        ctx.lineWidth = Math.max(1.2, 2 * z);
        ctx.stroke();
        var ga = Iso.gridToScreen(pl.x + pl.size / 2, pl.y + pl.size / 2);
        var gOpts = {
          tint: pl.valid ? 'valid' : 'invalid',
          time: timeS
        };
        if (pl.type === 'wall') gOpts.wallBits = wallBitsFor(pl.x, pl.y, wallMap);
        Sprites.drawBuilding(ctx, pl.type, Math.max(1, pl.level || 1), ga.x, ga.y, z, gOpts);
      }
    }

    drawCollectIcons(icons, now);
    drawBarList(bars);
  }

  /* ------------------------------------------------------------------ */
  /* battle scene                                                        */
  /* ------------------------------------------------------------------ */

  function drawBattle(g, now, w, h) {
    var bt = g.battle;
    var cam = Iso.getCamera();
    var z = cam.zoom;
    var timeS = now / 1000;

    var gr = ensureGround();
    if (gr) drawBakedLayer(gr.cv, gr.wx0, gr.wy0, w, h);

    // red wash over no-deploy tiles while troops can still be deployed
    if (!bt.ended) {
      var nd = ensureNoDeploy(bt);
      if (nd) drawBakedLayer(nd, nd._wx0, nd._wy0, w, h);
    }

    var buildings = bt.buildings || [];
    var troops = bt.troops || [];
    var i, b;

    // alive-wall adjacency map (destroyed walls lose their connections)
    var wallMap = {};
    for (i = 0; i < buildings.length; i++) {
      b = buildings[i];
      if (b.type === 'wall' && !b.destroyed) wallMap[wallKey(b.x, b.y)] = 1;
    }

    var items = [];
    var tr = ensureTrees();
    for (i = 0; i < tr.length; i++) {
      items.push({ k: tr[i].gx + tr[i].gy + 1, tree: tr[i] });
    }
    for (i = 0; i < buildings.length; i++) {
      b = buildings[i];
      items.push({ k: b.x + b.y + (b.size || buildingSize(b.type)), b: b });
    }
    for (i = 0; i < troops.length; i++) {
      items.push({ k: troops[i].x + troops[i].y + 1, t: troops[i] });
    }
    items.sort(function (p, q) { return p.k - q.k; });

    var bars = [];

    for (i = 0; i < items.length; i++) {
      var it = items[i];
      if (it.tree) {
        var tp = Iso.gridToScreen(it.tree.gx, it.tree.gy);
        var tm = 120 * z;
        if (tp.x < -tm || tp.x > w + tm || tp.y < -tm || tp.y > h + tm) continue;
        Sprites.drawTree(ctx, tp.x, tp.y, z, it.tree.seed);
        continue;
      }
      if (it.t) {
        var t = it.t;
        var pp = Iso.gridToScreen(t.x, t.y);
        var mm = 140 * z;
        if (pp.x < -mm || pp.x > w + mm || pp.y < -mm || pp.y > h + mm) continue;
        Sprites.drawTroop(ctx, t.type, pp.x, pp.y, z, {
          facing: t.facing,
          walkPhase: t.walkPhase,
          moving: t.state === 'moving',
          attacking: t.state === 'attacking',
          time: timeS
        });
        if (t.maxHp > 0 && t.hp < t.maxHp && t.hp > 0) {
          bars.push({
            x: pp.x,
            y: pp.y - (t.type === 'giant' ? 46 : 34) * z,
            w: 24 * z,
            frac: t.hp / t.maxHp,
            kind: 'hp'
          });
        }
        continue;
      }

      b = it.b;
      var size = b.size || buildingSize(b.type);
      var a = Iso.gridToScreen(b.x + size / 2, b.y + size / 2);
      var m = cullMargin(size, z);
      if (a.x < -m || a.x > w + m || a.y < -m || a.y > h + m) continue;

      var opts = { time: timeS };
      if (b.destroyed) {
        opts.destroyed = true;
      } else {
        if (b.maxHp > 0) opts.hpFrac = b.hp / b.maxHp;
        if (DEFENSE_TYPES[b.type]) opts.facing = b.facing;
        if (b.type === 'wall') opts.wallBits = wallBitsFor(b.x, b.y, wallMap);
      }
      Sprites.drawBuilding(ctx, b.type, b.level, a.x, a.y, z, opts);

      if (!b.destroyed && b.maxHp > 0 && b.hp < b.maxHp) {
        bars.push({
          x: a.x,
          y: a.y - (heightOf(b.type) + 14) * z,
          w: (size * 14 + 18) * z,
          frac: b.hp / b.maxHp,
          kind: 'hp'
        });
      }
    }

    // projectiles
    var projectiles = bt.projectiles || [];
    for (i = 0; i < projectiles.length; i++) {
      var p = projectiles[i];
      var sp = Iso.gridToScreen(p.x, p.y);
      var st = Iso.gridToScreen(p.tx, p.ty);
      var ang = Math.atan2(st.y - sp.y, st.x - sp.x);
      var mp = 80 * z;
      if (sp.x < -mp || sp.x > w + mp || sp.y < -mp || sp.y > h + mp) continue;
      if (p.kind === 'mortar') {
        // ground shadow + arcing shell
        ctx.beginPath();
        ctx.ellipse(sp.x, sp.y, 5 * z, 2.4 * z, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(10, 16, 8, 0.3)';
        ctx.fill();
        var lift = Math.sin((p.progress || 0) * Math.PI) * 48 * z;
        Sprites.drawProjectile(ctx, 'mortar', sp.x, sp.y - lift, z, { angle: ang });
      } else {
        Sprites.drawProjectile(ctx, p.kind, sp.x, sp.y, z, { angle: ang });
      }
    }

    drawBarList(bars);
  }

  /* ------------------------------------------------------------------ */
  /* effects                                                             */
  /* ------------------------------------------------------------------ */

  function stepEffects(dtMs) {
    var i;
    for (i = texts.length - 1; i >= 0; i--) {
      texts[i].age += dtMs;
      if (texts[i].age >= texts[i].life) texts.splice(i, 1);
    }
    for (i = parts.length - 1; i >= 0; i--) {
      var p = parts[i];
      p.age += dtMs;
      if (p.age >= p.life) { parts.splice(i, 1); continue; }
      var dt = dtMs / 1000;
      p.px += p.vx * dt;
      p.py += p.vy * dt;
      p.vy += 260 * dt;   // gravity in local px/s^2
    }
    for (i = rings.length - 1; i >= 0; i--) {
      rings[i].age += dtMs;
      if (rings[i].age >= rings[i].life) rings.splice(i, 1);
    }
  }

  function drawEffects(now, w, h) {
    var cam = Iso.getCamera();
    var z = cam.zoom;
    var i;

    // splash / burst rings
    for (i = 0; i < rings.length; i++) {
      var r = rings[i];
      var sp = Iso.gridToScreen(r.gx, r.gy);
      if (sp.x < -150 || sp.x > w + 150 || sp.y < -150 || sp.y > h + 150) continue;
      var t = r.age / r.life;
      ctx.beginPath();
      ctx.ellipse(sp.x, sp.y, (8 + 50 * t) * z, (4 + 25 * t) * z, 0, 0, Math.PI * 2);
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = (1 - t) * 0.55;
      ctx.lineWidth = Math.max(1, 3 * z * (1 - t) + 0.5);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // particles
    for (i = 0; i < parts.length; i++) {
      var p = parts[i];
      var pp = Iso.gridToScreen(p.gx, p.gy);
      var x = pp.x + p.px * z;
      var y = pp.y + p.py * z;
      if (x < -60 || x > w + 60 || y < -60 || y > h + 60) continue;
      var pt = p.age / p.life;
      var s = Math.max(1, p.size * (1 - pt * 0.55) * z);
      ctx.globalAlpha = 1 - pt;
      ctx.fillStyle = p.color;
      ctx.fillRect(x - s / 2, y - s / 2, s, s);
    }
    ctx.globalAlpha = 1;

    // floating texts
    if (texts.length) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      for (i = 0; i < texts.length; i++) {
        var ft = texts[i];
        var tp = Iso.gridToScreen(ft.gx, ft.gy);
        var t2 = ft.age / ft.life;
        var x2 = tp.x + ft.jx * z;
        var y2 = tp.y - 26 * z - t2 * 44 * Math.max(0.7, z);
        if (x2 < -120 || x2 > w + 120 || y2 < -60 || y2 > h + 60) continue;
        var pop = t2 < 0.12 ? 0.72 + (t2 / 0.12) * 0.28 : 1;
        var px2 = Math.max(11, 15 * z) * pop;
        ctx.font = '700 ' + px2.toFixed(1) + 'px "Trebuchet MS", Verdana, sans-serif';
        ctx.globalAlpha = t2 < 0.7 ? 1 : (1 - t2) / 0.3;
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(20, 16, 8, 0.8)';
        ctx.strokeText(ft.text, x2, y2);
        ctx.fillStyle = ft.color;
        ctx.fillText(ft.text, x2, y2);
      }
      ctx.globalAlpha = 1;
    }
  }

  /* ------------------------------------------------------------------ */
  /* public API                                                          */
  /* ------------------------------------------------------------------ */

  var api = {

    init: function (cv) {
      canvas = cv || null;
      ctx = (canvas && canvas.getContext) ? canvas.getContext('2d') : null;
      lastNow = null;
      lastErrMsg = null;
    },

    /* Draw the full frame for the current game.mode. Never throws. */
    draw: function (nowMs) {
      if (!ctx || !canvas) return;
      var now = (typeof nowMs === 'number' && isFinite(nowMs)) ? nowMs : 0;
      var dt = (lastNow == null) ? 16 : Math.max(0, Math.min(100, now - lastNow));
      lastNow = now;
      stepEffects(dt);

      var w = canvas.width || 0;
      var h = canvas.height || 0;
      if (w <= 0 || h <= 0) return;

      paintBackdrop(w, h);

      var g = (typeof game !== 'undefined') ? game : null;
      if (!g) return;

      try {
        if (g.mode === 'battle' && g.battle) drawBattle(g, now, w, h);
        else drawVillage(g, now, w, h);
        drawEffects(now, w, h);
      } catch (e) {
        var msg = (e && e.message) ? e.message : String(e);
        if (msg !== lastErrMsg) {
          lastErrMsg = msg;
          if (typeof console !== 'undefined' && console.error) console.error('Render error:', e);
        }
      }
    },

    /* Floating text at a GRID position; drifts up ~1s and fades. */
    addFloatingText: function (gx, gy, text, color) {
      if (typeof gx !== 'number' || !isFinite(gx) || typeof gy !== 'number' || !isFinite(gy)) return;
      texts.push({
        gx: gx, gy: gy,
        text: String(text == null ? '' : text),
        color: color || '#ffffff',
        age: 0,
        life: 1000,
        jx: (Math.random() - 0.5) * 14
      });
      if (texts.length > MAX_TEXTS) texts.shift();
    },

    /* Small particles bursting from a grid point (~0.6s life, gravity). */
    addParticleBurst: function (gx, gy, color, count) {
      if (typeof gx !== 'number' || !isFinite(gx) || typeof gy !== 'number' || !isFinite(gy)) return;
      var n = (typeof count === 'number' && isFinite(count) && count > 0)
        ? Math.min(Math.floor(count), 48) : 12;
      var col = color || '#e0d8c8';
      for (var i = 0; i < n; i++) {
        var ang = Math.random() * Math.PI * 2;
        var sp = 34 + Math.random() * 88;
        parts.push({
          gx: gx, gy: gy,
          px: 0, py: -5,
          vx: Math.cos(ang) * sp,
          vy: Math.sin(ang) * sp * 0.5 - (36 + Math.random() * 70),
          age: 0,
          life: 420 + Math.random() * 300,
          color: col,
          size: 2.6 + Math.random() * 2.4
        });
      }
      if (parts.length > MAX_PARTS) parts.splice(0, parts.length - MAX_PARTS);
      // one expanding splash ring per burst
      rings.push({ gx: gx, gy: gy, age: 0, life: 430, color: col });
      if (rings.length > MAX_RINGS) rings.shift();
    },

    /* Drop all queued effects (battle start/finish). */
    clearEffects: function () {
      texts.length = 0;
      parts.length = 0;
      rings.length = 0;
    }
  };

  return api;
})();
