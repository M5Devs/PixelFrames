/**
 * PixelFrames demo art — a 32x32, 4-frame bouncing slime.
 *
 * Contract: define drawFrame(f). Everything is deterministic so a render is
 * byte-identical on every machine.
 *
 * The sheet cells are 32x32 and the character bounces *inside* its cell, so a
 * consumer only has to show one cell at a time — no motion math needed.
 */

var PAL = {
  outline: hex('#0b2318'),
  bodyTop: hex('#a7f3a0'),
  body: hex('#5be36b'),
  bodyLow: hex('#3ac95a'),
  bodyDeep: hex('#2aa84a'),
  shine: hex('#e8ffe4'),
  eye: hex('#0a1f14'),
  glint: hex('#ffffff'),
  mouth: hex('#12301d'),
  shadow: rgba(6, 22, 16, 62),
};

// w/h = blob size, top = y of the blob top, squint = eye height in px,
// mouth = mouth style, shadow = shadow size multiplier.
var STATES = [
  { w: 26, h: 12, top: 17, squint: 1, mouth: 'grin', shadow: 1.0 },
  { w: 20, h: 17, top: 10, squint: 2, mouth: 'open', shadow: 0.8 },
  { w: 16, h: 21, top: 4, squint: 2, mouth: 'open', shadow: 0.55 },
  { w: 21, h: 16, top: 11, squint: 2, mouth: 'grin', shadow: 0.85 },
];

/** Superellipse blob mask: domed top, flat bottom. */
function blobMask(w, h) {
  var grid = [];
  var half = (w - 1) / 2;
  for (var y = 0; y < h; y++) {
    var row = [];
    var t = (y + 0.5) / h;
    var hw;
    if (t > 0.94) {
      hw = half * 0.9; // flat base
    } else {
      var dy = (t - 0.5) / 0.5;
      hw = half * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(dy), 2.5)), 1 / 2.5);
    }
    var x0 = Math.round(half - hw);
    var x1 = Math.round(half + hw);
    for (var x = 0; x < w; x++) row.push(x >= x0 && x <= x1 ? 1 : 0);
    grid.push(row);
  }
  return grid;
}

function span(mask, y) {
  var row = mask[y];
  if (!row) return null;
  var first = -1;
  var last = -1;
  for (var x = 0; x < row.length; x++) {
    if (row[x]) {
      if (first < 0) first = x;
      last = x;
    }
  }
  return first < 0 ? null : { x0: first, x1: last };
}

function drawShadow(state) {
  var rx = Math.max(4, (state.w / 2) * 0.4);
  var ry = 0.7 + state.shadow * 0.8;
  ellipse(0, 16, 30, rx, ry, PAL.shadow);
}

function drawBlob(f, state) {
  var w = state.w;
  var h = state.h;
  var ox = Math.round((FW - w) / 2);
  var oy = state.top;
  var mask = blobMask(w, h);
  var at = function (x, y) {
    if (x < 0 || y < 0 || y >= h || x >= w) return 0;
    return mask[y][x];
  };

  var shineX = ox + Math.round(w * 0.33);
  var shineY = oy + Math.round(h * 0.26);

  for (var y = 0; y < h; y++) {
    for (var x = 0; x < w; x++) {
      if (!mask[y][x]) continue;
      var edge = !at(x - 1, y) || !at(x + 1, y) || !at(x, y - 1) || !at(x, y + 1);
      if (edge) {
        px(f, ox + x, oy + y, PAL.outline);
        continue;
      }
      var t = y / (h - 1);
      var color = t < 0.22 ? PAL.bodyTop : t < 0.62 ? PAL.body : t < 0.9 ? PAL.bodyLow : PAL.bodyDeep;
      var dx = ox + x - shineX;
      var dy = oy + y - shineY;
      if (dx * dx + dy * dy < 3.4) color = PAL.shine;
      px(f, ox + x, oy + y, color);
    }
  }
  return { ox: ox, oy: oy, mask: mask };
}

function drawFace(f, state, blob) {
  var mask = blob.mask;
  var eyeRow = Math.min(mask.length - 3, Math.max(2, Math.round(mask.length * 0.5)));
  var eyes = span(mask, eyeRow);
  if (!eyes) return;

  var cx = blob.ox + Math.round((eyes.x0 + eyes.x1) / 2);
  var gap = Math.max(3, Math.round((eyes.x1 - eyes.x0) * 0.19));
  var minX = blob.ox + eyes.x0 + 1;
  var maxX = blob.ox + eyes.x1 - 1;
  var leftX = Math.max(minX, cx - gap);
  var rightX = Math.min(maxX, cx + gap);
  var eyeY = blob.oy + eyeRow;
  var eyeH = Math.min(state.squint, 2);

  for (var i = 0; i < 2; i++) {
    var ex = i === 0 ? leftX : rightX;
    px(f, ex, eyeY, PAL.glint);
    if (eyeH > 1) {
      px(f, ex, eyeY + 1, PAL.eye);
      px(f, ex + 1, eyeY + 1, PAL.eye);
      px(f, ex + 1, eyeY, PAL.glint);
    } else {
      px(f, ex + 1, eyeY, PAL.eye);
    }
  }

  var mouthRow = Math.min(mask.length - 2, eyeRow + Math.max(2, Math.round(mask.length * 0.2)));
  var mouth = span(mask, mouthRow);
  if (!mouth) return;
  var mx = blob.ox + Math.round((mouth.x0 + mouth.x1) / 2);
  var my = blob.oy + mouthRow;

  if (state.mouth === 'grin') {
    px(f, mx - 1, my, PAL.mouth);
    px(f, mx, my, PAL.mouth);
    px(f, mx - 2, my - 1, PAL.mouth);
    px(f, mx + 1, my - 1, PAL.mouth);
  } else {
    px(f, mx - 1, my - 1, PAL.mouth);
    px(f, mx, my - 1, PAL.mouth);
    px(f, mx - 1, my, PAL.mouth);
    px(f, mx, my, PAL.mouth);
  }
}

function drawFrame(f) {
  var state = STATES[f % STATES.length];
  drawShadow(state);
  var blob = drawBlob(f, state);
  drawFace(f, state, blob);
}
