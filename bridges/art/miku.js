/**
 * Hatsune Miku — 64x64, 6-frame chibi dance for the Ievan Polkka showcase.
 *
 * Everything is drawn in a 64x64 local space; the pose only shifts the origin
 * (bounce/lean) and the tail/arm angles, so the character stays on model and
 * every frame reads as the same person.
 *
 * Silhouette checklist, in draw order: twin-tails behind, thigh-highs, pleated
 * skirt, sleeveless top with tie, detached sleeves, the leek, then head, bangs,
 * headphones, face and hair ties. A dark outline pass runs last.
 *
 * Contract: define drawFrame(f).
 */

var PAL = {
  outline: hex('#0a1018'),

  hair: hex('#39c5bb'),
  hairMid: hex('#1e847f'),
  hairDeep: hex('#136b66'),
  hairLite: hex('#99ffee'),
  hairShine: hex('#d8fff8'),

  tie: hex('#1a1a2e'),
  tieRed: hex('#e63946'),

  skin: hex('#ffe0bd'),
  skinShade: hex('#e8b48c'),
  skinDeep: hex('#cf9070'),

  eyeWhite: hex('#f7feff'),
  iris: hex('#2ba9a0'),
  irisDeep: hex('#146c68'),
  pupil: hex('#0b2a2e'),
  lash: hex('#14232b'),
  blush: hex('#f7a8a8'),

  top: hex('#cbd5e1'),
  topShade: hex('#94a3b8'),
  topLite: hex('#eef2f7'),

  skirt: hex('#1e293b'),
  skirtShade: hex('#131c29'),
  skirtTrim: hex('#39c5bb'),

  sleeve: hex('#1a1a2e'),
  sleeveLite: hex('#334155'),

  headset: hex('#1a1a2e'),
  headsetLite: hex('#3b4252'),
  headsetCyan: hex('#39c5bb'),
  headsetPink: hex('#e63946'),

  leekWhite: hex('#f8fafc'),
  leekWhiteShade: hex('#d3dde6'),
  leekGreen: hex('#4ade80'),
  leekGreenDeep: hex('#15803d'),
};

// ---------------------------------------------------------------- primitives

// The art is authored on a 64x64 grid; the cell is 72x72 so the raised leek has
// headroom and the flared tails never touch an edge.
var BASE_X = 4;
var BASE_Y = 6;
var OX = 0;
var OY = 0;

function X(f, x, y, c) { px(f, x + OX + BASE_X, y + OY + BASE_Y, c); }
function R(f, x, y, w, h, c) { rect(f, x + OX + BASE_X, y + OY + BASE_Y, w, h, c); }
function H(f, x, y, w, c) { hline(f, x + OX + BASE_X, y + OY + BASE_Y, w, c); }
function V(f, x, y, h, c) { vline(f, x + OX + BASE_X, y + OY + BASE_Y, h, c); }
function E(f, cx, cy, rx, ry, c) { ellipse(f, cx + OX + BASE_X, cy + OY + BASE_Y, rx, ry, c); }

/** Filled circle, used for the twin-tail chain. */
function disc(f, cx, cy, r, c) { E(f, cx, cy, r, r, c); }

/** Thick line between two points — arms and the leek. */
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

/**
 * One-pixel dark outline around the silhouette. Collected first, written
 * second, so the pass does not walk into the pixels it just created.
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
 * left -> up -> right -> down -> flip, so consecutive beats alternate which hip
 * is loaded instead of repeating one bounce.
 *
 *   hip           horizontal pelvis shift in px; the feet stay planted
 *   drop          vertical offset of the upper body. Negative stretches up,
 *                 positive squats down. The legs follow, so the feet never
 *                 leave the floor and the skirt never opens a gap.
 *   headDx        extra head offset on top of `hip`, so the head leads the sway
 *   tailL/tailR   independent tail swing, -1..1
 *   flareL/flareR how far each tail opens outward, 0..1.3
 *   armL/armR     arm lift, -0.2..1
 *   leekA         leek angle in radians from vertical; negative tilts left
 */
var POSES = [
  { hip: -1, drop: 0, headDx: 0, headDy: 0, tailL: -0.45, tailR: 0.45, flareL: 0.15, flareR: 0.15, armL: 0.20, armR: 0.90, leekA: -0.05, mouth: 'sing', eyes: 'open', blush: 0 },
  { hip: -3, drop: -1, headDx: -1, headDy: 0, tailL: -1.00, tailR: 0.25, flareL: 1.00, flareR: 0.05, armL: 0.60, armR: 0.95, leekA: -0.35, mouth: 'open', eyes: 'open', blush: 1 },
  { hip: 0, drop: -3, headDx: 0, headDy: 0, tailL: -0.55, tailR: 0.55, flareL: 1.10, flareR: 1.10, armL: 1.00, armR: 1.00, leekA: 0.00, mouth: 'open', eyes: 'happy', blush: 1 },
  { hip: 3, drop: -1, headDx: 1, headDy: 0, tailL: -0.25, tailR: 1.00, flareL: 0.05, flareR: 1.00, armL: 0.55, armR: 1.00, leekA: 0.40, mouth: 'sing', eyes: 'open', blush: 0 },
  { hip: 0, drop: 3, headDx: 0, headDy: 0, tailL: 0.30, tailR: -0.30, flareL: -0.15, flareR: -0.15, armL: 0.00, armR: 0.70, leekA: 0.20, mouth: 'smile', eyes: 'blink', blush: 1 },
  { hip: 1, drop: -2, headDx: 1, headDy: 0, tailL: 1.20, tailR: 1.20, flareL: 0.80, flareR: 0.30, armL: 0.95, armR: 1.00, leekA: 0.30, mouth: 'open', eyes: 'happy', blush: 1 },
];

// ------------------------------------------------------------------ the parts

/**
 * Twin-tail: a tapering chain along a curved path. Each side takes its own
 * swing and flare, so the pair never moves as one rigid shape, and the tip lags
 * the body bounce instead of tracking it exactly.
 */
function tail(f, side, p) {
  var baseX = side < 0 ? 16 : 48;
  var baseY = 12;
  var len = 48;
  var swing = (side < 0 ? p.tailL : p.tailR) * 8;
  var flareN = side < 0 ? p.flareL : p.flareR;
  var flare = 2 + flareN * 6;

  // flaring lifts the tail outward, so it trades vertical reach for width
  var reach = len * (1 - 0.22 * Math.min(1.4, flareN));

  for (var i = 0; i <= 52; i++) {
    var t = i / 52;
    var x = baseX + side * (1.5 * t + flare * t * t)
      + swing * Math.sin(Math.PI * t * 0.8)
      + swing * 0.35 * Math.sin(2 * Math.PI * t);
    // the tip drags behind the body: it rises late and falls late
    var y = baseY + reach * t - p.drop * 0.5 * t;

    var r = 4.2 - 2.9 * t;
    disc(f, x, y, r, t > 0.55 ? PAL.hairMid : PAL.hair);

    // inner highlight keeps the tail from reading as a flat noodle
    if (t > 0.08 && t < 0.7) {
      disc(f, x - side * r * 0.5, y, Math.max(0.7, r * 0.32), PAL.hairLite);
    }
    if (t > 0.82) disc(f, x, y, Math.max(0.55, r * 0.6), PAL.hairDeep);
  }
}

/** Black/red square hair tie at the base of a tail. */
function hairTie(f, side, p) {
  var x = side < 0 ? 13 : 46;
  var y = 11;
  R(f, x, y, 5, 4, PAL.tie);
  H(f, x, y + 1, 5, PAL.tieRed);
  X(f, x + 2, y + 3, PAL.tieRed);
}

/**
 * Legs stretch and squash with `drop` while the boots stay nailed to the floor,
 * so a squat reads as a squat rather than the whole character sinking.
 */
function legs(f, p, drop) {
  var top = 49 + drop;
  R(f, 23, top, 6, 58 - top, PAL.sleeve);
  R(f, 35, top, 6, 58 - top, PAL.sleeve);
  H(f, 23, top, 6, PAL.headsetCyan);
  H(f, 35, top, 6, PAL.headsetCyan);
  V(f, 25, top + 2, 7, PAL.sleeveLite);
  V(f, 37, top + 2, 7, PAL.sleeveLite);
  // boots flare at the ankle
  R(f, 22, 58, 8, 5, PAL.sleeve);
  R(f, 34, 58, 8, 5, PAL.sleeve);
  H(f, 22, 58, 8, PAL.sleeveLite);
  H(f, 34, 58, 8, PAL.sleeveLite);
  H(f, 22, 62, 8, PAL.outline);
  H(f, 34, 62, 8, PAL.outline);
}

/** Skirt hem swings wider than the waist, which is what sells the hip sway. */
function skirt(f, p) {
  var sway = p.hip * 0.8;
  for (var y = 42; y <= 50; y++) {
    var t = (y - 42) / 8;
    var half = 8 + t * 4;
    var cx = 32 + sway * t;
    H(f, Math.round(cx - half), y, Math.round(half * 2), PAL.skirt);
  }
  for (var i = 0; i < 6; i++) {
    V(f, 21 + i * 4 + Math.round(sway * 0.8), 43, 7, PAL.skirtShade);
  }
  H(f, 20 + Math.round(sway), 50, 25, PAL.skirtTrim);
}

/** Chest shears toward the head, so the sway reads through the whole body. */
function torso(f, p) {
  for (var y = 33; y <= 42; y++) {
    var t = (y - 33) / 9;
    var half = 6 + t * 2;
    var cx = 32 + p.headDx * 0.7 * (1 - t);
    H(f, Math.round(cx - half), y, Math.round(half * 2), PAL.top);
  }
  V(f, 26 + p.headDx, 35, 7, PAL.topShade);
  H(f, 29 + p.headDx, 34, 7, PAL.topLite);
  // bare shoulders (sleeveless top)
  R(f, 23, 33, 4, 4, PAL.skin);
  R(f, 38, 33, 4, 4, PAL.skin);
}

/** Cyan necktie, knot at the collar. */
function necktie(f, p) {
  R(f, 30, 32, 5, 3, PAL.hairMid);
  R(f, 31, 35, 3, 7, PAL.hair);
  X(f, 32, 42, PAL.hairMid);
  X(f, 31, 36, PAL.hairLite);
}

/**
 * Shoulder -> cyan cuff -> bare forearm -> hand. Every stroke is backed by a
 * dark under-stroke, because the arms cross the twin-tails and would otherwise
 * dissolve into the cyan. Returns the hand position.
 */
function arm(f, side, p) {
  var lift = side < 0 ? p.armL : p.armR;
  var sx = 32 + side * 8;
  var sy = 35;
  var ex = 32 + side * (9 + lift * 11);
  var ey = 35 - lift * 11;
  var cx = sx + (ex - sx) * 0.45;
  var cy = sy + (ey - sy) * 0.45;

  limb(f, sx, sy, ex, ey, 3.1, PAL.outline);
  limb(f, sx, sy, cx, cy, 2.0, PAL.sleeve);
  disc(f, cx, cy, 2.5, PAL.outline);
  disc(f, cx, cy, 2.0, PAL.sleeveLite);
  limb(f, cx, cy, ex, ey, 2.2, PAL.outline);
  limb(f, cx, cy, ex, ey, 1.4, PAL.skin);
  disc(f, ex, ey, 2.9, PAL.outline);
  disc(f, ex, ey, 2.1, PAL.skin);
  return { x: ex, y: ey };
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
  var len = 19;
  var leaf = 6;
  var tipX = hand.x + dx * len;
  var tipY = hand.y + dy * len;
  var bx = hand.x;
  var by = hand.y - 1;
  var leaves = [
    [tipX + Math.sin(a - 0.6) * leaf, tipY - Math.cos(a - 0.6) * leaf],
    [tipX + Math.sin(a + 0.6) * leaf, tipY - Math.cos(a + 0.6) * leaf],
    [tipX + dx * (leaf + 2), tipY + dy * (leaf + 2)],
  ];

  // dark silhouette, 1px larger all round
  E(f, bx, by, 6.2, 6.8, PAL.outline);
  limb(f, bx + dx * 2, by + dy * 2, tipX, tipY, 2.7, PAL.outline);
  for (var i = 0; i < leaves.length; i++) {
    limb(f, tipX, tipY, leaves[i][0], leaves[i][1], 2.0, PAL.outline);
  }

  // white bulb gripped in the fist
  E(f, bx, by, 5.0, 5.6, PAL.leekWhite);
  V(f, bx - 3, by - 3, 5, PAL.leekWhiteShade);
  H(f, bx - 3, by + 3, 6, PAL.leekWhiteShade);
  X(f, bx + 2, by - 3, PAL.leekWhite);

  // green stalk out of the bulb to the tip
  limb(f, bx + dx * 3, by + dy * 3, tipX, tipY, 1.9, PAL.leekGreen);
  limb(f, bx + dx * 3 - 1, by + dy * 3, tipX - 1, tipY, 0.7, PAL.leekGreenDeep);

  // leaves fanning off the tip
  limb(f, tipX, tipY, leaves[0][0], leaves[0][1], 1.2, PAL.leekGreen);
  limb(f, tipX, tipY, leaves[1][0], leaves[1][1], 1.2, PAL.leekGreenDeep);
  limb(f, tipX, tipY, leaves[2][0], leaves[2][1], 1.1, PAL.leekGreen);
}

function neck(f, p) {
  R(f, 30, 29, 4, 4, PAL.skinShade);
}

function head(f, p) {
  E(f, 32, 19, 12.4, 11.6, PAL.skin);
  // jaw shading
  H(f, 26, 28, 12, PAL.skinShade);
  H(f, 28, 29, 8, PAL.skinShade);
}

/** Bangs with a jagged fringe, plus the two long side locks. */
function bangs(f, p) {
  E(f, 32, 9, 12.8, 5.6, PAL.hair);

  // fringe points, staggered so the hairline is not a straight cut
  // x, y, w, height — a jagged hairline rather than a straight cut
  var spikes = [
    [20, 11, 4, 3], [24, 12, 5, 5], [29, 11, 3, 4], [32, 12, 3, 6],
    [35, 11, 4, 4], [39, 12, 5, 5], [44, 11, 2, 3],
  ];
  for (var i = 0; i < spikes.length; i++) {
    var s = spikes[i];
    R(f, s[0], s[1], s[2], s[3], PAL.hair);
    X(f, s[0] + 1, s[1] + s[3], PAL.hairMid);
  }
  // one long lock falling between the eyes
  R(f, 31, 12, 2, 4, PAL.hair);

  // side locks framing the face
  R(f, 19, 13, 3, 11, PAL.hair);
  R(f, 43, 13, 3, 11, PAL.hair);
  H(f, 19, 23, 3, PAL.hairMid);
  H(f, 43, 23, 3, PAL.hairMid);

  // highlight band across the crown
  H(f, 26, 6, 12, PAL.hairLite);
  H(f, 28, 5, 8, PAL.hairLite);
}

/** Headband, drawn under the hair so only the crown shows. */
function band(f, p) {
  for (var x = 21; x <= 43; x++) {
    var t = (x - 32) / 11;
    var y = 3 + Math.round(t * t * 3);
    V(f, x, y, 3, PAL.headset);
  }
}

/** Ear cups, drawn over the side locks. */
function cups(f, p) {
  for (var side = -1; side <= 1; side += 2) {
    var cx = 32 + side * 13;
    E(f, cx, 15, 3.6, 4.4, PAL.headset);
    E(f, cx, 15, 2.6, 3.4, PAL.headsetLite);
    E(f, cx, 15, 1.6, 2.4, PAL.headsetCyan);
    X(f, cx - 1, 13, PAL.headsetPink);
    R(f, cx - 1, 9, 3, 3, PAL.headset);
    H(f, cx - 1, 9, 3, PAL.headsetCyan);
  }
}

function face(f, p) {
  for (var side = -1; side <= 1; side += 2) {
    var ex = 32 + side * 6;

    if (p.eyes === 'blink') {
      H(f, ex - 3, 22, 6, PAL.lash);
      continue;
    }
    if (p.eyes === 'happy') {
      // ^ ^ eyes
      X(f, ex - 3, 23, PAL.lash);
      X(f, ex - 2, 22, PAL.lash);
      X(f, ex - 1, 21, PAL.lash);
      X(f, ex, 22, PAL.lash);
      X(f, ex + 1, 23, PAL.lash);
      continue;
    }

    // big teal anime eye
    R(f, ex - 3, 18, 6, 8, PAL.eyeWhite);
    R(f, ex - 2, 19, 4, 6, PAL.iris);
    R(f, ex - 1, 20, 2, 4, PAL.pupil);
    R(f, ex - 2, 19, 1, 1, PAL.eyeWhite);
    H(f, ex - 3, 17, 6, PAL.lash);
    X(f, ex - 4, 18, PAL.lash);
    X(f, ex + 3, 18, PAL.lash);
    H(f, ex - 3, 25, 6, PAL.irisDeep);
  }

  X(f, 32, 25, PAL.skinShade);

  // blush, heavier on the big beats
  H(f, 23, 26, 3, PAL.blush);
  H(f, 38, 26, 3, PAL.blush);
  if (p.blush) {
    X(f, 24, 27, PAL.blush);
    X(f, 39, 27, PAL.blush);
  }

  // mouth
  if (p.mouth === 'open') {
    R(f, 30, 27, 4, 3, PAL.lash);
    X(f, 31, 29, PAL.blush);
  } else if (p.mouth === 'sing') {
    R(f, 30, 27, 4, 2, PAL.lash);
  } else {
    H(f, 30, 28, 4, PAL.lash);
  }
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

  // hips and skirt follow the sway
  OX = p.hip;
  OY = drop;
  skirt(f, p);

  // chest shears toward the head, which leads the sway
  OX = Math.round(p.hip * 0.85);
  OY = drop;
  torso(f, p);
  neck(f, p);

  arm(f, -1, p);
  var rightHand = arm(f, 1, p);

  OX = p.hip + p.headDx;
  OY = drop + p.headDy;
  necktie(f, p);
  head(f, p);
  band(f, p);
  bangs(f, p);
  cups(f, p);
  face(f, p);

  // drawn last, from absolute coordinates, so it reads in front of the hair
  OX = 0;
  OY = 0;
  leek(f, rightHand, p);

  OX = p.hip + p.headDx;
  OY = drop + p.headDy;
  hairTie(f, -1, p);
  hairTie(f, 1, p);

  outline(f, PAL.outline);
}
