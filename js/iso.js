/* Clash Lite — js/iso.js
 * Global: Iso — the ONLY module that converts grid <-> screen.
 *
 * World pixel scale at zoom 1: one tile is a 2:1 diamond, CONFIG.iso.tileW (64) px
 * wide and CONFIG.iso.tileH (32) px tall:
 *   worldX = (gx - gy) * tileW/2
 *   worldY = (gx + gy) * tileH/2
 * Camera = { x, y, zoom } where (x, y) is the world point shown at canvas center:
 *   screenX = (worldX - cam.x) * zoom + viewportW/2   (same for y)
 *
 * Pure math + a viewport size. No DOM access besides reading the canvas passed
 * to init(). No top-level side effects.
 */

var Iso = (function () {
  'use strict';

  var vw = 1280;
  var vh = 800;
  var cam = { x: 0, y: 640, zoom: 0.8 };

  function cfgIso() {
    return (typeof CONFIG !== 'undefined' && CONFIG.iso) ? CONFIG.iso : { tileW: 64, tileH: 32 };
  }

  function cfgCam() {
    return (typeof CONFIG !== 'undefined' && CONFIG.camera)
      ? CONFIG.camera
      : { minZoom: 0.45, maxZoom: 2.5, initialZoom: 0.8 };
  }

  function gridSize() {
    return (typeof CONFIG !== 'undefined' && CONFIG.GRID_SIZE) ? CONFIG.GRID_SIZE : 40;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  /* Keep the camera target inside the grid diamond's world bounding box,
   * with ~4 tiles of slack, so the village can never be lost off-screen. */
  function clampCam() {
    var iso = cfgIso();
    var c = cfgCam();
    var n = gridSize();
    if (!isFinite(cam.zoom) || cam.zoom <= 0) cam.zoom = c.initialZoom || 1;
    cam.zoom = clamp(cam.zoom, c.minZoom, c.maxZoom);

    var halfX = n * iso.tileW / 2;      // worldX spans [-halfX, +halfX]  (±1280)
    var maxY = n * iso.tileH;           // worldY spans [0, maxY]         (1280)
    var slackX = 4 * iso.tileW;
    var slackY = 4 * iso.tileH;

    if (!isFinite(cam.x)) cam.x = 0;
    if (!isFinite(cam.y)) cam.y = maxY / 2;
    cam.x = clamp(cam.x, -halfX - slackX, halfX + slackX);
    cam.y = clamp(cam.y, -slackY, maxY + slackY);
  }

  var api = {

    /* Store the canvas size as the viewport; center the camera on the middle
     * of the grid at the configured initial zoom. */
    init: function (canvas) {
      if (canvas && canvas.width > 0) vw = canvas.width;
      if (canvas && canvas.height > 0) vh = canvas.height;
      var c = cfgCam();
      var n = gridSize();
      cam.zoom = c.initialZoom;
      api.centerOnGrid(n / 2, n / 2);
    },

    /* main.js calls this whenever the canvas is resized. */
    resize: function (w, h) {
      if (typeof w === 'number' && isFinite(w) && w > 0) vw = w;
      if (typeof h === 'number' && isFinite(h) && h > 0) vh = h;
      clampCam();
    },

    /* Float grid units -> screen px. */
    gridToScreen: function (gx, gy) {
      var iso = cfgIso();
      var wx = (gx - gy) * (iso.tileW / 2);
      var wy = (gx + gy) * (iso.tileH / 2);
      return {
        x: (wx - cam.x) * cam.zoom + vw / 2,
        y: (wy - cam.y) * cam.zoom + vh / 2
      };
    },

    /* Screen px -> FLOAT grid units (may be outside [0, GRID_SIZE)). */
    screenToGrid: function (sx, sy) {
      var iso = cfgIso();
      var wx = (sx - vw / 2) / cam.zoom + cam.x;
      var wy = (sy - vh / 2) / cam.zoom + cam.y;
      var a = wx / (iso.tileW / 2);     // = gx - gy
      var b = wy / (iso.tileH / 2);     // = gx + gy
      return { x: (a + b) / 2, y: (b - a) / 2 };
    },

    /* Screen px -> INT tile. May be out of bounds; callers check. */
    pickTile: function (sx, sy) {
      var g = api.screenToGrid(sx, sy);
      return { x: Math.floor(g.x), y: Math.floor(g.y) };
    },

    /* Pan so the world content follows a drag of (dxPx, dyPx) screen px. */
    panBy: function (dxPx, dyPx) {
      if (typeof dxPx === 'number' && isFinite(dxPx)) cam.x -= dxPx / cam.zoom;
      if (typeof dyPx === 'number' && isFinite(dyPx)) cam.y -= dyPx / cam.zoom;
      clampCam();
    },

    /* Multiply zoom by factor (clamped) while keeping the world point under
     * screen (sx, sy) stationary. */
    zoomAt: function (sx, sy, factor) {
      if (typeof factor !== 'number' || !isFinite(factor) || factor <= 0) return;
      if (typeof sx !== 'number' || !isFinite(sx)) sx = vw / 2;
      if (typeof sy !== 'number' || !isFinite(sy)) sy = vh / 2;
      var c = cfgCam();
      var wx = (sx - vw / 2) / cam.zoom + cam.x;
      var wy = (sy - vh / 2) / cam.zoom + cam.y;
      cam.zoom = clamp(cam.zoom * factor, c.minZoom, c.maxZoom);
      cam.x = wx - (sx - vw / 2) / cam.zoom;
      cam.y = wy - (sy - vh / 2) / cam.zoom;
      clampCam();
    },

    /* Point the camera at a grid position. */
    centerOnGrid: function (gx, gy) {
      var iso = cfgIso();
      if (typeof gx !== 'number' || !isFinite(gx)) gx = gridSize() / 2;
      if (typeof gy !== 'number' || !isFinite(gy)) gy = gridSize() / 2;
      cam.x = (gx - gy) * (iso.tileW / 2);
      cam.y = (gx + gy) * (iso.tileH / 2);
      clampCam();
    },

    /* Live camera values; treat as read-only. */
    getCamera: function () {
      return cam;
    },

    setCamera: function (x, y, zoom) {
      if (typeof x === 'number' && isFinite(x)) cam.x = x;
      if (typeof y === 'number' && isFinite(y)) cam.y = y;
      if (typeof zoom === 'number' && isFinite(zoom) && zoom > 0) cam.zoom = zoom;
      clampCam();
    },

    getTileScreenSize: function () {
      var iso = cfgIso();
      return { w: iso.tileW * cam.zoom, h: iso.tileH * cam.zoom };
    }
  };

  return api;
})();
