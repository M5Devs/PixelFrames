/**
 * PixelFrames demo backdrop — a 320x180 retro dusk landscape.
 *
 * One frame; the composition scales it 6x to 1920x1080 with
 * `image-rendering: pixelated`, so every art pixel stays a hard 6x6 block.
 *
 * Deterministic: a fixed-seed LCG stands in for Math.random so the backdrop is
 * identical on every render.
 */

var W = 320;
var H = 180;
var HORIZON = 132;

var SKY = ['#160f2e', '#241545', '#3a1f5c', '#5c2b63', '#8f3a5c', '#c25a4e', '#e8834a', '#f7b25c'];

var seed = 20260101;
function rnd() {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
}

function skyBand(y) {
  var t = y / HORIZON;
  var idx = Math.floor(t * SKY.length);
  return Math.min(SKY.length - 1, Math.max(0, idx));
}

function drawSky() {
  for (var y = 0; y < HORIZON; y++) {
    var band = skyBand(y);
    var next = Math.min(SKY.length - 1, band + 1);
    var base = hex(SKY[band]);
    var blend = hex(SKY[next]);
    // 2-row checkerboard dither at each band seam for that 8-bit look
    var seam = y % Math.max(1, Math.floor(HORIZON / SKY.length)) >= Math.floor(HORIZON / SKY.length) - 2;
    for (var x = 0; x < W; x++) {
      var color = base;
      if (seam && (x + y) % 2 === 0) color = blend;
      px(0, x, y, color);
    }
  }
}

function drawStars() {
  for (var i = 0; i < 90; i++) {
    var x = Math.floor(rnd() * W);
    var y = Math.floor(rnd() * (HORIZON - 40));
    var bright = rnd() > 0.75;
    var color = bright ? hex('#fffdf0') : hex('#b9a8d6');
    px(0, x, y, color);
    if (bright) {
      px(0, x + 1, y, hex('#8f7fb5'));
      px(0, x, y + 1, hex('#8f7fb5'));
    }
  }
}

function drawMoon() {
  var cx = 246;
  var cy = 40;
  var r = 16;
  ellipse(0, cx, cy, r, r, hex('#f6e7b6'));
  ellipse(0, cx - 4, cy - 3, 4, 4, hex('#e6d29a'));
  ellipse(0, cx + 5, cy + 4, 3, 3, hex('#e6d29a'));
  ellipse(0, cx + 2, cy - 7, 2, 2, hex('#e6d29a'));
  // crescent shadow
  ellipse(0, cx + 7, cy - 5, r - 2, r - 2, hex('#3a1f5c'));
}

function drawRidge(baseY, amplitude, color, step) {
  var height = [];
  var y = baseY;
  for (var x = 0; x < W; x++) {
    if (x % step === 0) {
      y += (rnd() - 0.5) * amplitude * 2;
      y = Math.max(baseY - amplitude, Math.min(baseY + amplitude * 0.3, y));
    }
    height.push(Math.round(y));
  }
  for (var i = 0; i < W; i++) {
    for (var yy = height[i]; yy < H; yy++) px(0, i, yy, color);
  }
  return height;
}

function drawPine(x, baseY, h, color, light) {
  var halfW = Math.max(2, Math.round(h * 0.22));
  for (var row = 0; row < h; row++) {
    var t = row / h;
    var w = Math.round(halfW * t);
    hline(0, x - w, baseY - h + row, w * 2 + 1, color);
  }
  px(0, x, baseY - 1, light);
  vline(0, x, baseY, 3, hex('#2a1a1a'));
}

function drawScene() {
  drawSky();
  drawStars();
  drawMoon();

  drawRidge(96, 9, hex('#3b2a5c'), 11); // far range
  drawRidge(110, 7, hex('#2a2246'), 9); // second range
  drawRidge(124, 5, hex('#1b2b3d'), 7); // near hills

  // ground
  for (var y = HORIZON; y < H; y++) {
    var color = y < HORIZON + 6 ? hex('#2f5a41') : y < HORIZON + 18 ? hex('#24452f') : hex('#16291f');
    hline(0, 0, y, W, color);
  }
  // grass speckle
  for (var i = 0; i < 240; i++) {
    var gx = Math.floor(rnd() * W);
    var gy = HORIZON + 1 + Math.floor(rnd() * 8);
    px(0, gx, gy, rnd() > 0.5 ? hex('#4d8a5c') : hex('#1c3527'));
  }
  // dirt speckle
  for (var j = 0; j < 200; j++) {
    var dx = Math.floor(rnd() * W);
    var dy = HORIZON + 20 + Math.floor(rnd() * (H - HORIZON - 22));
    px(0, dx, dy, rnd() > 0.5 ? hex('#1d3527') : hex('#0f1f17'));
  }

  drawPine(38, HORIZON + 2, 34, hex('#12291f'), hex('#2c5c3c'));
  drawPine(60, HORIZON + 3, 24, hex('#0f2419'), hex('#245032'));
  drawPine(276, HORIZON + 2, 30, hex('#12291f'), hex('#2c5c3c'));
  drawPine(296, HORIZON + 4, 21, hex('#0f2419'), hex('#245032'));
}

function drawFrame(f) {
  drawScene();
}
