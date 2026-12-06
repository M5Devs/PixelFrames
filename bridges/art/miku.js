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

var OX = 0;
var OY = 0;

function X(f, x, y, c) { px(f, x + OX, y + OY, c); }
function R(f, x, y, w, h, c) { rect(f, x + OX, y + OY, w, h, c); }
function H(f, x, y, w, c) { hline(f, x + OX, y + OY, w, c); }
function V(f, x, y, h, c) { vline(f, x + OX, y + OY, h, c); }
function E(f, cx, cy, rx, ry, c) { ellipse(f, cx + OX, cy + OY, rx, ry, c); }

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
 * Pose per frame. `tail` swings the twin-tails (-1 left, +1 right), `flare`
 * opens them sideways, `dy` is the vertical bounce, `lean` shifts the body.
 */
var POSES = [
  { dy: 0, lean: 0, tail: 0.0, flare: 0.10, armLift: 0.15, leekTilt: 0.0, mouth: 'sing', eyes: 'open', spin: 0 },
  { dy: -1, lean: -2, tail: -0.75, flare: 0.25, armLift: 0.55, leekTilt: -0.25, mouth: 'open', eyes: 'open', spin: 0 },
  { dy: -3, lean: 0, tail: -0.15, flare: 0.85, armLift: 0.95, leekTilt: 0.15, mouth: 'open', eyes: 'happy', spin: 0 },
  { dy: -1, lean: 2, tail: 0.75, flare: 0.25, armLift: 0.55, leekTilt: 0.3, mouth: 'sing', eyes: 'open', spin: 0 },
  { dy: 1, lean: 0, tail: 0.2, flare: -0.15, armLift: -0.2, leekTilt: 0.05, mouth: 'smile', eyes: 'blink', spin: 0 },
  { dy: -2, lean: 0, tail: 0.0, flare: 1.15, armLift: 0.7, leekTilt: -0.1, mouth: 'open', eyes: 'happy', spin: 1 },
];

// ------------------------------------------------------------------ the parts

/** Twin-tail: a tapering chain along a curved path, shade on the outer edge. */
function tail(f, side, pose) {
  var baseX = side < 0 ? 16 : 48;
  var baseY = 12;
  var len = 44;
  var swing = pose.tail * 6;
  var flare = 3 + pose.flare * 5;

  for (var i = 0; i <= 48; i++) {
    var t = i / 48;
    var x = baseX + side * (2.0 * t + flare * t * t) + swing * Math.sin(Math.PI * t * 0.8);
    var y = baseY + len * t;
    var r = 3.7 - 2.5 * t;

    disc(f, x, y, r, t > 0.55 ? PAL.hairMid : PAL.hair);

    // inner highlight keeps the tail from reading as a flat noodle
    if (t > 0.08 && t < 0.7) {
      disc(f, x - side * r * 0.5, y, Math.max(0.7, r * 0.32), PAL.hairLite);
    }
    if (t > 0.82) disc(f, x, y, Math.max(0.55, r * 0.6), PAL.hairDeep);
  }
}

/** Black/red square hair tie at the base of a tail. */
function hairTie(f, side, pose) {
  var x = side < 0 ? 13 : 46;
  var y = 11;
  R(f, x, y, 5, 4, PAL.tie);
  H(f, x, y + 1, 5, PAL.tieRed);
  X(f, x + 2, y + 3, PAL.tieRed);
}

function legs(f, pose) {
  // thigh-highs: black from the hip down, cyan band at the top
  R(f, 23, 49, 6, 13, PAL.sleeve);
  R(f, 35, 49, 6, 13, PAL.sleeve);
  H(f, 23, 49, 6, PAL.headsetCyan);
  H(f, 35, 49, 6, PAL.headsetCyan);
  V(f, 25, 51, 9, PAL.sleeveLite);
  V(f, 37, 51, 9, PAL.sleeveLite);
  // boots flare at the ankle
  R(f, 22, 58, 8, 5, PAL.sleeve);
  R(f, 34, 58, 8, 5, PAL.sleeve);
  H(f, 22, 58, 8, PAL.sleeveLite);
  H(f, 34, 58, 8, PAL.sleeveLite);
  H(f, 22, 62, 8, PAL.outline);
  H(f, 34, 62, 8, PAL.outline);
}

function skirt(f, pose) {
  var sway = pose.lean;
  for (var y = 42; y <= 50; y++) {
    var t = (y - 42) / 8;
    var half = 8 + t * 4;
    var cx = 32 + sway * t;
    H(f, Math.round(cx - half), y, Math.round(half * 2), PAL.skirt);
  }
  // pleats
  for (var p = 0; p < 6; p++) {
    var px0 = 21 + p * 4;
    V(f, px0, 43, 7, PAL.skirtShade);
  }
  // cyan hem
  H(f, 20, 50, 25, PAL.skirtTrim);
}

function torso(f, pose) {
  // sleeveless top
  for (var y = 33; y <= 42; y++) {
    var t = (y - 33) / 9;
    var half = 6 + t * 2;
    H(f, Math.round(32 - half), y, Math.round(half * 2), PAL.top);
  }
  V(f, 26, 35, 7, PAL.topShade);
  H(f, 29, 34, 7, PAL.topLite);
  // bare shoulders (sleeveless top)
  R(f, 23, 33, 4, 4, PAL.skin);
  R(f, 38, 33, 4, 4, PAL.skin);
}

/** Cyan necktie, knot at the collar. */
function necktie(f, pose) {
  R(f, 30, 32, 5, 3, PAL.hairMid);
  R(f, 31, 35, 3, 7, PAL.hair);
  X(f, 32, 42, PAL.hairMid);
  X(f, 31, 36, PAL.hairLite);
}

function arm(f, side, pose) {
  // detached sleeve from elbow to wrist; skin at the shoulder
  var lift = side < 0 ? pose.armLift : 0.8 + pose.armLift * 0.3;
  var sx = 32 + side * 8;
  var sy = 35;
  var ex = 32 + side * (10 + lift * 3);
  var ey = 40 - lift * 10;

  limb(f, sx, sy, ex, ey, 1.9, PAL.sleeve);
  // cyan cuff at the elbow, hand at the wrist
  disc(f, sx + (ex - sx) * 0.5, sy + (ey - sy) * 0.5, 2.1, PAL.sleeveLite);
  disc(f, ex, ey, 1.9, PAL.skin);
  return { x: ex, y: ey };
}

/** The leek: white bulb in her hand, green stalk and leaves pointing up. */
function leek(f, hand, pose) {
  var tilt = pose.leekTilt * 5;
  var bulbX = hand.x + 1;
  var bulbY = hand.y - 3;
  var topX = bulbX + 2 + tilt;
  var topY = Math.max(6, bulbY - 22);

  // stalk, thick enough to read at 64px
  limb(f, bulbX, bulbY - 4, topX, topY, 1.5, PAL.leekGreen);
  limb(f, bulbX - 1, bulbY - 4, topX - 1, topY, 0.6, PAL.leekGreenDeep);

  // leaves fanning off the tip
  limb(f, topX, topY + 3, topX - 4 + tilt * 0.6, topY - 1, 1.0, PAL.leekGreen);
  limb(f, topX, topY + 3, topX + 3 + tilt * 0.6, topY - 2, 1.0, PAL.leekGreenDeep);
  limb(f, topX, topY + 3, topX + 1 + tilt * 0.3, topY - 4, 0.9, PAL.leekGreen);

  // white bulb, held above the fist so it stays clear of her body
  E(f, bulbX, bulbY, 3.4, 4.0, PAL.leekWhite);
  V(f, bulbX - 2, bulbY - 2, 4, PAL.leekWhiteShade);
  H(f, bulbX - 2, bulbY + 3, 5, PAL.leekWhiteShade);
  X(f, bulbX + 1, bulbY - 2, PAL.leekWhite);
}

function neck(f, pose) {
  R(f, 30, 29, 4, 4, PAL.skinShade);
}

function head(f, pose) {
  E(f, 32, 19, 12.4, 11.6, PAL.skin);
  // jaw shading
  H(f, 26, 28, 12, PAL.skinShade);
  H(f, 28, 29, 8, PAL.skinShade);
}

/** Bangs with a jagged fringe, plus the two long side locks. */
function bangs(f, pose) {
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
function band(f, pose) {
  for (var x = 21; x <= 43; x++) {
    var t = (x - 32) / 11;
    var y = 3 + Math.round(t * t * 3);
    V(f, x, y, 3, PAL.headset);
  }
}

/** Ear cups, drawn over the side locks. */
function cups(f, pose) {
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

function face(f, pose) {
  for (var side = -1; side <= 1; side += 2) {
    var ex = 32 + side * 6;

    if (pose.eyes === 'blink') {
      H(f, ex - 3, 22, 6, PAL.lash);
      continue;
    }
    if (pose.eyes === 'happy') {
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

  // blush
  H(f, 23, 26, 3, PAL.blush);
  H(f, 38, 26, 3, PAL.blush);

  // mouth
  if (pose.mouth === 'open') {
    R(f, 30, 27, 4, 3, PAL.lash);
    X(f, 31, 29, PAL.blush);
  } else if (pose.mouth === 'sing') {
    R(f, 30, 27, 4, 2, PAL.lash);
  } else {
    H(f, 30, 28, 4, PAL.lash);
  }
}

// ---------------------------------------------------------------- frame entry

function drawFrame(f) {
  var pose = POSES[f % FRAME_COUNT];

  OX = pose.lean;
  OY = pose.dy;

  tail(f, -1, pose);
  tail(f, 1, pose);

  legs(f, pose);
  skirt(f, pose);
  torso(f, pose);
  neck(f, pose);

  var leftHand = arm(f, -1, pose);
  var rightHand = arm(f, 1, pose);
  leek(f, rightHand, pose);

  necktie(f, pose);
  head(f, pose);
  band(f, pose);
  bangs(f, pose);
  cups(f, pose);
  face(f, pose);

  hairTie(f, -1, pose);
  hairTie(f, 1, pose);

  outline(f, PAL.outline);
}
