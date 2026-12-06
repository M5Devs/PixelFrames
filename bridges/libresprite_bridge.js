#!/usr/bin/env node
/**
 * PixelFrames — LibreSprite bridge
 *
 * Runs LibreSprite in headless batch mode to draw pixel art from a small
 * JavaScript "draw script" and export a clean PNG sprite sheet.
 *
 *   node bridges/libresprite_bridge.js --spec bridges/specs/slime.json
 *
 * The bridge:
 *   1. generates a transparent blank canvas PNG (pure Node, no deps),
 *   2. wraps the draw script in a LibreSprite JS prelude with pixel helpers,
 *   3. runs `xvfb-run libresprite -b --script <generated>` (no display needed),
 *   4. verifies the exported sheet and writes sidecar metadata.
 *
 * LibreSprite scripting facts this relies on (v1.3, batch mode):
 *   - `app.activeImage` is null without an editor, so pixels are written
 *     through `app.activeSprite.layer(0).cel(0).image`.
 *   - Commands (`command.NewFrame`, `command.NewLayer`) are disabled headless,
 *     so frames are laid out as a grid on one canvas = the sprite sheet itself.
 *   - `sprite.saveAs(path, true)` keeps the RGBA channel.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

const BRIDGE_DIR = __dirname;
const REPO_ROOT = path.resolve(BRIDGE_DIR, '..');
const VERSION = '0.1.0';

// ---------------------------------------------------------------- CLI parsing

function parseArgs(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      opts._.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    if (eq !== -1) {
      opts[arg.slice(2, eq)] = arg.slice(eq + 1);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      opts[key] = next;
      i++;
    } else {
      opts[key] = true;
    }
  }
  return opts;
}

const USAGE = `
PixelFrames LibreSprite bridge v${VERSION}

Usage:
  node bridges/libresprite_bridge.js --spec <spec.json> [options]
  node bridges/libresprite_bridge.js --script <draw.js> --frames 4 \\
       --frame-size 32x32 --out <sheet.png> [options]

Spec fields (JSON):
  name         sheet name, used in metadata
  script       path to the draw script (defines drawFrame(f))
  out          output PNG path
  meta         optional metadata JSON path (default: <out>.json)
  frameWidth   pixels per frame, default 32
  frameHeight  pixels per frame, default 32
  frames       number of frames, default 4
  layout       horizontal | vertical | grid   (default horizontal)
  columns      grid columns, default = frames
  padding      transparent gutter between frames in px, default 0

Options:
  --spec <file>          JSON spec file (paths resolve relative to the spec)
  --script <file>        draw script (overrides spec)
  --out <file>           output sheet PNG (overrides spec)
  --meta <file>          metadata JSON output (overrides spec, "none" disables)
  --frames <n>           frame count
  --frame-size <WxH>     frame size, e.g. 32x32
  --layout <mode>        horizontal | vertical | grid
  --columns <n>          grid columns
  --padding <n>          gutter between frames
  --name <name>          sheet name
  --libresprite <path>   LibreSprite binary/AppRun (default: auto-detect)
  --keep                 keep the generated script + blank canvas
  --json                 print a machine-readable result
  --preview <frames>     print frames as a character grid (e.g. 0,1 or all)
  --quiet                only print errors
  -h, --help             this message

Draw script contract:
  Define drawFrame(f) and paint into the 32x32 cell of frame f with the
  helpers below. Optional onInit() runs before the frames are drawn.

  Constants : FW FH FRAMES PAD COLS ROWS SHEET_W SHEET_H
  Colors    : rgba(r,g,b,a) hex("#4ade80") alpha(color)
  Pixels    : px(f,x,y,c) getpx(f,x,y) fill(f,c)
  Shapes    : rect(f,x,y,w,h,c) hline(f,x,y,w,c) vline(f,x,y,h,c)
              ellipse(f,cx,cy,rx,ry,c) stamp(f,ox,oy,rows,palette)
  Utility   : mix(c1,c2,t) blend(a,b) log(...)
`;

function die(message, code = 1) {
  process.stderr.write(`pixelframes: ${message}\n`);
  process.exit(code);
}

// ------------------------------------------------------------- PNG blank canvas

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

/** Fully transparent 8-bit RGBA PNG. */
function writeBlankPng(file, width, height) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) raw[y * stride] = 0; // filter: none
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(file, png);
}

function readPngSize(file) {
  const fd = fs.openSync(file, 'r');
  const head = Buffer.alloc(33);
  try {
    fs.readSync(fd, head, 0, 33, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (head.readUInt32BE(0) !== 0x89504e47) throw new Error(`${file} is not a PNG`);
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
}

// ---------------------------------------------------------------- LibreSprite

function resolveLibresprite(explicit) {
  const candidates = [];
  if (explicit) candidates.push(explicit);
  if (process.env.LIBRESPRITE_BIN) candidates.push(process.env.LIBRESPRITE_BIN);
  candidates.push(path.join(REPO_ROOT, 'tools', 'libresprite', 'AppRun'));
  candidates.push(path.join(REPO_ROOT, 'tools', 'libresprite', 'libresprite'));
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  // Fall back to PATH lookup; the spawn below reports ENOENT if missing.
  return 'libresprite';
}

function buildRunner(binary) {
  // The AppImage build needs an X display even with --batch; xvfb-run supplies
  // a throwaway one. If a real DISPLAY exists, skip the wrapper.
  if (process.env.DISPLAY) return { cmd: binary, args: [] };
  const probe = spawnSync('sh', ['-c', 'command -v xvfb-run'], { encoding: 'utf8' });
  if (probe.status === 0) return { cmd: 'xvfb-run', args: ['-a', binary] };
  return { cmd: binary, args: [] };
}

// ------------------------------------------------------------- script prelude

function prelude(cfg) {
  return `// AUTO-GENERATED by PixelFrames libresprite_bridge.js — edits are overwritten.
var FW = ${cfg.frameWidth};
var FH = ${cfg.frameHeight};
var FRAMES = ${cfg.frames};
var PAD = ${cfg.padding};
var COLS = ${cfg.columns};
var ROWS = ${cfg.rows};
var SHEET_W = ${cfg.sheetWidth};
var SHEET_H = ${cfg.sheetHeight};
var SHEET_IN = ${JSON.stringify(cfg.blankPath)};
var SHEET_OUT = ${JSON.stringify(cfg.outPath)};

var _doc = app.open(SHEET_IN);
if (!_doc) throw new Error('PixelFrames: LibreSprite could not open ' + SHEET_IN);
var _sprite = app.activeSprite;
var _img = _sprite.layer(0).cel(0).image;
var _pc = app.pixelColor;

function rgba(r, g, b, a) {
  return _pc.rgba(r | 0, g | 0, b | 0, (a === undefined ? 255 : a) | 0);
}
function hex(str) {
  var s = String(str).replace('#', '');
  if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
  var n = parseInt(s, 16);
  return rgba((n >> 16) & 255, (n >> 8) & 255, n & 255, 255);
}
function alpha(color) { return _pc.rgbaA(color); }
function red(color) { return _pc.rgbaR(color); }
function green(color) { return _pc.rgbaG(color); }
function blue(color) { return _pc.rgbaB(color); }
function mix(c1, c2, t) {
  return rgba(
    red(c1) + (red(c2) - red(c1)) * t,
    green(c1) + (green(c2) - green(c1)) * t,
    blue(c1) + (blue(c2) - blue(c1)) * t,
    alpha(c1) + (alpha(c2) - alpha(c1)) * t
  );
}
function blend(dst, src) {
  var sa = alpha(src) / 255;
  var da = alpha(dst) / 255;
  var oa = sa + da * (1 - sa);
  if (oa <= 0) return 0;
  return rgba(
    (red(src) * sa + red(dst) * da * (1 - sa)) / oa,
    (green(src) * sa + green(dst) * da * (1 - sa)) / oa,
    (blue(src) * sa + blue(dst) * da * (1 - sa)) / oa,
    oa * 255
  );
}
function frameX(f) { return (f % COLS) * (FW + PAD); }
function frameY(f) { return Math.floor(f / COLS) * (FH + PAD); }
function px(f, x, y, color) {
  x = Math.round(x); y = Math.round(y);
  if (x < 0 || y < 0 || x >= FW || y >= FH) return;
  _img.putPixel(frameX(f) + x, frameY(f) + y, color);
}
function getpx(f, x, y) {
  if (x < 0 || y < 0 || x >= FW || y >= FH) return 0;
  return _img.getPixel(frameX(f) + x, frameY(f) + y);
}
function fill(f, color) { rect(f, 0, 0, FW, FH, color); }
function rect(f, x, y, w, h, color) {
  for (var yy = 0; yy < h; yy++)
    for (var xx = 0; xx < w; xx++) px(f, x + xx, y + yy, color);
}
function hline(f, x, y, w, color) { rect(f, x, y, w, 1, color); }
function vline(f, x, y, h, color) { rect(f, x, y, 1, h, color); }
function ellipse(f, cx, cy, rx, ry, color) {
  for (var y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++)
    for (var x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
      var dx = (x - cx) / rx, dy = (y - cy) / ry;
      if (dx * dx + dy * dy <= 1) px(f, x, y, color);
    }
}
// stamp(f, ox, oy, ["..##..", ".#oo#."], {"#": outline, "o": body})
function stamp(f, ox, oy, rows, palette) {
  for (var y = 0; y < rows.length; y++) {
    var row = rows[y];
    for (var x = 0; x < row.length; x++) {
      var color = palette[row[x]];
      if (color !== undefined) px(f, ox + x, oy + y, color);
    }
  }
}
function log() {
  var parts = [];
  for (var i = 0; i < arguments.length; i++) parts.push(String(arguments[i]));
  console.log('[draw] ' + parts.join(' '));
}

// ---------------------------------------------------------------------------
// DRAW SCRIPT
// ---------------------------------------------------------------------------
`;
}

const EPILOGUE = `
// ---------------------------------------------------------------------------
if (typeof drawFrame !== 'function')
  throw new Error('PixelFrames: draw script must define drawFrame(f)');
if (typeof onInit === 'function') onInit();
for (var _f = 0; _f < FRAMES; _f++) drawFrame(_f);
_sprite.saveAs(SHEET_OUT, true);
console.log('PIXELFRAMES_OK ' + SHEET_OUT);
`;

// -------------------------------------------------------------------- runner

function loadSpec(opts) {
  let spec = {};
  if (opts.spec) {
    const specPath = path.resolve(opts.spec);
    if (!fs.existsSync(specPath)) die(`spec not found: ${specPath}`);
    const raw = JSON.parse(fs.readFileSync(specPath, 'utf8'));
    spec = { ...raw, _dir: path.dirname(specPath) };
  }
  const base = spec._dir || process.cwd();

  const frameSize = opts['frame-size'] || opts.frameSize;
  let frameWidth = Number(spec.frameWidth || 32);
  let frameHeight = Number(spec.frameHeight || 32);
  if (frameSize) {
    const m = /^(\d+)x(\d+)$/.exec(String(frameSize));
    if (!m) die('--frame-size must look like 32x32');
    frameWidth = Number(m[1]);
    frameHeight = Number(m[2]);
  }

  const script = opts.script || spec.script;
  const out = opts.out || spec.out;
  if (!script) die('no draw script given (use --spec or --script)');
  if (!out) die('no output path given (use --spec or --out)');

  const frames = Number(opts.frames || spec.frames || 4);
  const layout = String(opts.layout || spec.layout || 'horizontal');
  const padding = Number(opts.padding !== undefined ? opts.padding : spec.padding || 0);
  let columns = Number(opts.columns || spec.columns || 0);
  if (!columns) columns = layout === 'vertical' ? 1 : frames;
  const rows = Math.ceil(frames / columns);
  if (layout === 'vertical') columns = 1;

  const metaOpt = opts.meta !== undefined ? opts.meta : spec.meta;
  const outPath = path.resolve(base, out);
  let metaPath = outPath.replace(/\.png$/i, '') + '.json';
  if (metaOpt === 'none') metaPath = null;
  else if (typeof metaOpt === 'string') metaPath = path.resolve(base, metaOpt);

  return {
    name: String(opts.name || spec.name || path.basename(outPath, '.png')),
    scriptPath: path.resolve(base, script),
    outPath,
    metaPath,
    frameWidth,
    frameHeight,
    frames,
    padding,
    columns,
    rows,
    layout,
    sheetWidth: columns * frameWidth + (columns - 1) * padding,
    sheetHeight: rows * frameHeight + (rows - 1) * padding,
  };
}

function run(opts) {
  const cfg = loadSpec(opts);
  if (!fs.existsSync(cfg.scriptPath)) die(`draw script not found: ${cfg.scriptPath}`);
  fs.mkdirSync(path.dirname(cfg.outPath), { recursive: true });

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pixelframes-'));
  const blankPath = path.join(workDir, 'canvas.png');
  const generatedPath = path.join(workDir, 'draw.generated.js');

  writeBlankPng(blankPath, cfg.sheetWidth, cfg.sheetHeight);

  const drawCode = fs.readFileSync(cfg.scriptPath, 'utf8');
  fs.writeFileSync(
    generatedPath,
    prelude({ ...cfg, blankPath }) + drawCode + '\n' + EPILOGUE,
    'utf8'
  );

  const binary = resolveLibresprite(opts.libresprite);
  if (binary !== 'libresprite' && !fs.existsSync(binary)) {
    die(
      `LibreSprite not found at ${binary}\n` +
        'Install it with: ./bridges/install-libresprite.sh\n' +
        'or point LIBRESPRITE_BIN at a libresprite binary/AppRun.'
    );
  }
  const runner = buildRunner(binary);

  if (!opts.quiet) {
    process.stdout.write(
      `pixelframes: drawing ${cfg.frames} frame(s) of ${cfg.frameWidth}x${cfg.frameHeight} ` +
        `-> ${cfg.sheetWidth}x${cfg.sheetHeight} sheet\n`
    );
  }

  if (fs.existsSync(cfg.outPath)) fs.unlinkSync(cfg.outPath);

  const result = spawnSync(
    runner.cmd,
    [...runner.args, '-b', '--script', generatedPath],
    { encoding: 'utf8', cwd: workDir, timeout: 180000, env: { ...process.env } }
  );

  const stdout = result.stdout || '';
  const stderr = result.stderr || '';
  const ok = /PIXELFRAMES_OK/.test(stdout);

  if (!ok) {
    const details = (stderr + '\n' + stdout)
      .split('\n')
      .filter((line) => line.trim() && !/^Loading file|^Using loader|^Invalid default/.test(line))
      .slice(-12)
      .join('\n');
    if (!opts.keep) fs.rmSync(workDir, { recursive: true, force: true });
  meta.outPath = cfg.outPath;
    die(
      `LibreSprite did not export the sheet (exit ${result.status}).\n${details}\n` +
        (opts.keep ? `generated script kept in ${workDir}` : 're-run with --keep to inspect the generated script')
    );
  }

  if (!fs.existsSync(cfg.outPath)) die(`LibreSprite reported success but ${cfg.outPath} is missing`);

  const size = readPngSize(cfg.outPath);
  if (size.width !== cfg.sheetWidth || size.height !== cfg.sheetHeight) {
    die(
      `sheet is ${size.width}x${size.height}, expected ${cfg.sheetWidth}x${cfg.sheetHeight}`
    );
  }

  const meta = {
    name: cfg.name,
    sheet: path.relative(process.cwd(), cfg.outPath),
    sheetWidth: size.width,
    sheetHeight: size.height,
    frameWidth: cfg.frameWidth,
    frameHeight: cfg.frameHeight,
    frames: cfg.frames,
    columns: cfg.columns,
    rows: cfg.rows,
    layout: cfg.layout,
    padding: cfg.padding,
    fps: 8,
    generator: `pixelframes-bridge/${VERSION} (libresprite)`,
  };
  if (cfg.metaPath) {
    fs.mkdirSync(path.dirname(cfg.metaPath), { recursive: true });
    fs.writeFileSync(cfg.metaPath, JSON.stringify(meta, null, 2) + '\n');
  }

  if (!opts.keep) fs.rmSync(workDir, { recursive: true, force: true });
  meta.outPath = cfg.outPath;

  if (opts.json) {
    process.stdout.write(JSON.stringify({ ok: true, ...meta }, null, 2) + '\n');
  } else if (!opts.quiet) {
    process.stdout.write(
      `pixelframes: wrote ${path.relative(process.cwd(), cfg.outPath)} ` +
        `(${size.width}x${size.height}, ${cfg.frames} frames)\n`
    );
  }
  return meta;
}

// ------------------------------------------------------------ ascii preview

const PREVIEW_LEGEND = [
  '  #  outline / near-black      c  cyan-teal (hair, tie)',
  '  g  green (leek, stage)       s  skin',
  '  r  red / pink                W  white or highlight',
  '  +  light grey                -  mid grey',
  '  .  any other colour',
].join('\n');

/** Map one RGBA pixel to a character that describes it at a glance. */
function previewChar(r, g, b, a) {
  if (a < 32) return ' ';
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  const sat = max === 0 ? 0 : (max - min) / max;

  if (lum < 62) return '#';
  if (sat < 0.16) {
    if (lum > 232) return 'W';
    if (lum > 140) return '+';
    return '-';
  }

  let hue;
  if (max === r) hue = ((g - b) / (max - min)) * 60;
  else if (max === g) hue = ((b - r) / (max - min)) * 60 + 120;
  else hue = ((r - g) / (max - min)) * 60 + 240;
  if (hue < 0) hue += 360;

  if (hue >= 150 && hue <= 205) return 'c';
  if (hue > 70 && hue < 150) return 'g';
  if (hue >= 300 || hue < 20) return 'r';
  if (hue >= 20 && hue < 50 && lum > 150) return 's';
  if (lum > 226) return 'W';
  return '.';
}

/**
 * Print frames of an exported sheet as a character grid.
 *
 * The sheet is decoded back from disk with ffmpeg, so what you see is what
 * LibreSprite actually wrote — not a replay of the draw calls.
 */
function previewSheet(file, meta, frameList) {
  const raw = spawnSync(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'],
    { maxBuffer: 256 * 1024 * 1024 }
  );
  if (raw.status !== 0) {
    die(`preview: ffmpeg could not decode ${file}: ${(raw.stderr || '').toString().trim()}`);
  }
  const buffer = raw.stdout;
  const sheetW = meta.sheetWidth;
  const sheetH = meta.sheetHeight;
  if (buffer.length < sheetW * sheetH * 4) die('preview: short read from ffmpeg');

  const at = (x, y) => {
    const i = (y * sheetW + x) * 4;
    return [buffer[i], buffer[i + 1], buffer[i + 2], buffer[i + 3]];
  };

  const frames = frameList.length ? frameList : [0];
  for (const f of frames) {
    if (f < 0 || f >= meta.frames) die(`preview: frame ${f} out of range (0..${meta.frames - 1})`);
    const ox = (f % meta.columns) * (meta.frameWidth + meta.padding);
    const oy = Math.floor(f / meta.columns) * (meta.frameHeight + meta.padding);

    process.stdout.write(`\nframe ${f}  (${meta.frameWidth}x${meta.frameHeight})\n`);
    process.stdout.write('    ' + '0123456789'.repeat(Math.ceil(meta.frameWidth / 10)).slice(0, meta.frameWidth) + '\n');
    for (let y = 0; y < meta.frameHeight; y++) {
      let line = '';
      for (let x = 0; x < meta.frameWidth; x++) {
        const [r, g, b, a] = at(ox + x, oy + y);
        line += previewChar(r, g, b, a);
      }
      process.stdout.write(String(y).padStart(3, ' ') + ' ' + line.replace(/\s+$/, '') + '\n');
    }
  }
  process.stdout.write('\n' + PREVIEW_LEGEND + '\n');
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || opts.h || opts._[0] === 'help') {
    process.stdout.write(USAGE);
    return;
  }
  if (opts.version) {
    process.stdout.write(VERSION + '\n');
    return;
  }
  const meta = run(opts);
  if (opts.preview !== undefined) {
    const list =
      opts.preview === true || opts.preview === 'all'
        ? Array.from({ length: meta.frames }, (_, i) => i)
        : String(opts.preview)
            .split(',')
            .map((value) => Number(value.trim()))
            .filter((value) => Number.isInteger(value));
    previewSheet(meta.outPath, meta, list);
  }
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    die(err && err.stack ? err.stack : String(err));
  }
}

module.exports = { run, writeBlankPng, readPngSize };
