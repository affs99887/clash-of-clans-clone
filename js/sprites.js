/* Clash Lite — js/sprites.js
 * Global: Sprites — stateless procedural canvas art.
 *
 * Every function draws into the given ctx in SCREEN space. Art is authored
 * against tile = 64x32 px at zoom 1; each entry point translates to (sx, sy)
 * and scales by zoom, then draws in "local px". Building anchor = screen point
 * of the footprint CENTER; troop anchor = screen point of the FEET.
 * No save/restore leaks. Reads CONFIG only (lazily, never at load time).
 */

var Sprites = (function () {
  'use strict';

  var HTW = 32;   // half tile width at zoom 1
  var HTH = 16;   // half tile height at zoom 1

  /* ------------------------------------------------------------------ */
  /* palette + small utilities                                           */
  /* ------------------------------------------------------------------ */

  var P = null;
  var shadeCache = {};

  function pal() {
    if (P) return P;
    var cc = (typeof CONFIG !== 'undefined' && CONFIG.colors) ? CONFIG.colors : {};
    P = {
      gold: cc.gold || '#f6c945',
      goldD: '#c99a1e',
      elixir: cc.elixir || '#d96cf0',
      elixirD: '#a742c4',
      validTint: cc.valid || 'rgba(90, 220, 100, 0.45)',
      invalidTint: cc.invalid || 'rgba(230, 60, 50, 0.45)',
      stone: '#b3a894',
      stoneL: '#cfc6b4',
      stoneD: '#8b8271',
      wood: '#9a6b3c',
      woodL: '#bd8d57',
      woodD: '#6f4a24',
      roof: '#cc4636',
      metal: '#4b515c',
      metalD: '#2d3138',
      dark: '#23252c',
      skin: '#eab984',
      skinD: '#c4915c',
      dirt: '#96703f',
      dirtD: '#7a5426',
      cream: '#e8dcae',
      olive: '#8c9a58',
      leaf: '#4e9040',
      leafD: '#39702e'
    };
    return P;
  }

  // Per-level accent ramps (level 1..5).
  var TRIM = ['#8a7a5c', '#b08d57', '#c9d2da', '#f6c945', '#ffd84d'];
  var BANNER = ['#cc4636', '#cc4636', '#3f7fd9', '#8a4fd0', '#f2b632'];

  function shade(col, f) {
    var key = col + '|' + f;
    var hit = shadeCache[key];
    if (hit) return hit;
    var r = parseInt(col.substr(1, 2), 16);
    var g = parseInt(col.substr(3, 2), 16);
    var b = parseInt(col.substr(5, 2), 16);
    if (f >= 0) {
      r += (255 - r) * f; g += (255 - g) * f; b += (255 - b) * f;
    } else {
      r *= 1 + f; g *= 1 + f; b *= 1 + f;
    }
    var out = 'rgb(' + Math.round(r) + ',' + Math.round(g) + ',' + Math.round(b) + ')';
    shadeCache[key] = out;
    return out;
  }

  function clamp01(v) {
    if (typeof v !== 'number' || !isFinite(v)) return 0;
    return v < 0 ? 0 : (v > 1 ? 1 : v);
  }

  // Tiny deterministic RNG for rubble/trees.
  function lcg(seed) {
    var s = (seed | 0) ^ 0x2545f491;
    return function () {
      s = (Math.imul(s, 1664525) + 1013904223) | 0;
      return ((s >>> 8) % 100000) / 100000;
    };
  }

  // Grid-space offset (tiles) -> local px offset (same mapping as Iso, zoom 1).
  function gpt(gx, gy) {
    return { x: (gx - gy) * HTW, y: (gx + gy) * HTH };
  }

  // Grid-space angle -> screen-space angle.
  function gridAngleToScreen(a) {
    var dx = Math.cos(a) - Math.sin(a);
    var dy = (Math.cos(a) + Math.sin(a)) * 0.5;
    return Math.atan2(dy, dx);
  }

  /* ------------------------------------------------------------------ */
  /* geometry helpers (local px, y down, ground at y = 0)                */
  /* ------------------------------------------------------------------ */

  function diaPath(ctx, cx, cy, hw, hh) {
    ctx.beginPath();
    ctx.moveTo(cx, cy - hh);
    ctx.lineTo(cx + hw, cy);
    ctx.lineTo(cx, cy + hh);
    ctx.lineTo(cx - hw, cy);
    ctx.closePath();
  }

  function fillDia(ctx, cx, cy, hw, hh, col) {
    diaPath(ctx, cx, cy, hw, hh);
    ctx.fillStyle = col;
    ctx.fill();
  }

  function quad(ctx, x0, y0, x1, y1, x2, y2, x3, y3, col) {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.lineTo(x3, y3);
    ctx.closePath();
    ctx.fillStyle = col;
    ctx.fill();
  }

  function tri(ctx, x0, y0, x1, y1, x2, y2, col) {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.closePath();
    ctx.fillStyle = col;
    ctx.fill();
  }

  function circle(ctx, x, y, r, col) {
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.4, r), 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
  }

  function ellipse(ctx, x, y, rx, ry, col) {
    ctx.beginPath();
    ctx.ellipse(x, y, Math.max(0.4, rx), Math.max(0.4, ry), 0, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
  }

  function line(ctx, x0, y0, x1, y1, col, w) {
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.strokeStyle = col;
    ctx.lineWidth = w || 1;
    ctx.stroke();
  }

  /* Iso box: bottom diamond center (cx,cy) with half-diagonals hw/hh, walls
   * of height h. Left face dark, right face lit, top bright. */
  function prism(ctx, cx, cy, hw, hh, h, base) {
    var nX = cx, nY = cy - hh;
    var eX = cx + hw, eY = cy;
    var sX = cx, sY = cy + hh;
    var wX = cx - hw, wY = cy;
    quad(ctx, wX, wY, sX, sY, sX, sY - h, wX, wY - h, shade(base, -0.3));
    quad(ctx, sX, sY, eX, eY, eX, eY - h, sX, sY - h, shade(base, 0.02));
    diaPath(ctx, cx, cy - h, hw, hh);
    ctx.fillStyle = shade(base, 0.26);
    ctx.fill();
    ctx.strokeStyle = 'rgba(30,25,15,0.22)';
    ctx.lineWidth = 1;
    ctx.stroke();
    void nX; void nY;
  }

  /* Iso pyramid roof: base diamond at baseY, apex h above. */
  function roofPyr(ctx, cx, baseY, hw, hh, h, base) {
    var aX = cx, aY = baseY - h;
    var nX = cx, nY = baseY - hh;
    var eX = cx + hw, eY = baseY;
    var sX = cx, sY = baseY + hh;
    var wX = cx - hw, wY = baseY;
    tri(ctx, wX, wY, nX, nY, aX, aY, shade(base, 0.12));   // back-left
    tri(ctx, nX, nY, eX, eY, aX, aY, shade(base, 0.3));    // back-right
    tri(ctx, wX, wY, sX, sY, aX, aY, shade(base, -0.22));  // front-left
    tri(ctx, sX, sY, eX, eY, aX, aY, base);                // front-right
  }

  /* Vertical cylinder: bottom-ellipse center (cx, cyB), radius r/ery, height h. */
  function cylinder(ctx, cx, cyB, r, ery, h, base) {
    var g = ctx.createLinearGradient(cx - r, 0, cx + r, 0);
    g.addColorStop(0, shade(base, -0.35));
    g.addColorStop(0.45, shade(base, 0.18));
    g.addColorStop(1, shade(base, -0.12));
    ctx.beginPath();
    ctx.moveTo(cx - r, cyB - h);
    ctx.lineTo(cx - r, cyB);
    ctx.ellipse(cx, cyB, r, ery, 0, Math.PI, 0, true);
    ctx.lineTo(cx + r, cyB - h);
    ctx.closePath();
    ctx.fillStyle = g;
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx, cyB - h, r, ery, 0, 0, Math.PI * 2);
    ctx.fillStyle = shade(base, 0.3);
    ctx.fill();
  }

  /* Skewed rects lying on prism faces (for doors/windows). Right face runs
   * along (+2,-1); left face along (+2,+1). (x,y) = bottom-left of the rect. */
  function faceRectR(ctx, x, y, w, h, col) {
    quad(ctx, x, y, x + w, y - w / 2, x + w, y - w / 2 - h, x, y - h, col);
  }
  function faceRectL(ctx, x, y, w, h, col) {
    quad(ctx, x, y, x + w, y + w / 2, x + w, y + w / 2 - h, x, y - h, col);
  }

  function shadowDia(ctx, s) {
    var hw = s * HTW * 0.98, hh = s * HTH * 0.98;
    ctx.beginPath();
    ctx.ellipse(0, 2, hw * 0.92, hh * 0.92, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(25, 40, 18, 0.22)';
    ctx.fill();
  }

  function shadowEll(ctx, r) {
    ctx.beginPath();
    ctx.ellipse(0, 0.5, r, r * 0.42, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(20, 32, 14, 0.3)';
    ctx.fill();
  }

  function flag(ctx, x, yTop, size, col, t) {
    var ph = 16 + size;
    line(ctx, x, yTop, x, yTop - ph, '#5d4426', 2);
    circle(ctx, x, yTop - ph, 2, pal().gold);
    var py = yTop - ph + 2;
    var w1 = Math.sin(t * 3.1) * 2.2;
    var w2 = Math.sin(t * 3.1 + 1.4) * 2.6;
    ctx.beginPath();
    ctx.moveTo(x, py);
    ctx.lineTo(x + size + w1, py + 2 + w2 * 0.4);
    ctx.lineTo(x + size * 0.62, py + size * 0.34 + 2);
    ctx.lineTo(x + size * 0.92 + w2, py + size * 0.62 + 2);
    ctx.lineTo(x, py + size * 0.66 + 2);
    ctx.closePath();
    ctx.fillStyle = col;
    ctx.fill();
    ctx.strokeStyle = shade(col, -0.35);
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  function swordIcon(ctx, x, y, sc) {
    line(ctx, x, y, x, y - 9 * sc, '#c9d2da', 2 * sc);
    tri(ctx, x - 1.1 * sc, y - 9 * sc, x + 1.1 * sc, y - 9 * sc, x, y - 11.5 * sc, '#c9d2da');
    line(ctx, x - 2.6 * sc, y - 1 * sc, x + 2.6 * sc, y - 1 * sc, pal().gold, 1.6 * sc);
    line(ctx, x, y, x, y + 2.4 * sc, '#6f4a24', 2 * sc);
  }

  function levelPips(ctx, level, s) {
    if (level < 2) return;
    var n = Math.min(level, 5);
    var y = s * HTH - 5;
    var x0 = -(n - 1) * 3.6;
    for (var i = 0; i < n; i++) {
      var x = x0 + i * 7.2;
      fillDia(ctx, x, y, 3.4, 2.3, 'rgba(25,22,14,0.75)');
      fillDia(ctx, x, y - 0.5, 2.2, 1.4, pal().gold);
    }
  }

  /* ------------------------------------------------------------------ */
  /* construction / rubble / damage / ghost tint                         */
  /* ------------------------------------------------------------------ */

  function scaffold(ctx, s, progress, overlayOnly) {
    var hw = s * HTW, hh = s * HTH;
    var pr = clamp01(progress);
    var C = pal();

    if (!overlayOnly) {
      // dirt patch + growing tarp mound
      fillDia(ctx, 0, 0, hw * 0.9, hh * 0.9, C.dirt);
      fillDia(ctx, 0, 0, hw * 0.68, hh * 0.68, C.dirtD);
      var th = (6 + 26 * pr) * (0.55 + s * 0.15);
      prism(ctx, 0, 0, hw * 0.52, hh * 0.52, th, '#c8a86a');
      // tarp stripes on the front-right face
      ctx.globalAlpha *= 0.5;
      for (var k = 0; k < 3; k++) {
        var fx = hw * 0.52 * (0.2 + k * 0.28);
        line(ctx, fx * 0.4, hh * 0.52 * (1 - (0.2 + k * 0.28)) - 1,
          fx * 0.4, hh * 0.52 * (1 - (0.2 + k * 0.28)) - th + 1, '#8a6a34', 3);
      }
      ctx.globalAlpha /= 0.5;
    }

    // 4 corner poles + beams
    var poleH = 16 + s * 7;
    var pts = [
      { x: 0, y: -hh * 0.86 },
      { x: -hw * 0.86, y: 0 },
      { x: hw * 0.86, y: 0 },
      { x: 0, y: hh * 0.86 }
    ];
    var i;
    for (i = 0; i < pts.length; i++) {
      var p = pts[i];
      line(ctx, p.x, p.y, p.x, p.y - poleH, C.woodD, 3);
      line(ctx, p.x - 1, p.y - poleH, p.x + 1, p.y - poleH, C.woodL, 2.4);
    }
    ctx.globalAlpha *= 0.85;
    line(ctx, pts[1].x, pts[1].y - poleH + 3, pts[0].x, pts[0].y - poleH + 3, C.wood, 2);
    line(ctx, pts[0].x, pts[0].y - poleH + 3, pts[2].x, pts[2].y - poleH + 3, C.wood, 2);
    line(ctx, pts[1].x, pts[1].y - poleH * 0.55, pts[3].x, pts[3].y - poleH * 0.55, C.wood, 1.6);
    line(ctx, pts[3].x, pts[3].y - poleH * 0.55, pts[2].x, pts[2].y - poleH * 0.55, C.wood, 1.6);
    ctx.globalAlpha /= 0.85;
  }

  function rubble(ctx, s, seed, time) {
    var hw = s * HTW, hh = s * HTH;
    var rnd = lcg(seed);
    fillDia(ctx, 0, 1, hw * 0.95, hh * 0.95, 'rgba(52, 46, 38, 0.5)');
    fillDia(ctx, 0, 1, hw * 0.7, hh * 0.7, 'rgba(40, 35, 28, 0.5)');
    var n = 4 + s * 2;
    for (var i = 0; i < n; i++) {
      var u = (rnd() * 2 - 1) * 0.62;
      var v = (rnd() * 2 - 1) * 0.62;
      if (Math.abs(u) + Math.abs(v) > 1) { u *= 0.55; v *= 0.55; }
      var px = u * hw, py = v * hh;
      var r = 3 + rnd() * (3 + s * 1.6);
      var g = 0.32 + rnd() * 0.2;
      prism(ctx, px, py, r, r * 0.55, r * (0.7 + rnd() * 0.7),
        shade('#8d867a', g - 0.45));
    }
    // charred beam
    line(ctx, -hw * 0.3, hh * 0.2, hw * 0.28, -hh * 0.28, '#3a2e20', 3);
    // smoke wisps
    var t = time || 0;
    for (var k = 0; k < 2; k++) {
      var f = (t * 0.35 + k * 0.5) % 1;
      ctx.globalAlpha *= (1 - f) * 0.3;
      circle(ctx, (k - 0.5) * 10, -6 - f * 30 - s * 4, 4 + f * 7, '#9a958c');
      ctx.globalAlpha /= Math.max(0.0001, (1 - f) * 0.3);
    }
  }

  function damageFx(ctx, s, hpFrac, time) {
    var hw = s * HTW;
    // cracks
    ctx.strokeStyle = 'rgba(22, 16, 10, 0.55)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-hw * 0.28, -4);
    ctx.lineTo(-hw * 0.16, -12);
    ctx.lineTo(-hw * 0.22, -20);
    ctx.moveTo(hw * 0.2, 2);
    ctx.lineTo(hw * 0.1, -9);
    ctx.lineTo(hw * 0.18, -16);
    ctx.stroke();
    // smoke puffs, heavier as hp drops
    var t = time || 0;
    var heavy = hpFrac < 0.25 ? 3 : 2;
    for (var k = 0; k < heavy; k++) {
      var f = (t * 0.55 + k / heavy) % 1;
      var a = (1 - f) * 0.34;
      ctx.globalAlpha *= a;
      circle(ctx, Math.sin(k * 2.4) * s * 8 + Math.sin(t + k) * 2,
        -s * 12 - f * 30, 3.5 + f * 6.5, '#5c5852');
      ctx.globalAlpha /= Math.max(0.0001, a);
    }
  }

  function tintWash(ctx, s, kind) {
    var C = pal();
    var col = (kind === 'invalid') ? C.invalidTint : C.validTint;
    var hw = s * HTW, hh = s * HTH;
    fillDia(ctx, 0, 0, hw, hh, col);
    ctx.globalAlpha *= 0.55;
    fillDia(ctx, 0, -s * 9, hw * 0.72, hh * 0.72, col);
    ctx.globalAlpha /= 0.55;
  }

  /* ------------------------------------------------------------------ */
  /* BUILDINGS (local space: footprint center at 0,0; s = size in tiles) */
  /* ------------------------------------------------------------------ */

  function bFallback(ctx, lv, s, o) {
    prism(ctx, 0, 0, s * HTW * 0.6, s * HTH * 0.6, 20, '#9a8f7c');
    void lv; void o;
  }

  /* Town Hall — stone keep with a red flag. */
  function bTownhall(ctx, lv, s, o) {
    var C = pal();
    var t = o.time || 0;
    var stone = lv >= 4 ? '#c2b9a6' : '#b3a894';
    // plinth
    prism(ctx, 0, 0, 106, 53, 9, '#a99f8b');
    // main keep
    prism(ctx, 0, -9, 80, 40, 34, stone);
    // stone block seams on the front faces
    ctx.globalAlpha *= 0.35;
    line(ctx, -46, 4, -46, -26, '#6f6858', 1);
    line(ctx, 40, 8, 40, -22, '#6f6858', 1);
    line(ctx, -66, 12, -66, -14, '#6f6858', 1);
    ctx.globalAlpha /= 0.35;
    // door (front-right face) + gold frame at lv4+
    if (lv >= 4) faceRectR(ctx, 26, 20, 20, 21, C.gold);
    faceRectR(ctx, 28, 19, 16, 18, '#4a3324');
    faceRectR(ctx, 31, 17.8, 10, 14, '#2e1e12');
    // windows
    faceRectL(ctx, -58, -2, 9, 8, '#332619');
    faceRectR(ctx, 50, 2, 9, 8, '#332619');
    // upper story
    prism(ctx, 0, -43, 54, 27, 22, shade(stone, 0.08));
    faceRectR(ctx, 18, -46, 8, 7, '#332619');
    // corner turrets from lv 3
    if (lv >= 3) {
      prism(ctx, -80, -9, 14, 7, 46, shade(stone, -0.05));
      roofPyr(ctx, -80, -55, 16, 8, 14, C.roof);
      prism(ctx, 80, -9, 14, 7, 46, shade(stone, -0.05));
      roofPyr(ctx, 80, -55, 16, 8, 14, C.roof);
    }
    // roof
    var roofCol = lv >= 5 ? '#d8452f' : C.roof;
    roofPyr(ctx, 0, -65, 60, 30, 30, roofCol);
    if (lv >= 2) {
      // gold trim along the near roof edges
      line(ctx, -60, -65, 0, -65 + 30, TRIM[lv - 1], 2.2);
      line(ctx, 0, -65 + 30, 60, -65, TRIM[lv - 1], 2.2);
    }
    if (lv >= 5) circle(ctx, 0, -95, 3.4, C.gold);
    // hanging banner on the front-right of the keep from lv2
    if (lv >= 2) {
      faceRectR(ctx, 54, -6, 10, 16, BANNER[lv - 1]);
      faceRectR(ctx, 57, -8.8, 4, 6, C.gold);
    }
    // the flag
    flag(ctx, 0, -95, 15 + lv * 2, '#d8302a', t);
  }

  /* Gold Mine — rocky pit with gold nuggets and a crank. */
  function bGoldmine(ctx, lv, s, o) {
    var C = pal();
    var t = o.time || 0;
    // dirt apron + rock rim
    fillDia(ctx, 0, 0, 82, 41, C.dirt);
    fillDia(ctx, 0, 0, 68, 34, '#89652f');
    // pit
    ctx.beginPath();
    ctx.ellipse(0, 2, 44, 22, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#3c2c1a';
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(0, 4, 33, 15, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#241a0e';
    ctx.fill();
    // rim rocks
    var rocks = [[-46, -8], [-22, -19], [14, -20], [42, -10], [50, 6], [-50, 5]];
    for (var i = 0; i < rocks.length; i++) {
      var rr = 5.5 + ((i * 37) % 3);
      circle(ctx, rocks[i][0], rocks[i][1], rr, shade('#8d8272', (i % 2) ? -0.12 : 0.06));
      circle(ctx, rocks[i][0] - rr * 0.3, rocks[i][1] - rr * 0.32, rr * 0.5, shade('#8d8272', 0.24));
    }
    // gold nuggets in the pit (more per level) + sparkle
    var n = 2 + lv;
    for (var k = 0; k < n; k++) {
      var nx = -20 + (k * 47) % 40;
      var ny = 0 + ((k * 31) % 10);
      var nr = 3.5 + (k % 3);
      circle(ctx, nx, ny, nr, C.goldD);
      circle(ctx, nx - 1, ny - 1, nr * 0.55, C.gold);
      var sp = Math.sin(t * 2.4 + k * 1.7);
      if (sp > 0.55) {
        ctx.globalAlpha *= (sp - 0.55) * 2;
        line(ctx, nx - 4, ny - nr - 2, nx + 4, ny - nr - 2, '#ffffff', 1);
        line(ctx, nx, ny - nr - 6, nx, ny - nr + 2, '#ffffff', 1);
        ctx.globalAlpha /= Math.max(0.0001, (sp - 0.55) * 2);
      }
    }
    // crank rig: two posts + beam + rope + bucket that bobs
    var capCol = lv >= 5 ? C.gold : C.woodL;
    line(ctx, -30, -12, -30, -44, C.woodD, 4);
    line(ctx, 30, -4, 30, -40, C.woodD, 4);
    line(ctx, -30, -44, 30, -40, C.wood, 3.4);
    circle(ctx, -30, -44, 2.4, capCol);
    circle(ctx, 30, -40, 2.4, capCol);
    // spool + handle (rotates with time)
    circle(ctx, 0, -42, 4.4, C.metalD);
    circle(ctx, 0, -42, 2.6, C.metal);
    var ha = t * 2.2;
    line(ctx, 0, -42, Math.cos(ha) * 8, -42 + Math.sin(ha) * 4, C.metalD, 2);
    var bob = Math.sin(t * 1.3) * 3;
    line(ctx, 0, -42, 0, -12 + bob, '#d8cdb2', 1.2);
    quad(ctx, -5, -12 + bob, 5, -12 + bob, 4, -5 + bob, -4, -5 + bob, C.woodD);
    if (lv >= 3) {
      // metal rim braces
      line(ctx, -44, 0, -30, -10, C.metal, 2.4);
      line(ctx, 44, 0, 30, -8, C.metal, 2.4);
    }
  }

  /* Elixir Collector — pink vat with a pipe and pump. */
  function bElixirCollector(ctx, lv, s, o) {
    var C = pal();
    var t = o.time || 0;
    // stone pad
    fillDia(ctx, 0, 0, 78, 39, '#a49a86');
    fillDia(ctx, 0, 0, 68, 34, '#958b76');
    // buried pipe from the ground (front-right) into the vat
    ctx.strokeStyle = C.metal;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(52, 14);
    ctx.quadraticCurveTo(48, -14, 24, -18);
    ctx.stroke();
    ctx.strokeStyle = shade(C.metal, 0.25);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(50, 12);
    ctx.quadraticCurveTo(46.5, -12, 26, -16.5);
    ctx.stroke();
    circle(ctx, 52, 14, 5.5, C.metalD);
    circle(ctx, 52, 14, 3, '#5d636e');
    // pump piston bobbing on the pipe
    var pb = Math.sin(t * 2.6) * 2.5;
    quad(ctx, 44, -6 + pb, 52, -2 + pb, 52, -12 + pb, 44, -16 + pb, C.metalD);
    line(ctx, 48, -14 + pb, 48, -22, shade(C.metal, 0.2), 3);
    // the vat
    cylinder(ctx, -8, -4, 30, 13, 30, '#c150d6');
    // hoops per level
    for (var i = 0; i < Math.min(lv, 4); i++) {
      var hy = -10 - i * 7;
      line(ctx, -38, hy, 22, hy, shade('#8a3aa0', 0.15), 2);
    }
    // rim + glowing elixir surface with bubbles
    ctx.beginPath();
    ctx.ellipse(-8, -34, 30, 13, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#6b5470';
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(-8, -34, 25, 10, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#ea8ff5';
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(-14, -36, 10, 4, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#f7bffb';
    ctx.fill();
    for (var k = 0; k < 2; k++) {
      var f = (t * 0.8 + k * 0.5) % 1;
      ctx.globalAlpha *= (1 - f) * 0.8;
      circle(ctx, -8 + (k ? 9 : -6), -36 - f * 10, 1.6 + f * 2, '#f2a9f9');
      ctx.globalAlpha /= Math.max(0.0001, (1 - f) * 0.8);
    }
    if (lv >= 4) {
      // gold valve wheel
      circle(ctx, 24, -18, 4.6, C.goldD);
      circle(ctx, 24, -18, 2.6, C.gold);
    }
  }

  /* Gold Storage — a wooden frame stacked with a gleaming gold pile. */
  function bGoldStorage(ctx, lv, s, o) {
    var C = pal();
    // platform
    prism(ctx, 0, 0, 70, 35, 7, C.wood);
    // open chest / crate
    prism(ctx, 0, -7, 48, 24, 18, C.woodD);
    fillDia(ctx, 0, -25, 42, 20, '#3a2a18');
    // corner posts
    var posts = [[0, -7 - 24], [48, -7], [-48, -7], [0, -7 + 24]];
    for (var i = 0; i < posts.length; i++) {
      line(ctx, posts[i][0], posts[i][1], posts[i][0], posts[i][1] - 26, C.woodD, 4);
      circle(ctx, posts[i][0], posts[i][1] - 26, 2.4, lv >= 3 ? C.gold : C.woodL);
    }
    // gold mounds (richer with level)
    var mounds = 1 + Math.ceil(lv / 2);
    var mx = [-12, 12, 0, -20, 18];
    var my = [-24, -22, -30, -18, -16];
    for (var m = 0; m < mounds + 1; m++) {
      var r = 13 - m * 1.6;
      ellipse(ctx, mx[m % 5], my[m % 5], r, r * 0.62, C.goldD);
      ellipse(ctx, mx[m % 5] - 2, my[m % 5] - 2, r * 0.66, r * 0.4, C.gold);
    }
    // spilled coins
    circle(ctx, 34, 6, 3, C.gold);
    circle(ctx, 40, 12, 2.4, C.goldD);
    circle(ctx, -36, 10, 2.6, C.gold);
    // shine
    ctx.globalAlpha *= 0.75;
    line(ctx, -6, -36, 2, -28, '#fff6cf', 1.6);
    ctx.globalAlpha /= 0.75;
    if (lv >= 5) {
      // banded reinforcement
      line(ctx, -48, -14, 0, 10, C.gold, 2);
      line(ctx, 0, 10, 48, -14, C.gold, 2);
    }
    void s;
  }

  /* Elixir Storage — a glass tank of pink liquid on metal legs. */
  function bElixirStorage(ctx, lv, s, o) {
    var C = pal();
    // stone pad
    fillDia(ctx, 0, 0, 70, 35, '#a49a86');
    fillDia(ctx, 0, 0, 60, 30, '#958b76');
    // legs
    line(ctx, -26, 6, -18, -22, C.metalD, 4);
    line(ctx, 26, 6, 18, -22, C.metalD, 4);
    line(ctx, 0, 18, 0, -14, C.metalD, 4);
    // tank sphere
    var cx = 0, cy = -44, R = 26 + lv;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(205, 224, 238, 0.4)';
    ctx.fill();
    // liquid (fill level rises with level)
    var fillFrac = 0.4 + lv * 0.1;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R - 2, 0, Math.PI * 2);
    ctx.clip();
    var top = cy + R - 2 - (2 * (R - 2)) * fillFrac;
    ctx.fillStyle = C.elixir;
    ctx.fillRect(cx - R, top, R * 2, R * 2);
    ctx.beginPath();
    ctx.ellipse(cx, top, R - 2, 4.5, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#eda4f8';
    ctx.fill();
    ctx.fillStyle = 'rgba(120, 40, 140, 0.25)';
    ctx.fillRect(cx, top, R, R * 2);
    ctx.restore();
    // glass rim + highlight
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.strokeStyle = '#7d8894';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx - R * 0.35, cy - R * 0.35, R * 0.32, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fill();
    // cap
    quad(ctx, cx - 8, cy - R - 2, cx + 8, cy - R - 2, cx + 6, cy - R - 9, cx - 6, cy - R - 9, C.metal);
    circle(ctx, cx, cy - R - 11, 3.2, lv >= 4 ? C.gold : C.metalD);
    // rivet band
    for (var i = -2; i <= 2; i++) circle(ctx, cx + i * 9, cy + R * 0.62, 1.2, '#8f99a4');
    void s;
  }

  /* Barracks — striped military tent with a sword sign. */
  function bBarracks(ctx, lv, s, o) {
    var C = pal();
    var t = o.time || 0;
    // trampled ground
    fillDia(ctx, 0, 0, 78, 39, '#8f9c5a');
    fillDia(ctx, 0, 0, 64, 32, '#7f8b4c');
    // low walls + big tent roof
    prism(ctx, -6, -2, 52, 26, 9, '#b0a173');
    var tent = lv >= 4 ? '#d8cf9f' : C.cream;
    roofPyr(ctx, -6, -11, 60, 30, 34, tent);
    // tent stripes (front faces)
    var aX = -6, aY = -11 - 34;
    var sX = -6, sY = -11 + 30, eX = -6 + 60, eY = -11;
    var wX = -6 - 60, wY = -11;
    var stripe = lv >= 3 ? BANNER[lv - 1] : '#b8452f';
    tri(ctx, aX, aY, sX + (eX - sX) * 0.18, sY + (eY - sY) * 0.18, sX + (eX - sX) * 0.38, sY + (eY - sY) * 0.38, shade(stripe, 0.05));
    tri(ctx, aX, aY, sX + (eX - sX) * 0.6, sY + (eY - sY) * 0.6, sX + (eX - sX) * 0.8, sY + (eY - sY) * 0.8, shade(stripe, 0.05));
    tri(ctx, aX, aY, sX + (wX - sX) * 0.25, sY + (wY - sY) * 0.25, sX + (wX - sX) * 0.5, sY + (wY - sY) * 0.5, shade(stripe, -0.28));
    // entrance
    tri(ctx, -6, 17, 14, 6, -6, -16, '#3a2f1d');
    // pole + pennant
    line(ctx, -6, -45, -6, -56, C.woodD, 2);
    flag(ctx, -6, -45, 9 + lv, stripe, t);
    // sword sign at the front-right
    line(ctx, 46, 18, 46, 0, C.woodD, 3);
    quad(ctx, 36, 2, 56, 2, 56, -12, 36, -12, C.wood);
    quad(ctx, 37.4, 0.8, 54.6, 0.8, 54.6, -10.8, 37.4, -10.8, shade(C.wood, 0.18));
    swordIcon(ctx, 46, -1.6, 0.85);
    if (lv >= 5) {
      circle(ctx, 36, -12, 2, C.gold);
      circle(ctx, 56, -12, 2, C.gold);
    }
  }

  /* Army Camp — campfire and little tents. */
  function bArmyCamp(ctx, lv, s, o) {
    var C = pal();
    var t = o.time || 0;
    // grass pad
    fillDia(ctx, 0, 0, 112, 56, '#79a24b');
    fillDia(ctx, 0, 0, 96, 48, '#6f9743');
    // small tents around the fire
    var tents = [[-56, -14], [50, -20], [-4, 32]];
    if (lv >= 3) tents.push([56, 22]);
    for (var i = 0; i < tents.length; i++) {
      var tx = tents[i][0], ty = tents[i][1];
      var tc = (i % 2) ? C.cream : C.olive;
      if (lv >= 4 && i === 0) tc = '#c9b567';
      roofPyr(ctx, tx, ty, 24, 12, 17, tc);
      tri(ctx, tx, ty + 12, tx + 9, ty + 6.5, tx, ty - 5, '#3d331f');
      line(ctx, tx, ty - 17, tx, ty - 22, C.woodD, 1.6);
      fillDia(ctx, tx, ty - 22, 3.4, 2.2, BANNER[lv - 1]);
    }
    // stone fire ring + logs
    var ring = [[-13, 2], [-7, 7], [3, 8], [11, 4], [12, -3], [4, -7], [-6, -6]];
    for (var r = 0; r < ring.length; r++) circle(ctx, ring[r][0], ring[r][1] - 2, 3, shade('#8d8272', (r % 2) ? -0.1 : 0.08));
    line(ctx, -9, -2, 9, 2, '#5f4526', 3.4);
    line(ctx, -7, 3, 8, -4, '#6f5330', 3.4);
    // flame (flickers)
    var fl = 1 + Math.sin(t * 9) * 0.16;
    var lean = Math.sin(t * 6.3) * 2;
    ctx.globalAlpha *= 0.35;
    ellipse(ctx, 0, -2, 17, 8, '#f6a23a');
    ctx.globalAlpha /= 0.35;
    ctx.beginPath();
    ctx.moveTo(-6, -3);
    ctx.quadraticCurveTo(-7, -12 * fl, lean, -20 * fl);
    ctx.quadraticCurveTo(7, -11 * fl, 6, -3);
    ctx.closePath();
    ctx.fillStyle = '#f08a2a';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-3.4, -3);
    ctx.quadraticCurveTo(-3.8, -8 * fl, lean * 0.7, -12.5 * fl);
    ctx.quadraticCurveTo(4, -8 * fl, 3.4, -3);
    ctx.closePath();
    ctx.fillStyle = '#ffd23e';
    ctx.fill();
    // drifting smoke
    for (var k = 0; k < 2; k++) {
      var f = (t * 0.5 + k * 0.5) % 1;
      ctx.globalAlpha *= (1 - f) * 0.25;
      circle(ctx, lean + f * 6, -22 - f * 22, 3 + f * 5, '#c9c4ba');
      ctx.globalAlpha /= Math.max(0.0001, (1 - f) * 0.25);
    }
    // weapon rack at higher levels
    if (lv >= 4) {
      line(ctx, -66, 26, -54, 14, '#7a5426', 2.4);
      line(ctx, -54, 26, -66, 14, '#7a5426', 2.4);
      line(ctx, -60, 12, -60, 24, '#c9d2da', 2);
      if (lv >= 5) circle(ctx, -60, 20, 4, C.gold);
    }
    void s;
  }

  /* Cannon — black barrel on a wooden base; the barrel tracks `facing`. */
  function bCannon(ctx, lv, s, o) {
    var C = pal();
    var facing = (typeof o.facing === 'number' && isFinite(o.facing)) ? o.facing : 0.35;
    // base
    prism(ctx, 0, 0, 40, 20, 9, lv >= 4 ? '#8f6a3c' : C.wood);
    // plank seams on the top
    ctx.globalAlpha *= 0.4;
    line(ctx, -20, -13, 20, -5, C.woodD, 1.2);
    line(ctx, -20, -5, 20, -13, C.woodD, 1.2);
    ctx.globalAlpha /= 0.4;
    if (lv >= 3) {
      // metal rim studs
      circle(ctx, 0, -29, 1.6, C.metal);
      circle(ctx, 36, -9, 1.6, C.metal);
      circle(ctx, -36, -9, 1.6, C.metal);
      circle(ctx, 0, 11, 1.6, C.metal);
    }
    // swivel mount
    ellipse(ctx, 0, -11, 12, 6.5, C.metalD);
    ellipse(ctx, 0, -13, 9, 5, '#3a3f47');
    // barrel: draw inside a squashed+rotated frame so it sweeps an iso ellipse
    var L = 25 + lv * 2.5;
    var W = 13 + lv * 0.8;
    ctx.save();
    ctx.translate(0, -16);
    ctx.scale(1, 0.55);
    ctx.rotate(facing + Math.PI / 4);
    // rear cascabel
    circle(ctx, -7, 0, 6, '#191b20');
    // body
    var g = ctx.createLinearGradient(0, -W / 2, 0, W / 2);
    g.addColorStop(0, '#43464e');
    g.addColorStop(0.4, '#22242a');
    g.addColorStop(1, '#101114');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(-6, -W / 2);
    ctx.lineTo(L, -W * 0.42);
    ctx.lineTo(L, W * 0.42);
    ctx.lineTo(-6, W / 2);
    ctx.closePath();
    ctx.fill();
    // bands
    var bandCol = lv >= 5 ? C.gold : '#565b64';
    line(ctx, 2, -W / 2, 2, W / 2, bandCol, 2.4);
    line(ctx, L * 0.55, -W * 0.46, L * 0.55, W * 0.46, bandCol, 2);
    // muzzle
    ellipse(ctx, L, 0, W * 0.32, W * 0.46, '#33363d');
    ellipse(ctx, L, 0, W * 0.2, W * 0.3, '#000000');
    ctx.restore();
    void s;
  }

  /* Archer Tower — tall wooden tower with an archer on the platform. */
  function bArcherTower(ctx, lv, s, o) {
    var C = pal();
    var t = o.time || 0;
    var topY = -58 - lv * 2;
    // stone footing
    prism(ctx, 0, 0, 36, 18, 6 + (lv >= 4 ? 4 : 0), '#a49a86');
    // far legs
    line(ctx, 0, -16, 0, topY - 4, C.woodD, 5);
    line(ctx, -30, -4, -19, topY, C.woodD, 5);
    line(ctx, 30, -4, 19, topY, C.woodD, 5);
    // cross braces
    line(ctx, -26, -14, 20, topY * 0.55, '#84592e', 2.2);
    line(ctx, 26, -14, -20, topY * 0.55, '#84592e', 2.2);
    // platform
    prism(ctx, 0, topY, 30, 15, 9, C.wood);
    // near (front) leg drawn over the braces
    line(ctx, 0, 12, 0, topY + 12, shade(C.woodD, -0.12), 5);
    // railing on the far half
    var railCol = lv >= 5 ? C.gold : C.woodL;
    line(ctx, -30, topY - 9, 0, topY - 15 - 9, railCol, 2);
    line(ctx, 0, topY - 15 - 9, 30, topY - 9, railCol, 2);
    line(ctx, -30, topY - 9, -30, topY - 17, C.woodD, 2);
    line(ctx, 30, topY - 9, 30, topY - 17, C.woodD, 2);
    line(ctx, 0, topY - 24, 0, topY - 30, C.woodD, 2);
    line(ctx, -30, topY - 17, 0, topY - 30 + 6 - 2, railCol, 2);
    line(ctx, 0, topY - 30 + 4, 30, topY - 17, railCol, 2);
    // corner pennants from lv3
    if (lv >= 3) {
      line(ctx, -30, topY - 17, -30, topY - 30, C.woodD, 1.6);
      tri(ctx, -30, topY - 30, -21, topY - 27, -30, topY - 24, BANNER[lv - 1]);
    }
    // the archer on duty
    drawTroop(ctx, 'archer', 0, topY - 9, 0.9, {
      facing: (typeof o.facing === 'number') ? o.facing : 0.4,
      moving: false,
      attacking: typeof o.facing === 'number',
      time: t,
      noShadow: true
    });
    void s;
  }

  /* Mortar — squat black bowl on a stone ring. */
  function bMortar(ctx, lv, s, o) {
    var C = pal();
    var facing = (typeof o.facing === 'number' && isFinite(o.facing)) ? o.facing : 0.6;
    var sa = gridAngleToScreen(facing);
    // stone platform
    ellipse(ctx, 0, 0, 38, 19, '#a49a86');
    ellipse(ctx, 0, -1.5, 32, 16, '#948a75');
    ellipse(ctx, 0, -2.5, 26, 13, '#877d68');
    // sandbags at higher level
    if (lv >= 3) {
      ellipse(ctx, -32, 8, 7, 4, '#b0a173');
      ellipse(ctx, -25, 12, 7, 4, '#a3946a');
      ellipse(ctx, 30, 10, 7, 4, '#b0a173');
    }
    // bowl
    var g = ctx.createLinearGradient(-20, 0, 20, 0);
    g.addColorStop(0, '#0f1013');
    g.addColorStop(0.5, '#33363e');
    g.addColorStop(1, '#181a1f');
    ctx.beginPath();
    ctx.ellipse(0, -14, 20 + lv, 16, 0, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();
    // mouth tilted toward the target
    var mx = Math.cos(sa) * 6.5;
    var my = Math.sin(sa) * 3 - 25;
    ctx.beginPath();
    ctx.ellipse(mx, my, 13.5, 7.5, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#3d4149';
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(mx, my, 10, 5.4, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#050608';
    ctx.fill();
    // rim highlight + bolts
    ctx.beginPath();
    ctx.ellipse(mx, my, 13.5, 7.5, 0, Math.PI * 0.9, Math.PI * 1.9);
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    circle(ctx, -14, -8, 1.6, lv >= 5 ? C.gold : '#565b64');
    circle(ctx, 0, -4.5, 1.6, lv >= 5 ? C.gold : '#565b64');
    circle(ctx, 14, -8, 1.6, lv >= 5 ? C.gold : '#565b64');
    if (lv >= 2) {
      // metal band on the platform
      ctx.beginPath();
      ctx.ellipse(0, -1.5, 32, 16, 0, Math.PI * 0.05, Math.PI * 0.95);
      ctx.strokeStyle = TRIM[lv - 1];
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    void s;
  }

  /* Wall — stone post + connector curtains toward orthogonal neighbors.
   * wallBits: n=(x,y-1)  e=(x+1,y)  s=(x,y+1)  w=(x-1,y). */
  var WALL_STYLE = [
    { base: '#a5793f', h: 15 },   // lv1 wood palisade
    { base: '#a6adb5', h: 19 },   // lv2 stone
    { base: '#787f8c', h: 23 }    // lv3 dark stone, gold cap
  ];

  function wallSeg(ctx, gdx, gdy, h, base) {
    var len = 0.58, wid = 0.2;
    var px = -gdy * wid / 2, py = gdx * wid / 2;
    var a0 = gpt(px, py);
    var b0 = gpt(-px, -py);
    var a1 = gpt(gdx * len + px, gdy * len + py);
    var b1 = gpt(gdx * len - px, gdy * len - py);
    var aFar = (a0.y + a1.y) <= (b0.y + b1.y);
    var aLight = (a0.x + a1.x) >= (b0.x + b1.x);
    var colA = aLight ? shade(base, 0.02) : shade(base, -0.32);
    var colB = aLight ? shade(base, -0.32) : shade(base, 0.02);
    function face(p0, p1, col) {
      quad(ctx, p0.x, p0.y, p1.x, p1.y, p1.x, p1.y - h, p0.x, p0.y - h, col);
    }
    if (aFar) { face(a0, a1, colA); face(b0, b1, colB); }
    else { face(b0, b1, colB); face(a0, a1, colA); }
    quad(ctx, a0.x, a0.y - h, a1.x, a1.y - h, b1.x, b1.y - h, b0.x, b0.y - h, shade(base, 0.3));
  }

  function bWall(ctx, lv, s, o) {
    var st = WALL_STYLE[Math.min(Math.max(lv, 1), 3) - 1];
    var bits = o.wallBits || {};
    var h = st.h;
    // far connectors first
    if (bits.n) wallSeg(ctx, 0, -1, h, st.base);
    if (bits.w) wallSeg(ctx, -1, 0, h, st.base);
    // center post
    prism(ctx, 0, 0, 11, 5.5, h + 5, st.base);
    fillDia(ctx, 0, -h - 5, 7.5, 3.8, shade(st.base, 0.45));
    if (lv === 1) {
      // wood grain
      ctx.globalAlpha *= 0.4;
      line(ctx, -5, 2.5, -5, -h + 1, '#6f4a24', 1);
      line(ctx, 4, 2.5, 4, -h + 1, '#6f4a24', 1);
      ctx.globalAlpha /= 0.4;
    }
    if (lv >= 3) fillDia(ctx, 0, -h - 6.4, 4, 2.2, pal().gold);
    // near connectors over the post base
    if (bits.e) wallSeg(ctx, 1, 0, h, st.base);
    if (bits.s) wallSeg(ctx, 0, 1, h, st.base);
    void s;
  }

  var BUILDING_FNS = {
    townhall: bTownhall,
    goldmine: bGoldmine,
    elixircollector: bElixirCollector,
    goldstorage: bGoldStorage,
    elixirstorage: bElixirStorage,
    barracks: bBarracks,
    armycamp: bArmyCamp,
    cannon: bCannon,
    archertower: bArcherTower,
    mortar: bMortar,
    wall: bWall
  };

  /* ------------------------------------------------------------------ */
  /* TROOPS (local space: feet at 0,0, y up = negative)                  */
  /* ------------------------------------------------------------------ */

  function troopLegs(ctx, frac, moving, hipY, spread, col, w) {
    var swing = moving ? Math.sin(frac * Math.PI * 2) * 3 : 0;
    line(ctx, -spread * 0.6, hipY, -spread - swing * 0.7, 0, col, w);
    line(ctx, spread * 0.6, hipY, spread + swing * 0.7, 0, col, w);
  }

  function tBarbarian(ctx, o, frac) {
    var C = pal();
    var t = o.time || 0;
    troopLegs(ctx, frac, o.moving, -7, 2.6, '#7a4e2a', 2.6);
    // kilt + torso
    quad(ctx, -5, -8, 5, -8, 6, -3.4, -6, -3.4, '#8a5a30');
    quad(ctx, -4.4, -15, 4.4, -15, 5, -8, -5, -8, C.skin);
    line(ctx, 0, -13.5, 0, -9.5, C.skinD, 1);
    // belt
    line(ctx, -5, -8.2, 5, -8.2, '#4c3319', 1.6);
    circle(ctx, 0, -8.2, 1.2, C.gold);
    // head + blond hair spikes
    circle(ctx, 0, -18.5, 4.6, C.skin);
    tri(ctx, -4, -21, -1.4, -26.5, 0.8, -21.4, '#f2d23c');
    tri(ctx, -0.6, -21.4, 2.4, -25.6, 4, -20.6, '#f2d23c');
    tri(ctx, -4.6, -19.5, -6.4, -23, -2.6, -20.8, '#f2d23c');
    // left arm
    line(ctx, -3.6, -13.6, -5.4, -9, C.skin, 2.2);
    // sword arm
    var ang = o.attacking ? (-1.15 + Math.sin(t * 14) * 0.85) : (o.moving ? Math.sin(frac * Math.PI * 2) * 0.35 + 0.5 : 0.5);
    ctx.save();
    ctx.translate(3.6, -13.2);
    ctx.rotate(ang);
    line(ctx, 0, 0, 5, 2, C.skin, 2.2);
    // sword
    line(ctx, 5, 2, 12.5, -2.2, '#d7dee6', 2.4);
    line(ctx, 12.5, -2.2, 13.8, -3, '#f2f6fa', 1.4);
    line(ctx, 5.6, 0.2, 7.2, 4.4, C.gold, 1.6);
    ctx.restore();
  }

  function tArcher(ctx, o, frac) {
    var C = pal();
    troopLegs(ctx, frac, o.moving, -6.5, 2.2, '#3c6b40', 2.2);
    // dress
    quad(ctx, -3.8, -13, 3.8, -13, 5, -5.5, -5, -5.5, '#3f9d4c');
    line(ctx, -3.4, -9, 3.4, -9, '#2e7a3a', 1.2);
    // head + pink hair with ponytail
    circle(ctx, 0, -16.5, 4, C.skin);
    ctx.beginPath();
    ctx.arc(0, -17.5, 4.1, Math.PI * 0.85, Math.PI * 2.05);
    ctx.fillStyle = '#ef6bbf';
    ctx.fill();
    line(ctx, -3.4, -18.5, -6.4, -11.5, '#ef6bbf', 2.4);
    circle(ctx, -6.6, -11, 1.4, '#e357ae');
    // bow arm + bow
    var pull = o.attacking ? 2.2 : 0;
    ctx.save();
    ctx.translate(3.2, -12);
    line(ctx, 0, 0, 4.4, -1.2, C.skin, 1.8);
    ctx.beginPath();
    ctx.arc(4.6, -1.2, 6.2, -Math.PI * 0.42, Math.PI * 0.42);
    ctx.strokeStyle = '#8a5a2e';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    var bx0 = 4.6 + Math.cos(-Math.PI * 0.42) * 6.2, by0 = -1.2 + Math.sin(-Math.PI * 0.42) * 6.2;
    var bx1 = 4.6 + Math.cos(Math.PI * 0.42) * 6.2, by1 = -1.2 + Math.sin(Math.PI * 0.42) * 6.2;
    if (pull > 0) {
      line(ctx, bx0, by0, 4.6 - pull, -1.2, '#e8e4d8', 0.8);
      line(ctx, 4.6 - pull, -1.2, bx1, by1, '#e8e4d8', 0.8);
      line(ctx, 4.6 - pull, -1.2, 4.6 + 6.6, -1.2, '#b98a52', 1.2);
      tri(ctx, 4.6 + 6.6, -2.4, 4.6 + 6.6, 0, 4.6 + 8.8, -1.2, '#3a3f45');
    } else {
      line(ctx, bx0, by0, bx1, by1, '#e8e4d8', 0.8);
    }
    ctx.restore();
    // quiver
    quad(ctx, -4.6, -13.6, -2.6, -14.2, -1.8, -9.8, -3.8, -9.2, '#7a5426');
    line(ctx, -3.6, -14, -3, -16.4, '#c9a15a', 1);
  }

  function tGoblin(ctx, o, frac) {
    var C = pal();
    var green = '#69c24a';
    troopLegs(ctx, frac, o.moving, -5.5, 2.4, '#4a9132', 2.2);
    // hunched body, leaning forward
    quad(ctx, -4, -10.5, 3, -12, 4.6, -5, -4.6, -4.6, green);
    // red loincloth
    quad(ctx, -3.6, -5.6, 3.6, -5.6, 3, -2.6, -3, -2.6, '#b3402e');
    // loot sack on the back
    circle(ctx, -4.6, -11.5, 4, '#8a6a3c');
    circle(ctx, -4.6, -11.5, 4, 'rgba(0,0,0,0.0)');
    line(ctx, -2.4, -13.8, -1, -12, '#5d4426', 1.4);
    // head with big ears + nose
    circle(ctx, 1.6, -14.5, 3.8, green);
    tri(ctx, -1.8, -15.5, -6, -18.5, -1, -12.8, green);
    tri(ctx, 4.4, -16, 8.4, -18.8, 5.4, -13, green);
    tri(ctx, 4.6, -14.2, 7.6, -13.2, 4.8, -12.2, '#57a83c');
    // eyes
    circle(ctx, 3.2, -15.2, 0.9, '#d8302a');
    // arms swing while sprinting
    var sw = o.moving ? Math.sin(frac * Math.PI * 2) * 2.4 : 0;
    line(ctx, 2, -10.5, 5.4 + sw, -6.5, green, 1.8);
    line(ctx, -2.6, -10, -5 - sw, -6.5, green, 1.8);
  }

  function tGiant(ctx, o, frac) {
    var C = pal();
    var t = o.time || 0;
    troopLegs(ctx, frac, o.moving, -11, 4.2, '#6d4a2a', 4.4);
    // tunic body — big
    quad(ctx, -8.5, -24, 8.5, -24, 10.5, -8, -10.5, -8, '#c78a4f');
    quad(ctx, -10.5, -9.5, 10.5, -9.5, 9.5, -6, -9.5, -6, '#8a5a30');
    line(ctx, 0, -22, 0, -10, '#a06c38', 1.4);
    line(ctx, -9.8, -12, 9.8, -12, '#5d4426', 2.2);
    circle(ctx, 0, -12, 1.8, '#c9a15a');
    // arms + big fists (raise & slam while attacking)
    var raise = o.attacking ? Math.max(0, Math.sin(t * 6)) * 7 : 0;
    var sw = o.moving ? Math.sin(frac * Math.PI * 2) * 2.6 : 0;
    line(ctx, -8.4, -21, -12.4 - sw * 0.4, -11 - raise, C.skin, 3.6);
    circle(ctx, -12.6 - sw * 0.4, -10 - raise, 3.4, C.skin);
    line(ctx, 8.4, -21, 12.4 + sw * 0.4, -11 - raise, C.skin, 3.6);
    circle(ctx, 12.6 + sw * 0.4, -10 - raise, 3.4, C.skin);
    // head, heavy brow, dark hair
    circle(ctx, 0, -28.5, 5.4, C.skin);
    ctx.beginPath();
    ctx.arc(0, -30, 5.5, Math.PI * 0.95, Math.PI * 2.05);
    ctx.fillStyle = '#5d4426';
    ctx.fill();
    line(ctx, -2.8, -28.5, -0.6, -28.5, '#8a6a3c', 1);
    line(ctx, 0.6, -28.5, 2.8, -28.5, '#8a6a3c', 1);
  }

  function tWallbreaker(ctx, o, frac) {
    var C = pal();
    var t = o.time || 0;
    troopLegs(ctx, frac, o.moving, -5, 2, '#b8b2a4', 2);
    // small pale body
    quad(ctx, -3, -10, 3, -10, 3.6, -4.4, -3.6, -4.4, '#d8d3c8');
    line(ctx, -2.6, -8, 2.6, -8, '#a9a294', 1);
    // skull-ish head
    circle(ctx, 0, -12.5, 3.4, '#e8e3d8');
    circle(ctx, -1.1, -12.9, 0.8, '#33302a');
    circle(ctx, 1.1, -12.9, 0.8, '#33302a');
    // both arms holding the bomb overhead
    line(ctx, -2.6, -9.5, -2.2, -16.5, '#d8d3c8', 1.8);
    line(ctx, 2.6, -9.5, 2.2, -16.5, '#d8d3c8', 1.8);
    // the bomb
    circle(ctx, 0, -21, 5.2, '#191b20');
    circle(ctx, -1.8, -22.8, 1.8, 'rgba(255,255,255,0.22)');
    line(ctx, 2.6, -24.6, 4.6, -27.6, '#8a6a3c', 1.4);
    // sizzling fuse spark
    var on = ((t * 9) % 1) > 0.45;
    circle(ctx, 4.9, -28.2, on ? 2 : 1.2, on ? '#ffd23e' : '#f08a2a');
    void C;
  }

  function tFallback(ctx, o, frac) {
    troopLegs(ctx, frac, o.moving, -6, 2.2, '#666', 2.2);
    quad(ctx, -4, -13, 4, -13, 4, -6, -4, -6, '#888');
    circle(ctx, 0, -16, 4, '#aaa');
  }

  var TROOP_FNS = {
    barbarian: tBarbarian,
    archer: tArcher,
    goblin: tGoblin,
    giant: tGiant,
    wallbreaker: tWallbreaker
  };

  /* ------------------------------------------------------------------ */
  /* public API                                                          */
  /* ------------------------------------------------------------------ */

  function drawBuilding(ctx, type, level, sx, sy, zoom, opts) {
    if (!ctx || typeof sx !== 'number' || !isFinite(sx) || typeof sy !== 'number' || !isFinite(sy)) return;
    opts = opts || {};
    pal();
    var def = (typeof CONFIG !== 'undefined' && CONFIG.buildings) ? CONFIG.buildings[type] : null;
    var s = (def && def.size) ? def.size : 3;
    var maxL = (def && def.levels) ? def.levels.length : 5;
    var lv = typeof level === 'number' && isFinite(level) ? level : 1;
    if (lv > maxL) lv = maxL;
    var z = (typeof zoom === 'number' && isFinite(zoom) && zoom > 0) ? zoom : 1;

    ctx.save();
    ctx.translate(sx, sy);
    ctx.scale(z, z);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    if (opts.destroyed) {
      rubble(ctx, s, (type ? type.length * 131 : 7) + s * 17, opts.time || 0);
      ctx.restore();
      return;
    }

    if (opts.tint) ctx.globalAlpha *= 0.82;

    if (opts.construction && lv < 1) {
      // brand new build: scaffold + tarp only
      scaffold(ctx, s, opts.progress, false);
    } else {
      if (lv < 1) lv = 1;
      shadowDia(ctx, s);
      var fn = BUILDING_FNS[type] || bFallback;
      fn(ctx, lv, s, opts);
      if (type !== 'wall') levelPips(ctx, lv, s);
      if (opts.construction) scaffold(ctx, s, opts.progress, true);
      if (typeof opts.hpFrac === 'number' && opts.hpFrac < 0.5) {
        damageFx(ctx, s, opts.hpFrac, opts.time || 0);
      }
    }

    if (opts.tint) tintWash(ctx, s, opts.tint);

    ctx.restore();
  }

  function drawTroop(ctx, type, sx, sy, zoom, opts) {
    if (!ctx || typeof sx !== 'number' || !isFinite(sx) || typeof sy !== 'number' || !isFinite(sy)) return;
    opts = opts || {};
    pal();
    var z = (typeof zoom === 'number' && isFinite(zoom) && zoom > 0) ? zoom : 1;

    ctx.save();
    ctx.translate(sx, sy);
    ctx.scale(z, z);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    if (!opts.noShadow) shadowEll(ctx, type === 'giant' ? 12 : 7.5);

    // facing: mirror horizontally when the screen-space direction points left
    var facing = (typeof opts.facing === 'number' && isFinite(opts.facing)) ? opts.facing : 0;
    var sdx = Math.cos(facing) - Math.sin(facing);
    if (sdx < -0.001) ctx.scale(-1, 1);

    // 2-frame walk bob
    var wp = (typeof opts.walkPhase === 'number' && isFinite(opts.walkPhase)) ? opts.walkPhase : 0;
    var frac = wp - Math.floor(wp);
    if (opts.moving) ctx.translate(0, -Math.abs(Math.sin(frac * Math.PI * 2)) * 2.1);

    var fn = TROOP_FNS[type] || tFallback;
    fn(ctx, opts, frac);

    ctx.restore();
  }

  function drawProjectile(ctx, kind, sx, sy, zoom, opts) {
    if (!ctx || typeof sx !== 'number' || !isFinite(sx) || typeof sy !== 'number' || !isFinite(sy)) return;
    opts = opts || {};
    pal();
    var z = (typeof zoom === 'number' && isFinite(zoom) && zoom > 0) ? zoom : 1;
    var ang = (typeof opts.angle === 'number' && isFinite(opts.angle)) ? opts.angle : 0;

    ctx.save();
    ctx.translate(sx, sy);
    ctx.scale(z, z);
    ctx.lineCap = 'round';

    if (kind === 'arrow') {
      ctx.rotate(ang);
      line(ctx, -7.5, 0, 5.5, 0, '#8a5a2e', 1.7);
      tri(ctx, 5.5, -2, 5.5, 2, 9, 0, '#3a3f45');
      line(ctx, -7.5, 0, -9.5, -2.2, '#e8e4d8', 1.2);
      line(ctx, -7.5, 0, -9.5, 2.2, '#e8e4d8', 1.2);
    } else if (kind === 'mortar') {
      circle(ctx, 0, 0, 6, '#16181d');
      ctx.beginPath();
      ctx.arc(-1.8, -1.8, 2.6, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.2)';
      ctx.fill();
      line(ctx, 2.6, -4.6, 4.4, -7.2, '#8a6a3c', 1.3);
      var on = ((Date.now() * 0.011) % 1) > 0.5;
      circle(ctx, 4.8, -7.8, on ? 2 : 1.2, on ? '#ffd23e' : '#f08a2a');
    } else {
      // cannonball
      circle(ctx, 0, 0, 5, '#22242a');
      ctx.beginPath();
      ctx.arc(-1.5, -1.5, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fill();
    }

    ctx.restore();
  }

  function drawTree(ctx, sx, sy, zoom, seed) {
    if (!ctx || typeof sx !== 'number' || !isFinite(sx) || typeof sy !== 'number' || !isFinite(sy)) return;
    pal();
    var z = (typeof zoom === 'number' && isFinite(zoom) && zoom > 0) ? zoom : 1;
    var rnd = lcg(typeof seed === 'number' ? seed : 1);

    ctx.save();
    ctx.translate(sx, sy);
    ctx.scale(z, z);

    var pine = rnd() < 0.38;
    var h = 15 + rnd() * 13;
    var g1 = rnd() < 0.5 ? '#4e9040' : '#5aa344';
    var g2 = rnd() < 0.5 ? '#39702e' : '#417b33';

    ctx.beginPath();
    ctx.ellipse(0, 1, 9 + h * 0.2, 4 + h * 0.08, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(20, 32, 14, 0.28)';
    ctx.fill();

    if (pine) {
      quad(ctx, -1.8, 0, 1.8, 0, 1.2, -6, -1.2, -6, '#6d4a2a');
      var wgt = 12 + rnd() * 5;
      tri(ctx, -wgt, -5, wgt, -5, 0, -5 - h * 0.75, g2);
      tri(ctx, -wgt * 0.78, -5 - h * 0.42, wgt * 0.78, -5 - h * 0.42, 0, -5 - h * 1.12, shade(g2, 0.12));
      tri(ctx, -wgt * 0.5, -5 - h * 0.82, wgt * 0.5, -5 - h * 0.82, 0, -5 - h * 1.45, shade(g2, 0.22));
    } else {
      quad(ctx, -2.2, 0, 2.2, 0, 1.5, -h * 0.5, -1.5, -h * 0.5, '#6d4a2a');
      var r0 = 8 + rnd() * 5;
      circle(ctx, -r0 * 0.55, -h * 0.62, r0 * 0.8, g2);
      circle(ctx, r0 * 0.6, -h * 0.58, r0 * 0.75, shade(g2, 0.06));
      circle(ctx, 0, -h * 0.85, r0, g1);
      circle(ctx, -r0 * 0.3, -h * 0.95, r0 * 0.45, shade(g1, 0.18));
    }

    ctx.restore();
  }

  return {
    drawBuilding: drawBuilding,
    drawTroop: drawTroop,
    drawProjectile: drawProjectile,
    drawTree: drawTree
  };
})();
