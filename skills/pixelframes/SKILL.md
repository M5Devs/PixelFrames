---
name: pixelframes
description: Generate deterministic pixel-art MP4 videos by drawing sprite sheets and backdrops with headless LibreSprite, then composing them in HyperFrames (HTML/CSS/GSAP). Use when asked to make pixel-art animation, sprite sheets, retro 8-bit scenes, RPG dialogue scenes, or any video that must be cheap, reproducible, and rendered without a diffusion model.
---

# PixelFrames

Pixel-art video in two deterministic stages:

1. **LibreSprite draws the pixels** → PNG sprite sheets and backdrops.
2. **HyperFrames renders the film** → HTML/CSS/GSAP composition → MP4.

No diffusion model, no sampling, no token cost per frame. Same input, same
bytes out.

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

Never trust a sheet you have not seen. Upscale it 8× with nearest-neighbour and
open the image:

```bash
ffmpeg -v error -i out/coin_sheet.png -vf "scale=iw*8:ih*8:flags=neighbor" -y /tmp/preview.png
```

Check for: alpha intact (transparent background), no clipped silhouettes, every
cell a complete pose, no stray pixels from a bad mask.

### 5. Compose the scene

A composition is a single HTML file. The contract:

```html
<div id="root"
     data-composition-id="main"
     data-start="0" data-duration="10"
     data-width="1920" data-height="1080">
  <!-- each timed layer: data-start + data-duration (+ data-track-index for z-order) -->
</div>
<script>
  window.__timelines = window.__timelines || {};
  const tl = gsap.timeline({ paused: true });   // paused: the renderer seeks it
  /* ...build the timeline... */
  window.__timelines['main'] = tl;
  tl.seek(0);
</script>
```

Rules that matter:

- **`paused: true`** — the renderer drives time by seeking, never by playing.
  An auto-playing timeline desynchronises from the capture loop.
- **Timeline id must match `data-composition-id`** (`'main'` here).
- Every animated layer needs `data-start` and `data-duration`. Clips outside
  their window are hidden by the runtime.
- `data-track-index` sets stacking order; higher wins.
- GSAP is loaded from `assets/vendor/gsap.min.js` (bundled). Do not use a CDN:
  renders must not touch the network.
- Seekable properties only: `opacity`, `x`, `y`, `scale`, `scaleX`, `scaleY`,
  `rotation`, `width`, `height`, `visibility`. A property that only exists
  during playback (text mutation, canvas redraws, CSS animations) will not be
  reproduced when the renderer seeks.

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

### 7. Lint, then render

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

### 8. Verify the pixels, not just the file

A valid MP4 can still be a black rectangle. Pull a frame and look at it:

```bash
ffmpeg -v error -ss 4 -i templates/my-scene/output.mp4 -frames:v 1 -y /tmp/check.png
```

## Determinism checklist

Before declaring a scene done:

- [ ] No `Math.random()` — seeded LCG only
- [ ] No `Date.now()`, `performance.now()`, timers, or `requestAnimationFrame`
- [ ] No network requests (fonts, GSAP, images all local)
- [ ] Timeline is `paused: true` and registered as `window.__timelines['<id>']`
- [ ] Sprite frames advance with `tl.set`, not tweens
- [ ] Every timed layer has `data-start` + `data-duration`
- [ ] All pixel assets use integer scale + `image-rendering: pixelated`
- [ ] `--check` reports 0 errors
- [ ] Rendered frame inspected at 2–3 timestamps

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

## Reference implementation

`templates/demo-scene/` is the canonical example: a 320×180 LibreSprite
backdrop scaled 6×, a 32×32 4-frame slime sheet scaled 10×, an RPG dialogue box
with a per-character typewriter, and a single CRT overlay. Copy it as the
starting point for a new scene.

```bash
node bridges/libresprite_bridge.js --spec bridges/specs/slime.json
node bridges/libresprite_bridge.js --spec bridges/specs/forest_bg.json
node engine/render.js templates/demo-scene
```
