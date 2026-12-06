/**
 * Hatsune Miku — 64x64 chibi dance, 6 frames, for the Ievan Polkka showcase.
 *
 * Proportions follow the chibi reference: the head is half the character, the
 * body is a stub, and the twin-tails are long enough to fall past the feet.
 * Everything is authored on a 64x64 grid; BASE_X/BASE_Y centre it in the 72x72
 * cell that gives the raised leek its headroom.
 *
 * Draw order, back to front: twin-tails, legs, skirt, torso, arms, head, bangs,
 * face, the leek (in front of the fringe), hair ties, then a 1px outline pass
 * that gives the whole sprite its black keyline.
 *
 * Contract: define drawFrame(f).
 */

var PAL = {
  outline: hex('#0a0a12'),

  hair: hex('#48a8a0'),
  hairShade: hex('#387868'),
  hairDeep: hex('#26564f'),
  hairLite: hex('#7fd4c8'),
  hairShine: hex('#e6fffb'),

  skin: hex('#f8cda8'),
  skinShade: hex('#e3a983'),

  eye: hex('#101018'),
  eyeWhite: hex('#ffffff'),
  blush: hex('#f79aa8'),
  mouth: hex('#ef6f92'),
  mouthDeep: hex('#c23a63'),

  cloth: hex('#232338'),
  clothLite: hex('#3e3e5c'),
  tie: hex('#8c8c96'),
  tieShade: hex('#5e5e68'),
  tieRed: hex('#d93a4a'),

  leekWhite: hex('#f2f6f8'),
  leekShade: hex('#c9d5dd'),
  leekGreen: hex('#4fc46a'),
  leekGreenDeep: hex('#2a8a44'),
};

// ---------------------------------------------------------------- primitives

// Authored on 64x64; the cell is 72x72 so the raised leek and the flared tails
// always have room.
var BASE_X = 4;
var BASE_Y = 6;
var OX = 0;
var OY = 0;

function X(f, x, y, c) { px(f, x + OX + BASE_X, y + OY + BASE_Y, c); }
function R(f, x, y, w, h, c) { rect(f, x + OX + BASE_X, y + OY + BASE_Y, w, h, c); }
function H(f, x, y, w, c) { hline(f, x + OX + BASE_X, y + OY + BASE_Y, w, c); }
function V(f, x, y, h, c) { vline(f, x + OX + BASE_X, y + OY + BASE_Y, h, c); }
function E(f, cx, cy, rx, ry, c) { ellipse(f, cx + OX + BASE_X, cy + OY + BASE_Y, rx, ry, c); }

function disc(f, cx, cy, r, c) { E(f, cx, cy, r, r, c); }

/** Thick line between two points — arms, stalks, tail bones. */
function limb(f, x0, y0, x1, y1, r, c) {
  var dx = x1 - x0;
  var dy = y1 - y0;
  var steps = Math.max(Math.abs(dx), Math.abs(dy));
  if (steps === 0) { disc(f, x0, y0, r, c); return; }
  for (var i = 0; i <= steps; i++) {
    var t = i / steps;
    disc(f, x0 + dx * t, y0 + dy * t, r, c);
  }
}

/** A hair lock: a rectangle that tapers to a point over `len` rows. */
function spike(f, x, y, w, len, c) {
  for (var i = 0; i < len; i++) {
    var ww = Math.max(1, Math.round(w * (1 - i / len)));
    R(f, x + Math.round((w - ww) / 2), y + i, ww, 1, c);
  }
}

/**
 * Rounded rectangle with independent top and bottom corner radii: a big top
 * radius domes the crown, a smaller one keeps the chin from pinching to a point.
 */
function roundedBox(f, x0, y0, x1, y1, rt, rb, c) {
  for (var y = y0; y <= y1; y++) {
    var d = 0;
    var r = 0;
    if (y < y0 + rt) { d = y0 + rt - y; r = rt; }
    else if (y > y1 - rb) { d = y - (y1 - rb); r = rb; }
    var inset = d > 0 ? Math.round(r - Math.sqrt(Math.max(0, r * r - d * d))) : 0;
    H(f, x0 + inset, y, x1 - x0 + 1 - 2 * inset, c);
  }
}

/**
 * One-pixel dark keyline around the silhouette. Collected first, written
 * second, so the pass never walks into pixels it just created.
 */
function outline(f, color) {
  var marks = [];
  for (var y = 0; y < FH; y++) {
    for (var x = 0; x < FW; x++) {
      if (alpha(getpx(f, x, y)) !== 0) continue;
      var touches =
        (x > 0 && alpha(getpx(f, x - 1, y)) > 40) ||
        (x < FW - 1 && alpha(getpx(f, x + 1, y)) > 40) ||
        (y > 0 && alpha(getpx(f, x, y - 1)) > 40) ||
        (y < FH - 1 && alpha(getpx(f, x, y + 1)) > 40);
      if (touches) marks.push([x, y]);
    }
  }
  for (var i = 0; i < marks.length; i++) px(f, marks[i][0], marks[i][1], color);
}

// ------------------------------------------------------------------- dancing

var FRAME_COUNT = 6;

/**
 * One pose per frame, six frames per loop. The cycle is a weight shift:
 * left -> up -> right -> squat -> flip, so consecutive beats alternate which
 * hip is loaded instead of repeating one bounce.
 *
 *   hip           horizontal pelvis shift in px; the feet stay planted
 *   drop          vertical offset of the upper body. Negative stretches up,
 *                 positive squats down. The legs follow, so the feet never
 *                 leave the floor and the skirt never opens a gap.
 *   headDx        extra head offset on top of `hip`, so the head leads the sway
 *   tailL/tailR   independent tail swing, -1..1
 *   flareL/flareR how far each tail opens outward, 0..1.3
 *   armL          the leek arm; armR the free arm
 *   leekA         leek angle from vertical, in radians; negative tilts left
 */
var POSES = [
  { hip: -1, drop: 0, headDx: 0, headDy: 0, tailL: -0.45, tailR: 0.45, flareL: 0.15, flareR: 0.15, armL: 0.90, armR: 0.20, leekA: -0.10, mouth: 'sing', eyes: 'open', blush: 0 },
  { hip: -3, drop: -1, headDx: -1, headDy: -1, tailL: -1.00, tailR: 0.25, flareL: 1.00, flareR: 0.05, armL: 0.95, armR: 0.60, leekA: -0.40, mouth: 'open', eyes: 'open', blush: 1 },
  { hip: 0, drop: -3, headDx: 0, headDy: 0, tailL: -0.55, tailR: 0.55, flareL: 1.10, flareR: 1.10, armL: 1.00, armR: 1.00, leekA: -0.20, mouth: 'open', eyes: 'happy', blush: 1 },
  { hip: 3, drop: -1, headDx: 1, headDy: 0, tailL: -0.25, tailR: 1.00, flareL: 0.05, flareR: 1.00, armL: 1.00, armR: 0.55, leekA: -0.05, mouth: 'sing', eyes: 'open', blush: 0 },
  { hip: 0, drop: 3, headDx: 0, headDy: 1, tailL: 0.30, tailR: -0.30, flareL: -0.15, flareR: -0.15, armL: 0.70, armR: 0.00, leekA: -0.30, mouth: 'smile', eyes: 'blink', blush: 1 },
  { hip: 1, drop: -2, headDx: 1, headDy: -1, tailL: 1.20, tailR: 1.20, flareL: 0.80, flareR: 0.30, armL: 1.00, armR: 0.95, leekA: -0.15, mouth: 'open', eyes: 'happy', blush: 1 },
];

// ------------------------------------------------------------------ the parts

/**
 * One twin-tail: a thick tapering chain that leaves the tie, arcs outward past
 * the head, then falls almost to the floor. `tailL/tailR` swing it and
 * `flareL/flareR` push it further out, so the pair never moves as one shape.
 */
function tail(f, side, p) {
  var baseX = side < 0 ? 21 : 43;
  var baseY = 9;
  var swing = (side < 0 ? p.tailL : p.tailR) * 3.2;
  var flare = (side < 0 ? p.flareL : p.flareR) * 4.5;

  for (var i = 0; i <= 44; i++) {
    var t = i / 44;
    var out = 2.0 + (7.0 + flare) * Math.sin(Math.PI * t * 0.62) - 2.0 * t * t;
    var x = baseX + side * out + swing * Math.sin(Math.PI * t * 0.85);
    var y = baseY + 52 * t - p.drop * 0.45 * t;
    var r = 3.8 - 1.2 * t + 0.8 * Math.sin(Math.PI * t)
      - 1.8 * Math.max(0, (t - 0.82) / 0.18);

    disc(f, x, y, r, PAL.hair);
    // shaded outer edge and a bright inner highlight keep it from reading flat
    if (t > 0.12) {
      disc(f, x + side * r * 0.5, y + 0.4, Math.max(0.8, r * 0.45), PAL.hairShade);
    }
    if (t > 0.06 && t < 0.78) {
      disc(f, x - side * r * 0.42, y, Math.max(0.7, r * 0.28), PAL.hairLite);
    }
    if (t > 0.9) disc(f, x, y, Math.max(0.6, r * 0.5), PAL.hairDeep);
  }
}

/**
 * Legs stretch and squash with `drop` while the boots stay on the floor, so a
 * squat reads as a squat instead of the whole character sliding down.
 */
function legs(f, p, drop) {
  var top = 52 + drop;
  R(f, 26, top, 4, 59 - top, PAL.cloth);
  R(f, 34, top, 4, 59 - top, PAL.cloth);
  H(f, 26, top, 4, PAL.hair);
  H(f, 34, top, 4, PAL.hair);
  R(f, 25, 59, 5, 4, PAL.cloth);
  R(f, 34, 59, 5, 4, PAL.cloth);
  H(f, 25, 62, 5, PAL.clothLite);
  H(f, 34, 62, 5, PAL.clothLite);
}

/** Pleated skirt; the hem swings wider than the waist to sell the hip sway. */
function skirt(f, p) {
  var sway = p.hip * 0.8;
  for (var y = 44; y <= 51; y++) {
    var t = (y - 44) / 7;
    var half = 6 + t * 4;
    var cx = 32 + sway * t;
    H(f, Math.round(cx - half), y, Math.round(half * 2), PAL.cloth);
  }
  for (var i = 0; i < 4; i++) V(f, 26 + i * 4, 45, 6, PAL.clothLite);
  H(f, 21 + Math.round(sway), 52, 22, PAL.hair);
}

/** Black sleeveless top with the grey tie; the chest shears toward the head. */
function torso(f, p) {
  for (var y = 33; y <= 45; y++) {
    var t = (y - 33) / 12;
    var half = 6 + t * 0.5;
    var cx = 32 + p.headDx * 0.6 * (1 - t);
    H(f, Math.round(cx - half), y, Math.round(half * 2), PAL.cloth);
  }
  E(f, 32, 34, 7, 2.5, PAL.cloth);
  R(f, 30, 35, 4, 2, PAL.tie);
  R(f, 31, 37, 2, 8, PAL.tie);
  R(f, 31, 37, 1, 8, PAL.tieShade);
}

/**
 * Shoulder -> teal sleeve -> bare forearm -> hand. `lift` 0 hangs at her side
 * and 1 raises the arm out and up. Every stroke is backed by a dark under-stroke,
 * because the arms cross the twin-tails and would otherwise dissolve into the
 * cyan. Returns the hand position.
 */
function arm(f, side, p) {
  var lift = side < 0 ? p.armL : p.armR;
  var sx = 32 + side * 7;
  var sy = 36;
  var ex = 32 + side * (7 + lift * 13);
  var ey = 40 - lift * 16;
  var cx = sx + (ex - sx) * 0.42;
  var cy = sy + (ey - sy) * 0.42;

  limb(f, sx, sy, ex, ey, 3.0, PAL.outline);
  limb(f, sx, sy, cx, cy, 2.0, PAL.hair);
  disc(f, cx, cy, 2.1, PAL.hairShade);
  limb(f, cx, cy, ex, ey, 2.0, PAL.outline);
  limb(f, cx, cy, ex, ey, 1.2, PAL.skin);
  disc(f, ex, ey, 2.6, PAL.outline);
  disc(f, ex, ey, 1.9, PAL.skin);
  return { x: ex, y: ey };
}

/**
 * The head: one rounded box for the hair, a smaller one for the face. A domed
 * crown and a soft jaw are what make the chibi read as cute rather than boxy.
 */
function head(f, p) {
  roundedBox(f, 17, 2, 47, 33, 10, 9, PAL.hair);
  roundedBox(f, 23, 15, 41, 33, 8, 4, PAL.skin);
}

/** Asymmetric fringe with pointed locks over the brow, plus a crown shine. */
function bangs(f, p) {
  R(f, 20, 11, 25, 4, PAL.hair);
  spike(f, 20, 14, 4, 6, PAL.hair);
  spike(f, 25, 14, 4, 4, PAL.hair);
  spike(f, 30, 14, 4, 5, PAL.hair);
  spike(f, 35, 14, 4, 3, PAL.hair);
  spike(f, 40, 14, 3, 5, PAL.hair);

  H(f, 25, 9, 12, PAL.hairShine);
  X(f, 23, 10, PAL.hairShine);
  X(f, 38, 10, PAL.hairShine);
}

/**
 * Big solid eyes with a square highlight, blush, and an open singing mouth —
 * the three features that carry the reference's expression.
 */
function face(f, p) {
  for (var i = 0; i < 2; i++) {
    var x = i === 0 ? 25 : 35;

    if (p.eyes === 'blink') {
      H(f, x, 22, 5, PAL.eye);
      X(f, x + 1, 21, PAL.eye);
      X(f, x + 3, 21, PAL.eye);
      continue;
    }
    if (p.eyes === 'happy') {
      H(f, x, 23, 5, PAL.eye);
      X(f, x, 22, PAL.eye);
      X(f, x + 4, 22, PAL.eye);
      continue;
    }

    R(f, x, 19, 5, 7, PAL.eye);
    R(f, x + 1, 20, 2, 2, PAL.eyeWhite);
    X(f, x + 3, 23, PAL.eyeWhite);
  }

  // blush, heavier on the big beats
  H(f, 23, 26, 3, PAL.blush);
  H(f, 39, 26, 3, PAL.blush);
  if (p.blush) {
    X(f, 24, 27, PAL.blush);
    X(f, 40, 27, PAL.blush);
  }

  // mouth
  if (p.mouth === 'open') {
    R(f, 30, 27, 5, 4, PAL.mouth);
    H(f, 30, 27, 5, PAL.mouthDeep);
    X(f, 31, 30, PAL.mouthDeep);
    X(f, 33, 30, PAL.mouthDeep);
  } else if (p.mouth === 'sing') {
    R(f, 30, 28, 4, 3, PAL.mouth);
    H(f, 30, 28, 4, PAL.mouthDeep);
  } else {
    H(f, 30, 29, 5, PAL.mouthDeep);
    X(f, 30, 28, PAL.mouth);
    X(f, 34, 28, PAL.mouth);
  }
}

/** The red ties that hold the twin-tails, at the top corners of the head. */
function hairTie(f, side, p) {
  var x = side < 0 ? 19 : 42;
  R(f, x, 7, 3, 5, PAL.tieRed);
  H(f, x, 11, 3, PAL.mouthDeep);
}

/**
 * The leek, drawn from an absolute hand position so it can sit in front of the
 * hair. Every stroke is laid down twice: a dark silhouette first, then the leek,
 * so it separates from both the cyan hair and the bright sky behind it.
 */
function leek(f, hand, p) {
  var a = p.leekA;
  var dx = Math.sin(a);
  var dy = -Math.cos(a);
  var len = 20;
  var leaf = 7;
  var tipX = hand.x + dx * len;
  var tipY = hand.y + dy * len;
  var bx = hand.x;
  var by = hand.y - 1;
  var leaves = [
    [tipX + Math.sin(a - 0.6) * leaf, tipY - Math.cos(a - 0.6) * leaf],
    [tipX + Math.sin(a + 0.6) * leaf, tipY - Math.cos(a + 0.6) * leaf],
    [tipX + dx * (leaf + 2), tipY + dy * (leaf + 2)],
  ];

  E(f, bx, by, 6.8, 7.4, PAL.outline);
  limb(f, bx + dx * 2, by + dy * 2, tipX, tipY, 3.4, PAL.outline);
  for (var i = 0; i < leaves.length; i++) {
    limb(f, tipX, tipY, leaves[i][0], leaves[i][1], 2.4, PAL.outline);
  }

  E(f, bx, by, 5.6, 6.2, PAL.leekWhite);
  V(f, bx - 3, by - 3, 5, PAL.leekShade);
  H(f, bx - 3, by + 3, 6, PAL.leekShade);
  X(f, bx + 2, by - 3, PAL.leekWhite);

  limb(f, bx + dx * 3, by + dy * 3, tipX, tipY, 2.6, PAL.leekGreen);
  limb(f, bx + dx * 3 - 1, by + dy * 3, tipX - 1, tipY, 0.7, PAL.leekGreenDeep);

  limb(f, tipX, tipY, leaves[0][0], leaves[0][1], 1.6, PAL.leekGreen);
  limb(f, tipX, tipY, leaves[1][0], leaves[1][1], 1.6, PAL.leekGreenDeep);
  limb(f, tipX, tipY, leaves[2][0], leaves[2][1], 1.4, PAL.leekGreen);
}

// ---------------------------------------------------------------- frame entry

function drawFrame(f) {
  var p = POSES[f % FRAME_COUNT];
  var drop = p.drop;

  // tails sit behind the body and swing with their own lag
  OX = Math.round(p.hip * 0.4);
  OY = drop;
  tail(f, -1, p);
  tail(f, 1, p);

  // feet stay planted: the legs absorb the drop instead of sliding
  OX = Math.round(p.hip * 0.3);
  OY = 0;
  legs(f, p, drop);

  OX = p.hip;
  OY = drop;
  skirt(f, p);

  OX = Math.round(p.hip * 0.85);
  OY = drop;
  torso(f, p);

  var leekHand = arm(f, -1, p);
  arm(f, 1, p);

  OX = p.hip + p.headDx;
  OY = drop + p.headDy;
  head(f, p);
  bangs(f, p);
  face(f, p);

  // drawn last, from absolute coordinates, so it reads in front of the fringe
  OX = 0;
  OY = 0;
  leek(f, leekHand, p);

  OX = p.hip + p.headDx;
  OY = drop + p.headDy;
  hairTie(f, -1, p);
  hairTie(f, 1, p);

  outline(f, PAL.outline);
}
