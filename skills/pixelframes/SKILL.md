---
name: pixelframes
description: Generate deterministic pixel-art MP4 videos by drawing sprite sheets and backdrops with headless LibreSprite, synthesizing 8-bit audio from pure math, and composing them in HyperFrames (HTML/CSS + a seekable timeline). Use when asked to make pixel-art animation, sprite sheets, chiptune sound effects, retro 8-bit scenes, RPG dialogue scenes, or any video that must be cheap, reproducible, and rendered without a diffusion model.
---

# PixelFrames

Pixel-art video in three deterministic stages:

1. **LibreSprite draws the pixels** → PNG sprite sheets and backdrops.
2. **`sfx_8bit.js` synthesizes the sound** → WAV stems from pure math.
3. **HyperFrames renders the film** → HTML/CSS composition → MP4 with AAC audio.

No diffusion model, no sampling, no token cost per frame. Same input, same
bytes out. The whole stack is GPL-3.0 with no proprietary dependencies: the
animation driver is `engine/timeline.js`, shipped with the project.

## When to use this skill

- "Make me a pixel-art video / sprite animation / 8-bit intro"
- "Animate this sprite sheet into a video"
- "Generate retro game assets and compose a scene"
- Any request where determinism or cost matters more than photorealism

Do **not** use it for photoreal footage, 3D, or anything needing camera motion
through a real scene — that is what HyperFrames alone (with other assets) is for.

## Prerequisites

```bash
npm install                        # HyperFrames 0.10.x + Playwright Chromium
./bridges/install-libresprite.sh   # extracts LibreSprite AppImage into tools/
sudo apt-get install -y ffmpeg xvfb
```

`LIBRESPRITE_BIN` overrides the LibreSprite binary if it lives elsewhere.
Without `DISPLAY`, the bridge automatically wraps LibreSprite in `xvfb-run -a`.

Nothing else is needed: `sfx_8bit.js` and `engine/timeline.js` are dependency-free
files in this repository, and the audio path never touches the network.

## Workflow

### 1. Decide the grid before drawing

Pixel art is only crisp if every asset has an integer scale factor into the
target canvas. For 1920×1080 the good backdrop sizes are:

| Backdrop | Scale | Notes |
| --- | --- | --- |
| 320×180 | 6× | plenty of detail, 6px chunky pixels |
| 384×216 | 5× | balanced |
| 480×270 | 4× | subtler, more "16-bit" |

Sprite cells are usually 32×32 or 48×48; a 32×32 cell at 10× is 320px on
screen. Pick the scale first, then author art at the small size.

### 2. Write an art script

Art scripts run **inside LibreSprite**, not Node. Define `drawFrame(f)` and
paint into the cell of frame `f` using the injected helpers.

```js
// bridges/art/coin.js
var PAL = { rim: hex('#8a5a00'), body: hex('#ffcc33'), glint: hex('#fff3b0') };

var W = [10, 6, 2, 6];          // per-frame width: spin squash

function drawFrame(f) {
  var w = W[f % W.length];
  var cx = Math.round(FW / 2);
  var cy = Math.round(FH / 2);
  ellipse(f, cx, cy, w / 2, 9, PAL.rim);
  ellipse(f, cx, cy, Math.max(1, w / 2 - 1), 8, PAL.body);
  if (w > 4) rect(f, cx - 2, cy - 4, 2, 5, PAL.glint);
}
```

**Available inside the script**

| Kind | Names |
| --- | --- |
| Constants | `FW`, `FH`, `FRAMES`, `PAD`, `COLS`, `ROWS`, `SHEET_W`, `SHEET_H` |
| Colours | `rgba(r,g,b,a)`, `hex('#4ade80')`, `alpha(color)` |
| Pixels | `px(f,x,y,c)`, `getpx(f,x,y)`, `fill(f,c)` |
| Shapes | `rect(f,x,y,w,h,c)`, `hline(f,x,y,w,c)`, `vline(f,x,y,h,c)`, `ellipse(f,cx,cy,rx,ry,c)`, `stamp(f,ox,oy,rows,palette)` |
| Utility | `mix(c1,c2,t)`, `blend(a,b)`, `log(...)` |

`onInit()` is optional and runs once before the frames.

**Hard constraints** (these are LibreSprite batch-mode quirks, not style):

- In `-b` mode `app.activeImage` is `null` and `app.command.*` is unavailable.
  The bridge already handles this by opening a blank sheet and writing through
  `app.activeSprite.layer(0).cel(0).image`. Do not try to use `app.command`.
- The script engine is a plain JS runtime: no `require`, no `import`, no
  `fs`. Everything comes from the helpers above.
- `Math.random()` is not seeded. Use a fixed-seed LCG so renders repeat:

```js
var seed = 12345;
function rnd() { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; }
```

### 3. Declare a spec and generate the sheet

```json
{
  "name": "coin",
  "script": "../art/coin.js",
  "out": "../../templates/my-scene/assets/coin_sheet.png",
  "meta": "../../templates/my-scene/assets/coin_sheet.json",
  "frameWidth": 32,
  "frameHeight": 32,
  "frames": 4,
  "layout": "horizontal",
  "padding": 0
}
```

```bash
node bridges/libresprite_bridge.js --spec bridges/specs/coin.json
# pixelframes: drawing 4 frame(s) of 32x32 -> 128x32 sheet
# pixelframes: wrote templates/my-scene/assets/coin_sheet.png (128x32, 4 frames)
```

Inline equivalent, no spec file:

```bash
node bridges/libresprite_bridge.js --script bridges/art/coin.js \
  --frames 4 --frame-size 32x32 --layout horizontal --out out/coin_sheet.png
```

Add `--json` for machine-readable output, `--keep` to keep the generated
LibreSprite script for debugging.

### 4. Look at the sheet before composing

Never trust a sheet you have not seen. Two ways to look at it.

**Character grid** — no image viewer needed, works in a terminal, and it reads
back the PNG that LibreSprite actually wrote (not a replay of your draw calls):

```bash
node bridges/libresprite_bridge.js --spec bridges/specs/coin.json --preview 0,1
```

```
frame 0  (32x32)
    01234567890123456789012345678901
 17          ##############
 18       ###gggggggggggggg###
 19     ##gggggWWWgggggggggggg##
...
  #  outline / near-black      c  cyan-teal (hair, tie)
  g  green (leek, stage)       s  skin
```

`--preview all` prints every frame. Each cell is one character, coloured by
luminance and hue, so you can check silhouette, symmetry and which cells are
empty at a glance.

**Real pixels** — for colour and shading, upscale 8× nearest-neighbour and open
the image:

```bash
ffmpeg -v error -i out/coin_sheet.png -vf "scale=iw*8:ih*8:flags=neighbor" -y /tmp/preview.png
```

Check for: alpha intact (transparent background), no clipped silhouettes, every
cell a complete pose, no stray pixels from a bad mask, and props that are still
inside the cell (a raised arm or weapon is the usual casualty).

### 4b. Make a prop survive a busy background

A prop drawn in the same palette as the character will disappear into it — a
white bulb against cyan hair, a green stalk against a green tail. Lay the prop
down twice: a silhouette in `PAL.outline`, 1px larger on every axis, then the
real shape on top.

```js
E(f, bx, by, 6.8, 7.4, PAL.outline);          // under-shape
limb(f, bx, by, tipX, tipY, 3.0, PAL.outline);
E(f, bx, by, 5.6, 6.2, PAL.leekWhite);        // the prop
limb(f, bx, by, tipX, tipY, 2.2, PAL.leekGreen);
```

Do the same for arms and hands: they cross the twin-tails, and without the
under-stroke a raised hand reads as a detached blob floating over the hair.
Draw the prop **after** the head so it sits in front of the fringe, and give it
absolute coordinates (`OX = OY = 0`) so it is not shifted twice.

### 4c. Chibi proportions carry the "cute" read

Cuteness at sprite scale is mostly a proportion decision, not a detail one.
Measure a reference before drawing: the chibi Miku that `bridges/art/miku.js`
is modelled on (`bridges/art/reference/chibi-miku.jpeg`) is
about **two heads tall**, with the head half the total height and the body a
stub. Authoring a 64px character:

| Part | Range | Size |
| --- | --- | --- |
| head (hair) | y 2–33 | 31px, 52% of height |
| torso | y 33–45 | 13px |
| skirt | y 44–52 | 9px |
| legs + boots | y 52–63 | 11px |
| head width | x 17–47 | 31px |

A single rounded rectangle with **different top and bottom corner radii** gives
both the domed crown and the soft jaw. One uniform radius makes the head read
as a box; too large a top radius pinches it and detaches the twin-tails.

```js
function roundedBox(f, x0, y0, x1, y1, rt, rb, c) {
  for (var y = y0; y <= y1; y++) {
    var d = 0, r = 0;
    if (y < y0 + rt) { d = y0 + rt - y; r = rt; }
    else if (y > y1 - rb) { d = y - (y1 - rb); r = rb; }
    var inset = d > 0 ? Math.round(r - Math.sqrt(Math.max(0, r * r - d * d))) : 0;
    H(f, x0 + inset, y, x1 - x0 + 1 - 2 * inset, c);
  }
}

roundedBox(f, 17, 2, 47, 33, 10, 9, PAL.hair);   // head: dome on top, round jaw
roundedBox(f, 23, 15, 41, 33, 8, 4, PAL.skin);   // face: a smaller window
```

Three rules that do most of the work:

- **The face is a window, not the whole head.** Inset the face box ~6px inside
  the head box. The hair then frames the cheeks on its own, and you get the
  chibi look without drawing side locks.
- **Eyes are solid blocks with one square highlight.** Not an iris, not a pupil
  ring — a 5×7 `PAL.eye` rectangle with a 2×2 white square near the top edge.
  Same highlight corner on both eyes (one light source), never mirrored.
- **Anchor tails inside the crown.** Start the tail chain a few pixels *below*
  the top edge and a few pixels inboard, so the first segment is hidden behind
  the head. Started at the outer corner they read as cat ears.

Expression comes from a 2–3px mouth (`open` / `sing` / `smile`) plus blush, and
from head offset — a `headDx` of ±1px and a `headDy` bob is enough to read as a
tilt at 10× without rotating anything off the pixel grid.

### 4d. Check that a black outfit survives your backdrop

Reference art is usually shot on a light background; your scene may not be. A
`#14141f` outfit over a `#0b1026` stage floor is invisible, and the 1px outline
does not help because it is just as dark. Lift the cloth two steps
(`#232338`) and keep the outline black — it still reads as black clothing, but
the silhouette separates from the floor. Verify on a rendered frame, not on the
sheet over a checkered canvas.

### 5. Compose the scene

A composition is a single HTML file. The contract:

```html
<div id="root"
     data-composition-id="main"
     data-start="0" data-duration="10"
     data-width="1920" data-height="1080">
  <!-- each timed layer: data-start + data-duration (+ data-track-index for z-order) -->
</div>
<script src="assets/vendor/timeline.js"></script>
<script>
  const tl = PixelFrames.timeline({ duration: 10 });
  tl.fromTo('#title', { y: 40, opacity: 0 }, { y: 0, opacity: 1 }, 0.4,
            { duration: 0.6, ease: 'steps(8)' });
  window.__timelines = window.__timelines || {};
  window.__timelines['main'] = tl;
  tl.seek(0);
</script>
```

`assets/vendor/timeline.js` is a copy of `engine/timeline.js`; `engine/render.js`
refreshes it before every render, so edit the `engine/` file, never the copy.

Rules that matter:

- **The renderer seeks, it never plays.** HyperFrames calls
  `timeline.seek(seconds)` once per captured frame. Every property must be a
  pure function of `t` — no clocks, no `requestAnimationFrame`, no state carried
  between seeks.
- **Timeline id must match `data-composition-id`** (`'main'` here).
- Every animated layer needs `data-start` and `data-duration`. Clips outside
  their window are hidden by the runtime.
- `data-track-index` sets stacking order; higher wins.
- Seekable properties only: `x`, `y`, `scale`, `scaleX`, `scaleY`, `rotate`,
  `opacity`, `width`, `height`, `visibility`. A property that only exists during
  playback (text mutation, canvas redraws, CSS keyframes) will not be reproduced
  when the renderer seeks.
- Eases: `none`, `inOutCubic`, `outCubic`, and `steps(n)` — the last one is what
  gives pixel art its hop. Unknown names throw at build time, which is better
  than silently animating linearly.
- Items never reach backwards: before an item's `at`, the element keeps its
  authored CSS. That is how you set initial state — `#dialogue { opacity: 0 }`
  plus a `fromTo` at 1.0, not a stack of overlapping tweens.

`engine/timeline.js` also exposes GSAP-shaped `getChildren()` records and
`globalTime()`. HyperFrames' lint uses those to inspect motion; without them the
Motion and Layout gates cannot see what your timeline does.

**Sprite playback — hard cuts, never tweens**

```js
const SPRITE_FPS = 8, CELL = 320, FRAMES = 4;
for (let i = 0; i < Math.ceil(DURATION * SPRITE_FPS); i++) {
  tl.set('#sprite-sheet', { x: -(i % FRAMES) * CELL }, i / SPRITE_FPS);
}
```

`tl.set` at absolute times produces a frame-exact cut. A `to()`/`fromTo()`
between cells would interpolate across the strip and show two half-poses.

The sheet strip lives inside a clipping window of exactly one cell:

```html
<div id="sprite" class="clip" data-start="0" data-duration="10" data-track-index="1">
  <img id="sprite-sheet" src="assets/coin_sheet.png" data-layout-allow-overflow />
</div>
```

```css
#sprite       { position: absolute; top: 540px; width: 320px; height: 320px; overflow: hidden; }
#sprite-sheet { position: absolute; top: 0; left: 0; width: 1280px; height: 320px; }
```

### 6. Pixel-art CSS rules

```css
.pixelated {
  image-rendering: pixelated;
  image-rendering: crisp-edges;   /* fallback */
}

/* CRT pass: 2px hard scanlines + vignette, multiplied over the frame */
#crt {
  pointer-events: none;
  background:
    repeating-linear-gradient(to bottom,
      rgba(0,0,0,.32) 0 2px, rgba(0,0,0,0) 2px 4px),
    radial-gradient(ellipse at center, rgba(0,0,0,0) 42%, rgba(0,0,0,.62) 100%);
  box-shadow: inset 0 0 180px 40px rgba(20,8,40,.55);
  mix-blend-mode: multiply;
}
```

- Integer scales only. A 32px sprite at 8.5× is permanently soft.
- `image-rendering: pixelated` on **every** upscaled pixel asset.
- Scanline period must be even in device pixels (2px or 4px at 1080p).
- Bitmap fonts only; bundle the `.woff2` locally and set
  `-webkit-font-smoothing: none`.
- Text below ~28px at 1080p fails HyperFrames' legibility gate — use it for
  texture only and mark it `data-layout-ignore`.
- Keep all colours in a small palette (16–24 entries) declared once.

### 7. Add sound

Picture and sound share one source of truth: a `<script type="application/json"
id="pixelframes-score">` block inside the composition. The page reads it to build
the timeline; `bridges/sfx_8bit.js --from-html` reads the same block to place the
audio events. Change a timing number once and both follow.

```html
<script type="application/json" id="pixelframes-score">
{
  "duration": 10,
  "spriteFps": 8,
  "walk": { "from": 120, "to": 1240, "start": 0.5, "end": 8.7, "hops": 40 },
  "dialogue": {
    "slideAt": 1.0,
    "lines": [
      { "at": 1.6, "step": 0.052, "text": "A WILD SLIME APPEARS!" },
      { "at": 3.4, "step": 0.042, "text": "IT LOOKS 100% DETERMINISTIC." }
    ]
  },
  "audio": {
    "music": { "preset": "chiptune", "gain": 0.75, "bpm": 96, "start": 0 },
    "sfx": { "gain": 0.55 }
  }
}
</script>
```

Then generate two stems and mount them as timed media:

```bash
node bridges/sfx_8bit.js --from-html templates/my-scene/index.html \
  --out templates/my-scene/assets --prefix scene
```

```html
<audio id="music" src="assets/scene_music.wav"
       data-start="0" data-duration="10" data-track-index="6" preload="auto"></audio>
<audio id="sfx" src="assets/scene_sfx.wav"
       data-start="0" data-duration="10" data-track-index="7" preload="auto"></audio>
```

HyperFrames reads each `<audio>`, trims it to `data-duration`, delays it by
`data-start`, sums every track with ffmpeg `amix` and encodes AAC into the MP4.
Two stems rather than one file keeps the mix inspectable and guarantees `amix`
always has at least two inputs.

**The sync rule.** A `steps(n)` ease moves the element when progress crosses
`k/n`, i.e. at `start + k * (end - start) / n`. Put the hop sound at exactly
those instants and the sound lands on the frame where the character moves:

```js
// composition
tl.fromTo('#slime', { x: walk.from }, { x: walk.to }, walk.start,
           { duration: walk.end - walk.start, ease: 'steps(' + walk.hops + ')' });
// sfx_8bit.js does the same arithmetic for the boings
for (let k = 1; k <= hops; k++) addVoice(sfx, boing, start + k * (end - start) / hops);
```

Same for text: glyph `i` of a line appears at `line.at + i * line.step`, so the
blip goes there. Never hardcode a blip time by hand — derive it, or the two drift
the moment someone edits a string.

**Presets** (`node bridges/sfx_8bit.js --list`):

| Preset | Voice | Use |
| --- | --- | --- |
| `blip` | square 1180→1620 Hz, 38 ms | one per revealed glyph |
| `boing` | triangle 430→128 Hz + vibrato | hop / jump |
| `squish` | seeded noise + low sweep | landing, impact |
| `confirm` | square 660→1320 Hz, 110 ms | menu select |

Any preset can be overridden field by field, or defined from scratch in JSON:

```json
{ "wave": "square", "freq": 880, "freqEnd": 440, "duty": 0.25,
  "duration": 0.08, "attack": 0.002, "decay": 0.03, "gain": 0.5 }
```

`wave` is `square`, `triangle`, `sawtooth`, `sine` or `noise`; `vibrato` takes
`{rate, depth}`; `seed` makes noise repeatable. A single voice renders with
`--preset`/`--spec --out file.wav`.

**Chiptune bed.** `"preset": "chiptune"` ignores the voice fields and renders a
backing track: square bass on every beat, triangle arpeggio in eighths, noise hat
on the off-beats, over an Am–F–C–G progression at `bpm`. Keep it under about
0.3 peak so it sits behind the effects.

**Levels.** The mixer scales both stems by one shared factor so the summed mix
peaks at 0.89. Do not normalise stems separately — that destroys the balance
between music and effects.

### 7b. Cut to music instead of a stopwatch

When the scene has a real track, never hand-write beat times. Derive them:

```bash
node bridges/audio_sync.js --audio "<url-or-path>" \
  --out templates/my-scene/assets --name track --duration 14
```

It downloads with `yt-dlp`, trims with a stream copy, runs a comb-filter tempo
detector and writes `beats.json` + `beats.js` (`window.PIXELFRAMES_BEATS`).

Read the reported `bpm` and `contrast` before trusting the grid:

| Signal | Meaning |
| --- | --- |
| `contrast` ≥ 3 | beats land on real transients, not noise |
| `contrast` < 2 | weak grid — try `--start` on a denser section |
| `beatTimes[0]` | first onset; everything is relative to the segment start |

Then drive every cut from the array, so re-running the bridge re-times the whole
scene:

```js
var beats = window.PIXELFRAMES_BEATS.beatTimes;

for (var i = 0; i < beats.length; i++) {
  var t = beats[i];
  tl.set('#sprite-sheet', { x: -(i % FRAMES) * CELL }, t);  // pose cut
  tl.set('#sprite', { y: -BOUNCE }, t);                     // hop on the beat
  tl.set('#sprite', { y: 0 }, t + 0.12);                    // land
  tl.fromTo('#flash', { opacity: 0.8 }, { opacity: 0 }, t, { duration: 0.34 });
}
```

Rules that keep it looking hand-animated:

- **Pose changes are `set`, never a tween.** A tween shows two cells blended
  together and the pixel art turns to mush.
- **Land before the next beat.** At 119 BPM a beat is 504 ms; keep the hop under
  150 ms or it reads as a float.
- **Sub-beat motion is fine.** Polka drives eighth notes: use `beat + period/2`
  for secondary motion (tail sway, note spawns) and the grid stays on transients.
- **Alternate the accents.** Left/right spotlight, cyan/pink notes — a single
  repeated flash reads as a strobe, not a beat.
- **Integer pixels only.** Bounce by whole pixels; fractional offsets blur the
  sprite even with `image-rendering: pixelated`.
- **Plant the feet.** Give the pose a `drop` value and let the legs stretch or
  squash to absorb it, instead of translating the whole character. A character
  that slides vertically reads as floating; one whose knees bend reads as
  dancing.
- **Move the parts independently.** Separate `tailL`/`tailR` and `flareL`/`flareR`
  make a dance look alive; one shared `tail` value makes both tails move as a
  single rigid shape.
- **Give the sprite cell padding.** A 72x72 cell holding 64px of character buys
  the headroom a raised prop needs. Keep the art on its original 64-grid and add
  a `BASE_X`/`BASE_Y` offset in the draw helpers, so every coordinate stays as
  authored.

### 7c. Turn the beat data into a live equalizer

`audio_sync.js` also emits `bands`: one row of 16 spectrum values per beat,
each already stretched across its own min..max. Building the meter is then
mechanical — one bar per band, one `set` per beat:

```js
var bands = BEATS.bands;
var bars = [];
for (var e = 0; e < 16; e++) {
  var bar = document.createElement('div');
  bar.className = 'eqbar';
  bars.push(bar);
  eqHost.appendChild(bar);
}

for (var b = 0; b < beatTimes.length; b++) {
  if (!bands[b]) continue;
  for (var k = 0; k < bars.length; k++) tl.set(bars[k], { scaleY: bands[b][k] }, beatTimes[b]);
}
```

```css
.eqbar {
  height: 100%;
  transform-origin: bottom;          /* grows up from the horizon */
  transform: scaleY(0.2);
  /* dark gaps slice each bar into LED segments */
  background-image: repeating-linear-gradient(
    to bottom, rgba(6, 8, 20, 0.82) 0 3px, rgba(6, 8, 20, 0) 3px 11px
  );
}
```

Notes that matter:

- **Do not normalise against the peak.** A loud, compressed track sits near its
  maximum almost everywhere; the bars then never move. Min..max per band is what
  makes the meter read.
- **Snap, do not tween.** `set` on each beat gives the stepped, 8-bit feel; a
  tween turns it into a smooth blob.
- **One element per bar, not per frame.** 16 bars x 28 beats is ~450 timeline
  items, which the seek loop handles without a measurable cost.
- Keep the bars *behind* the subject on a lower `data-track-index`; they should
  sit on the horizon line, not float above it.

### 8. Lint, then render

```bash
node engine/render.js templates/my-scene --check          # lint + runtime + layout
node engine/render.js templates/my-scene                  # → output.mp4
node engine/render.js templates/my-scene -o cut.mp4 --fps 30 --quality delivery
node engine/render.js templates/my-scene --snapshot --at 1,4,7   # review stills
```

`--check` must report **0 errors** before rendering. Warnings about
`nested_structure_needs_subcomposition` or `timeline_track_too_dense` are
Studio-ergonomics hints and are safe to ignore for a single-file scene.

The wrapper runs `ffprobe` on the output and fails if the file is missing or
unreadable, printing resolution, codec, frame count and duration.

### 9. Verify the pixels and the waveform, not just the file

A valid MP4 can still be a black rectangle with a silent track. `engine/render.js`
runs `ffprobe` and prints both streams:

```
pixelframes: verified templates/demo-scene/output.mp4 — 1920x1080 h264 300 frames @ 30/1 | audio aac 48000Hz 2ch (10.00s, 4.57 MB)
```

Then look at the picture and listen to the sound:

```bash
ffmpeg -v error -ss 4 -i templates/my-scene/output.mp4 -frames:v 1 -y /tmp/check.png
ffmpeg -v error -i templates/my-scene/output.mp4 -map 0:a -ac 1 -f wav -y /tmp/check.wav
```

To prove the audio actually lines up with the picture, cross-correlate the
decoded track against the expected mix. The peak must sit at lag 0:

```bash
ffmpeg -v error -i templates/my-scene/output.mp4 -map 0:a -ac 1 -ar 44100 -f wav -y /tmp/a.wav
# then compare /tmp/a.wav with scene_music.wav + scene_sfx.wav in Node
```

An onset detector that ignores the music bed works too: high-pass both the stem
and the decoded track at ~1.4 kHz and compare the first transient times.

## Determinism checklist

Before declaring a scene done:

- [ ] No `Math.random()` — seeded LCG only, in art scripts and in audio
- [ ] No `Date.now()`, `performance.now()`, timers, or `requestAnimationFrame`
- [ ] No network requests (fonts, timeline.js, images, audio all local)
- [ ] Timeline registered as `window.__timelines['<id>']`, every property a pure
      function of `t`
- [ ] Sprite frames advance with `tl.set`, not tweens
- [ ] Every timed layer has `data-start` + `data-duration`
- [ ] Every `<audio>` has `data-start` + `data-duration` matching its WAV length
- [ ] All pixel assets use integer scale + `image-rendering: pixelated`
- [ ] Beat-driven scenes read `beatTimes` from `beats.js`, not literals
- [ ] Downloaded audio is committed (or fetched by `npm run <scene>`), so the
      render itself never touches the network
- [ ] `--check` reports 0 errors
- [ ] Rendered frame inspected at 2–3 timestamps
- [ ] `ffprobe` shows **both** a video stream and an audio stream

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `LibreSprite did not export the sheet` | Script threw, or `drawFrame` missing | Re-run with `--keep`, inspect the generated script in the printed temp dir |
| Sheet is fully transparent | Painted outside the cell, or `px` given frame index `f` out of range | Check `x < FW`, `y < FH`; pass `f`, not `0` |
| `app.activeImage is null` | Using `app.command.*` in batch mode | Write through `app.activeSprite.layer(0).cel(0).image` via the helpers |
| `Cannot open display` | No X server | `xvfb-run -a` (the bridge adds it automatically when `DISPLAY` is unset) |
| Render is a black frame | Timeline not paused, or seek not wired | Ensure `paused: true` and `window.__timelines[id] = tl` |
| Sprite shows two half-poses | Tweened `x` across the strip | Use `tl.set` per frame |
| Everything looks soft | Non-integer scale or missing `image-rendering` | Scale by whole numbers, add `pixelated` |
| `check` fails on `text_below_floor` | Text under 28px at 1080p | Enlarge it, or mark decorative text `data-layout-ignore` |
| Render takes minutes | Software GL + heavy composition | Lower `--quality`, reduce layers, keep assets small |
| `PixelFrames.timeline is not a function` | `assets/vendor/timeline.js` missing or stale | Copy `engine/timeline.js` over it, or re-run `engine/render.js` (it syncs automatically) |
| `timeline.globalTime is not a function` | A `getChildren()` that returns plain objects | Child records need `globalTime`, `totalDuration`, `targets` and `vars` |
| Render has no audio stream | No `<audio data-start data-duration>` inside the composition root | Move the element inside `[data-composition-id]`; elements in `<body>` are ignored |
| Audio drifts from the picture | Blip/boing times hardcoded instead of derived from the score | Derive both from the same JSON block |
| Audio is silent in the MP4 | WAV shorter than `data-duration`, or `src` unresolved | `ffprobe` the WAV, keep it exactly `duration` long, check the path |
| Mix clips or one stem vanishes | Stems normalised separately | Scale both by one shared factor (the mixer already does this) |

## Reference implementation

`templates/demo-scene/` is the canonical example: a 320×180 LibreSprite
backdrop scaled 6×, a 32×32 4-frame slime sheet scaled 10×, an RPG dialogue box
with a per-character typewriter, a single CRT overlay, and two synthesized audio
stems locked to the same score. Copy it as the starting point for a new scene.

```bash
node bridges/libresprite_bridge.js --spec bridges/specs/slime.json
node bridges/libresprite_bridge.js --spec bridges/specs/forest_bg.json
node bridges/sfx_8bit.js --from-html templates/demo-scene/index.html \
  --out templates/demo-scene/assets --prefix scene
node engine/render.js templates/demo-scene
```

Or all of it in one go: `npm run demo`.
