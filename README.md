# PixelFrames

**An ultra-cheap, deterministic pixel-art video engine for AI agents.**

PixelFrames turns a text prompt into a 1080p pixel-art MP4 without a video
diffusion model. Art is drawn by [LibreSprite](https://github.com/LibreSprite/LibreSprite)
in headless batch mode, then composed and rendered to video by
[HyperFrames](https://hyperframes.heygen.com) (HTML/CSS/GSAP → MP4).

Both halves are deterministic: the same spec produces the same PNG, the same
timeline produces the same frames. Nothing is sampled, nothing is billed per
token, and a 10-second 1080p scene renders in about 30 seconds on a CPU-only
container.

```
        spec.json                    index.html
            │                            │
            ▼                            ▼
   ┌─────────────────┐          ┌─────────────────┐
   │ bridges/        │          │ engine/         │
   │ LibreSprite     │  PNG     │ HyperFrames     │  MP4
   │ batch + JS      │ ───────▶ │ GSAP timeline   │ ─────▶ output.mp4
   └─────────────────┘  sheet   └─────────────────┘
        pixel art                composition
```

## Quickstart

```bash
npm install                      # HyperFrames + Playwright Chromium
./bridges/install-libresprite.sh # vendored LibreSprite AppImage in tools/
sudo apt-get install -y ffmpeg xvfb

# 1. draw the sprite sheet and the backdrop with LibreSprite
node bridges/libresprite_bridge.js --spec bridges/specs/slime.json
node bridges/libresprite_bridge.js --spec bridges/specs/forest_bg.json

# 2. render the scene to templates/demo-scene/output.mp4
node engine/render.js templates/demo-scene
```

The result is verified with `ffprobe` on the way out:

```
pixelframes: verified templates/demo-scene/output.mp4 — 1920x1080 h264 300 frames @ 30/1 (10.00s, 4.28 MB)
```

Lint a composition before rendering:

```bash
node engine/render.js templates/demo-scene --check
```

## Repository layout

| Path | Purpose |
| --- | --- |
| `bridges/libresprite_bridge.js` | Node wrapper: spec → generated LibreSprite JS → PNG sheet |
| `bridges/art/*.js` | Art scripts (`drawFrame(f)`), executed inside LibreSprite |
| `bridges/specs/*.json` | Frame size, frame count, grid layout, output paths |
| `bridges/install-libresprite.sh` | Downloads and extracts the LibreSprite AppImage |
| `engine/render.js` | HyperFrames render wrapper + ffprobe verification |
| `templates/demo-scene/` | Working 1080p scene: backdrop, slime, dialogue box, CRT pass |
| `skills/pixelframes/SKILL.md` | Operating manual for coding agents |

## How the bridge works

`libresprite_bridge.js` never asks a human to open a window. It writes a
throwaway JavaScript file, hands it to `libresprite -b --script <file>`, and
reads the PNG back:

```js
// what the bridge generates (abridged)
var _sprite = app.activeSprite;              // created from a blank RGBA PNG
var _layer  = _sprite.layer(0);
var _image  = _layer.cel(0).image;
function px(f, x, y, color) {                // f = frame index → cell offset
  _image.putPixel(cellX(f) + x, cellY(f) + y, color);
}
for (var f = 0; f < FRAMES; f++) drawFrame(f);
_sprite.saveAs(SHEET_OUT, true);
```

Two constraints discovered the hard way and encoded in the bridge:

1. In `-b` batch mode `app.activeImage` is `null` and `app.command.*` is
   unavailable. Pixels must be written through
   `app.activeSprite.layer(0).cel(0).image`.
2. The sprite must exist before the script runs, so the bridge generates a fully
   transparent PNG of the sheet size and opens it as the document.

The bridge exposes `px`, `hline`, `vline`, `rect`, `ellipse`, `hex`, `rgba`,
`alpha` and `log` inside the art script, plus `FW`, `FH`, `FRAMES`, `COLS`,
`ROWS` and `SHEET_*` constants.

## Sprite sheet contract

Sheets are horizontal strips by default (`"layout": "horizontal"`):

| Field | Meaning |
| --- | --- |
| `frameWidth` / `frameHeight` | cell size in art pixels |
| `frames` | number of cells |
| `columns` / `rows` | grid shape (auto-derived for horizontal/vertical) |
| `padding` | gutter in pixels between cells |
| `fps` | playback rate recorded in the sidecar metadata |

Each cell is a complete, self-contained pose: the bounce lives *inside* the
cell, so the composition only ever shows one cell at a time. That keeps the
HTML side dumb — no per-frame motion math, just a hard cut every `1/fps`.

## Pixel-art rules used by the demo scene

- Every art asset is scaled by a whole number (6× backdrop, 10× sprite) and
  carries `image-rendering: pixelated`.
- Sprite frames advance with discrete `gsap.set()` calls at `i * (1/fps)`, never
  with a tween — a tween would interpolate between cells and blur.
- Horizontal travel uses `ease: "steps(n)"` so the character hops instead of
  gliding.
- The CRT pass is a single overlay: 2px hard scanlines, an aperture-grille tint,
  a radial vignette and `mix-blend-mode: multiply`.
- Text is set in a bitmap font (`Press Start 2P`, bundled locally) with
  `-webkit-font-smoothing: none`.

## Requirements

- Node.js ≥ 22.19 (HyperFrames requirement)
- `ffmpeg` / `ffprobe`
- `xvfb` for headless LibreSprite (`xvfb-run -a`)
- Linux x86_64 for the vendored LibreSprite AppImage (macOS and Windows can
  point `LIBRESPRITE_BIN` at a native build)

## Licence

PixelFrames is licensed under **GPL-3.0-or-later**. See [LICENSE](LICENSE).

Bundled and linked components keep their own licences:

| Component | Licence |
| --- | --- |
| LibreSprite | GPL-2.0 |
| HyperFrames | Apache-2.0 |
| GSAP (`templates/demo-scene/assets/vendor/gsap.min.js`) | GSAP standard licence — free to use, but not GPL-compatible; replace it with an OSS tween library if you need strict GPL terms |
| Press Start 2P (`templates/demo-scene/assets/fonts/`) | SIL Open Font License 1.1 |
