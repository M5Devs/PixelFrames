#!/usr/bin/env node
/**
 * PixelFrames — HyperFrames render engine
 *
 * Thin wrapper around the HyperFrames CLI that adds PixelFrames defaults and
 * verifies the produced file, so an agent gets one command and one exit code.
 *
 *   node engine/render.js templates/demo-scene
 *   node engine/render.js templates/demo-scene --check
 *   node engine/render.js templates/demo-scene -o out.mp4 --fps 30
 *   node engine/render.js templates/demo-scene --snapshot --at 1,3,5
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..');

const USAGE = `
PixelFrames render engine (HyperFrames)

Usage:
  node engine/render.js <project-dir> [hyperframes options]
  node engine/render.js <project-dir> --check        lint + runtime + layout gate
  node engine/render.js <project-dir> --snapshot --at 1,3,5

Options handled here:
  --check              run \`hyperframes check\` instead of a render
  --snapshot           run \`hyperframes snapshot\` instead of a render
  --verify             ffprobe the output after rendering (default: on)
  --no-verify          skip the ffprobe verification
  -h, --help           this message

Everything else is passed through to HyperFrames, e.g.:
  -o, --output <file>  --fps <n>  --quality <draft|looks|delivery>
  --workers <n>  --format <mp4|webm|mov|gif>  --start/--end <seconds>
`;

function die(message, code = 1) {
  process.stderr.write(`pixelframes: ${message}\n`);
  process.exit(code);
}

function hyperframesBin() {
  const candidates = [
    path.join(REPO_ROOT, 'node_modules', 'hyperframes', 'bin', 'hyperframes.mjs'),
    path.join(REPO_ROOT, 'node_modules', '.bin', 'hyperframes'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function ffprobe(file) {
  const result = spawnSync(
    'ffprobe',
    [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=codec_name,width,height,nb_frames,r_frame_rate',
      '-show_entries', 'format=duration,size',
      '-of', 'json',
      file,
    ],
    { encoding: 'utf8' }
  );
  if (result.status !== 0) return null;
  try {
    const parsed = JSON.parse(result.stdout);
    const stream = (parsed.streams || [])[0] || {};
    const format = parsed.format || {};
    return {
      codec: stream.codec_name,
      width: stream.width,
      height: stream.height,
      frames: stream.nb_frames ? Number(stream.nb_frames) : null,
      fps: stream.r_frame_rate,
      duration: format.duration ? Number(format.duration) : null,
      bytes: format.size ? Number(format.size) : null,
    };
  } catch {
    return null;
  }
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('-h') || argv.includes('--help') || argv.length === 0) {
    process.stdout.write(USAGE);
    return;
  }

  const mode = argv.includes('--check')
    ? 'check'
    : argv.includes('--snapshot')
      ? 'snapshot'
      : 'render';

  const verify = mode === 'render' && !argv.includes('--no-verify');
  const args = [];
  let projectDir = null;
  let output = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--check' || arg === '--snapshot' || arg === '--verify' || arg === '--no-verify') {
      continue;
    }
    if (arg === '-o' || arg === '--output') {
      output = argv[i + 1];
      args.push(arg, argv[i + 1]);
      i++;
      continue;
    }
    if (arg.startsWith('--output=')) {
      output = arg.slice('--output='.length);
      args.push(arg);
      continue;
    }
    if (!arg.startsWith('-') && !projectDir) {
      projectDir = arg;
      continue;
    }
    args.push(arg);
  }

  if (!projectDir) die('no project directory given');
  const dir = path.resolve(projectDir);
  if (!fs.existsSync(dir)) die(`project directory not found: ${dir}`);
  if (!fs.existsSync(path.join(dir, 'index.html'))) {
    die(`${dir} has no index.html — HyperFrames needs a composition there`);
  }

  const bin = hyperframesBin();
  if (!bin) die('hyperframes is not installed — run `npm install` in the repo root');

  // HyperFrames defaults to renders/<name>_<timestamp>.mp4; pin the name so the
  // output is predictable and verifiable.
  if (mode === 'render' && !output) {
    output = 'output.mp4';
    args.push('-o', output);
  }

  const command = [bin, mode, '.', ...args];
  process.stdout.write(`pixelframes: hyperframes ${mode} ${path.relative(process.cwd(), dir) || '.'}\n`);

  const result = spawnSync(process.execPath, command, {
    cwd: dir,
    stdio: 'inherit',
    env: process.env,
  });
  if (result.status !== 0) process.exit(result.status === null ? 1 : result.status);

  if (!verify) return;

  const file = path.resolve(dir, output || 'output.mp4');
  if (!fs.existsSync(file)) {
    die(`render finished but ${file} is missing (pass -o to name the output)`);
  }
  const info = ffprobe(file);
  if (!info) {
    process.stderr.write(`pixelframes: warning — ffprobe could not read ${file}\n`);
    return;
  }
  process.stdout.write(
    `pixelframes: verified ${path.relative(process.cwd(), file)} — ` +
      `${info.width}x${info.height} ${info.codec} ` +
      `${info.frames ?? '?'} frames @ ${info.fps} ` +
      `(${info.duration ? info.duration.toFixed(2) : '?'}s, ` +
      `${info.bytes ? (info.bytes / 1048576).toFixed(2) : '?'} MB)\n`
  );
}

try {
  main();
} catch (err) {
  die(err && err.stack ? err.stack : String(err));
}
