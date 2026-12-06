/**
 * Ievan Polkka stage — 320x180 retro concert backdrop.
 *
 * One static frame: a purple night sky, two spotlight cones, a neon horizon
 * glow and a perspective grid floor that reads as a synthwave stage. The
 * horizon sits at y=96 so a 512px character standing at the bottom centre
 * looks planted on the floor rather than floating.
 *
 * Deterministic: the only randomness is a seeded LCG.
 */

var W = 320;
var H = 180;
var HORIZON = 96;
var VPX = 160;

var PAL = {
  skyTop: hex('#0b1026'),
  skyMid: hex('#1b1240'),
  skyLow: hex('#3b1d5e'),
  skyGlow: hex('#7b2d8e'),
  horizon: hex('#f472b6'),
  horizonHot: hex('#fde68a'),

  gridFar: hex('#2a1b4d'),
  gridNear: hex('#22d3ee'),
  gridHot: hex('#67e8f9'),
  floor: hex('#120c24'),
  floorShine: hex('#1e1440'),

  spot: hex('#14163a'),
  spotCore: hex('#1b1f46'),
  spotWarm: hex('#2a1c4a'),

  stage: hex('#0d0a1c'),
  stageLip: hex('#22d3ee'),
  stageTrim: hex('#e0f2fe'),
  crowd: hex('#080513'),
  star: hex('#dbeafe'),
  starDim: hex('#93c5fd'),
};

// seeded LCG — Math.random() would break byte-identical renders
var _seed = 0x5eed1234;
function rnd() {
  _seed = (_seed * 1664525 + 1013904223) % 4294967296;
  return _seed / 4294967296;
}

function px_(x, y, c) {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  px(0, x, y, c);
}

function hline_(x, y, w, c) {
  for (var i = 0; i < w; i++) px_(x + i, y, c);
}

/** Bresenham, so the grid diagonals stay crisp instead of stepping oddly. */
function line_(x0, y0, x1, y1, c) {
  var dx = Math.abs(x1 - x0);
  var dy = Math.abs(y1 - y0);
  var sx = x0 < x1 ? 1 : -1;
  var sy = y0 < y1 ? 1 : -1;
  var err = dx - dy;
  for (;;) {
    px_(x0, y0, c);
    if (x0 === x1 && y0 === y1) break;
    var e2 = 2 * err;
    if (e2 > -dy) { err -= dy; x0 += sx; }
    if (e2 < dx) { err += dx; y0 += sy; }
  }
}

function sky() {
  var bands = [
    [0, 30, PAL.skyTop],
    [30, 55, PAL.skyMid],
    [55, 78, PAL.skyLow],
    [78, 90, PAL.skyGlow],
    [90, 96, PAL.horizon],
  ];
  for (var i = 0; i < bands.length; i++) {
    for (var y = bands[i][0]; y < bands[i][1]; y++) {
      hline_(0, y, W, bands[i][2]);
    }
  }
  // hot line right on the horizon
  hline_(0, 95, W, PAL.horizonHot);

  // stars above the glow, denser near the top
  for (var s = 0; s < 150; s++) {
    var x = Math.floor(rnd() * W);
    var y = Math.floor(rnd() * 80);
    var roll = rnd();
    if (roll > 0.55) continue;
    px_(x, y, roll < 0.16 ? PAL.star : PAL.starDim);
  }
}

/**
 * Two spotlight cones falling from the rig, plus a soft pool on the floor.
 * The beams composite a light overlay onto whatever is behind them, so they
 * brighten the sky instead of painting a flat wedge over it.
 */
function spotlights() {
  var beams = [
    { x0: 40, spread: 34 },
    { x0: 280, spread: -34 },
  ];
  for (var b = 0; b < beams.length; b++) {
    var beam = beams[b];
    for (var y = 2; y < HORIZON + 4; y++) {
      var t = y / HORIZON;
      var half = 2 + t * 26;
      var cx = beam.x0 + beam.spread * t;
      for (var x = Math.floor(cx - half); x <= cx + half; x++) {
        if (x < 0 || x >= W) continue;
        var edge = Math.abs(x - cx) / Math.max(1, half);
        if (edge > 0.8) continue;
        var strength = edge < 0.3 ? 46 : edge < 0.55 ? 26 : 12;
        var light = rgba(198, 222, 255, strength);
        px_(x, y, blend(getpx(0, x, y), light));
      }
    }
  }

  // soft pools where the beams land
  for (var p = 0; p < 2; p++) {
    var px0 = p === 0 ? 62 : 258;
    var py0 = HORIZON + 4;
    for (var yy = py0; yy < py0 + 26; yy++) {
      var halfw = 10 + (yy - py0) * 1.5;
      for (var xx = Math.floor(px0 - halfw); xx <= px0 + halfw; xx++) {
        if (xx < 0 || xx >= W) continue;
        if ((xx + yy) % 3 !== 0) continue;
        px_(xx, yy, blend(getpx(0, xx, yy), rgba(120, 220, 255, 40)));
      }
    }
  }
}

/** Perspective floor: horizontals compress towards the horizon, verticals fan. */
function gridFloor() {
  for (var y = HORIZON + 1; y < H; y++) {
    hline_(0, y, W, PAL.floor);
  }

  // horizontal rails, spacing growing with distance from the horizon
  for (var k = 1; k <= 13; k++) {
    var y = HORIZON + Math.round(Math.pow(k, 1.75) * 0.62);
    if (y >= H) break;
    var color = k > 8 ? PAL.gridHot : PAL.gridNear;
    for (var x = 0; x < W; x++) {
      // fade the rails out at the edges
      var edge = Math.min(x, W - 1 - x);
      if (edge < 6 && k < 4) continue;
      px_(x, y, color);
    }
  }

  // verticals converging on the vanishing point
  for (var i = -9; i <= 9; i++) {
    var bx = VPX + i * 46;
    var color2 = Math.abs(i) <= 3 ? PAL.gridHot : PAL.gridNear;
    line_(VPX, HORIZON, bx, H - 1, color2);
  }

  // glowing horizon seam
  hline_(0, HORIZON, W, PAL.horizonHot);
  hline_(0, HORIZON + 1, W, PAL.horizon);
}

/** Dark stage apron and a low crowd silhouette so the character has a ground. */
function stageFront() {
  for (var y = 150; y < H; y++) {
    hline_(0, y, W, PAL.stage);
  }
  hline_(0, 150, W, PAL.stageLip);
  hline_(0, 151, W, PAL.stageTrim);

  // crowd bumps along the bottom edge
  var x = 0;
  while (x < W) {
    var w = 7 + Math.floor(rnd() * 9);
    var h = 5 + Math.floor(rnd() * 7);
    for (var yy = H - h; yy < H; yy++) {
      for (var xx = x; xx < x + w && xx < W; xx++) {
        // rounded head
        var dy = yy - (H - h);
        var dx = xx - (x + w / 2);
        if (dy * dy / 12 + dx * dx / (w * w / 4) <= 1 || dy > 4) px_(xx, yy, PAL.crowd);
      }
    }
    x += w + 1 + Math.floor(rnd() * 3);
  }
}

function drawFrame(f) {
  sky();
  spotlights();
  gridFloor();
  stageFront();
}
