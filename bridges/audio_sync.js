#!/usr/bin/env node
/**
 * PixelFrames audio sync — external audio + beat detection, no paid APIs.
 *
 * Downloads a track with yt-dlp, picks the most energetic window, cuts it
 * without re-encoding, decodes it to PCM in Node, and writes beat timestamps so
 * a composition can put motion on the music's own grid.
 *
 *   node bridges/audio_sync.js --audio <url|file> --out templates/miku-polka/assets
 *   node bridges/audio_sync.js --audio song.mp3 --start 42.5 --duration 14 --out out/
 *   node bridges/audio_sync.js --audio song.mp3 --out out/ --json
 *
 * Outputs, all relative to --out:
 *   <name>.m4a     the chosen segment, stream-copied (audio bits untouched)
 *   <name>.json    provenance: source, original duration, cut point, sha256
 *   beats.json     bpm, beat times, confidence, per-beat band energy
 *   beats.js       same data as `window.PIXELFRAMES_BEATS`, for the composition
 *
 * `bands` is one row of 16 log-spaced spectrum values per beat, each stretched
 * across its own min..max so a bar meter driven by it actually moves.
 *
 * The full download stays in .cache/audio/ (git-ignored) so repeated runs do
 * not re-fetch and so the original file is always available.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const CACHE_DIR = path.join(REPO_ROOT, '.cache', 'audio');
const DEFAULT_DURATION = 14;
const SCAN_RATE = 11025; // whole-file energy scan
const BEAT_RATE = 22050; // beat detection on the segment
const HOP = 256; // 11.6 ms frames at BEAT_RATE
const WINDOW = 1024;

// --------------------------------------------------------------- utilities

function die(message) {
  process.stderr.write(`pixelframes: ${message}\n`);
  process.exit(1);
}

function which(bin) {
  const result = spawnSync(process.platform === 'win32' ? 'where' : 'which', [bin], {
    encoding: 'utf8',
  });
  return result.status === 0 ? result.stdout.trim().split('\n')[0] : null;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: options.encoding === undefined ? 'utf8' : options.encoding,
    maxBuffer: 512 * 1024 * 1024,
    ...options,
  });
  if (result.error) throw new Error(`${command}: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = (result.stderr || '').toString().trim().split('\n').slice(-4).join('\n');
    throw new Error(`${command} exited ${result.status}${detail ? `\n${detail}` : ''}`);
  }
  return result;
}

/** Accepts a file path or a Buffer. */
function sha256(input) {
  const data = Buffer.isBuffer(input) ? input : fs.readFileSync(input);
  return crypto.createHash('sha256').update(data).digest('hex');
}

function isUrl(value) {
  return /^https?:\/\//i.test(value);
}

// ------------------------------------------------------------------ download

/** Download the untouched audio stream once; later runs reuse the cache. */
function download(url) {
  const ytDlp = which('yt-dlp');
  if (!ytDlp) {
    die('yt-dlp is not installed.\n  curl -fsSL -o /usr/local/bin/yt-dlp \\\n    https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp\n  chmod +x /usr/local/bin/yt-dlp');
  }

  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const key = sha256(Buffer.from(url)).slice(0, 16);
  const existing = fs.readdirSync(CACHE_DIR).filter((name) => name.startsWith(`${key}.`));
  if (existing.length > 0) {
    return { file: path.join(CACHE_DIR, existing[0]), cached: true, url };
  }

  const template = path.join(CACHE_DIR, `${key}.%(ext)s`);
  process.stdout.write(`pixelframes: downloading audio with yt-dlp\n`);
  run(ytDlp, ['-f', 'bestaudio/best', '--no-playlist', '--no-warnings', '-o', template, url]);

  const downloaded = fs.readdirSync(CACHE_DIR).filter((name) => name.startsWith(`${key}.`));
  if (downloaded.length === 0) die('yt-dlp reported success but produced no file');
  return { file: path.join(CACHE_DIR, downloaded[0]), cached: false, url };
}

// -------------------------------------------------------------------- probe

function probe(file) {
  const out = run('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration,format_name,bit_rate',
    '-show_entries', 'stream=codec_name,sample_rate,channels',
    '-of', 'json',
    file,
  ]).stdout;
  const parsed = JSON.parse(out);
  const stream = (parsed.streams || [])[0] || {};
  return {
    duration: Number(parsed.format && parsed.format.duration) || 0,
    format: parsed.format && parsed.format.format_name,
    bitRate: Number(parsed.format && parsed.format.bit_rate) || 0,
    codec: stream.codec_name,
    sampleRate: Number(stream.sample_rate) || 0,
    channels: Number(stream.channels) || 0,
  };
}

// ------------------------------------------------------------------- decode

/** Decode a slice to mono float samples. Returns { samples, sampleRate }. */
function decode(file, sampleRate, start = 0, duration = null) {
  const args = ['-v', 'error'];
  if (start > 0) args.push('-ss', String(start));
  if (duration) args.push('-t', String(duration));
  args.push('-i', file, '-vn', '-ac', '1', '-ar', String(sampleRate), '-f', 'f32le', 'pipe:1');

  const result = spawnSync('ffmpeg', args, { maxBuffer: 512 * 1024 * 1024 });
  if (result.status !== 0) {
    throw new Error(`ffmpeg decode failed: ${(result.stderr || '').toString().trim().slice(-300)}`);
  }
  const buffer = result.stdout;
  const samples = new Float32Array(buffer.length >> 2);
  for (let i = 0; i < samples.length; i++) samples[i] = buffer.readFloatLE(i * 4);
  return { samples, sampleRate };
}

// ------------------------------------------------------- segment selection

/** Frame RMS envelope in dB, one value per `hopMs`. */
function envelope(samples, sampleRate, hopMs) {
  const hop = Math.max(1, Math.round((hopMs / 1000) * sampleRate));
  const frames = Math.floor(samples.length / hop);
  const out = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    const base = f * hop;
    for (let i = 0; i < hop; i++) {
      const v = samples[base + i];
      sum += v * v;
    }
    out[f] = Math.sqrt(sum / hop);
  }
  return out;
}

/**
 * Pick the window with the most sustained energy, biased towards one that
 * starts on the beat rather than fading in out of silence.
 */
function selectSegment(samples, sampleRate, duration) {
  const hopMs = 100;
  const env = envelope(samples, sampleRate, hopMs);
  const framesPerSecond = 1000 / hopMs;
  const span = Math.min(env.length, Math.round(duration * framesPerSecond));

  if (span >= env.length) return { start: 0, score: 0, reason: 'track shorter than the clip' };

  let peak = 0;
  for (let i = 0; i < env.length; i++) if (env[i] > peak) peak = env[i];
  if (peak === 0) return { start: 0, score: 0, reason: 'silent track' };

  const norm = new Float32Array(env.length);
  for (let i = 0; i < env.length; i++) norm[i] = env[i] / peak;

  let best = { start: 0, score: -Infinity };
  for (let start = 0; start + span <= norm.length; start++) {
    let sum = 0;
    for (let i = start; i < start + span; i++) sum += norm[i];
    const mean = sum / span;

    // Penalise windows that open quietly: a clip that fades in wastes its
    // first second and the dance would start before the music does.
    const head = Math.min(10, span);
    let headSum = 0;
    for (let i = start; i < start + head; i++) headSum += norm[i];
    const headMean = headSum / head;
    const score = mean * (0.55 + 0.45 * Math.min(1, headMean / Math.max(mean, 1e-6)));

    if (score > best.score) best = { start, score };
  }

  return {
    start: best.start / framesPerSecond,
    score: best.score,
    reason: 'highest sustained energy with an immediate start',
  };
}

// ------------------------------------------------------------ beat detection

/** One-pole lowpass, used to isolate the kick drum. */
function lowpass(samples, sampleRate, cutoff) {
  const a = 1 - Math.exp((-2 * Math.PI * cutoff) / sampleRate);
  const out = new Float32Array(samples.length);
  let y = 0;
  for (let i = 0; i < samples.length; i++) {
    y += a * (samples[i] - y);
    out[i] = y;
  }
  return out;
}

/** Half-wave rectified energy flux — the onset strength envelope. */
function onsetEnvelope(samples, sampleRate) {
  const low = lowpass(samples, sampleRate, 180);
  const frames = Math.floor((low.length - WINDOW) / HOP);
  const energy = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    const base = f * HOP;
    for (let i = 0; i < WINDOW; i++) {
      const v = low[base + i];
      sum += v * v;
    }
    energy[f] = sum / WINDOW;
  }

  const onset = new Float32Array(frames);
  for (let f = 1; f < frames; f++) {
    onset[f] = Math.max(0, energy[f] - energy[f - 1]);
  }

  let peak = 0;
  for (let i = 0; i < onset.length; i++) if (onset[i] > peak) peak = onset[i];
  if (peak > 0) for (let i = 0; i < onset.length; i++) onset[i] /= peak;
  return onset;
}

/**
 * Two-pole resonant bandpass (RBJ cookbook). Used to split the track into the
 * bands the equalizer draws, so the bars follow the music instead of a
 * decorative pattern.
 */
function bandpass(samples, sampleRate, freq, q) {
  const w0 = (2 * Math.PI * freq) / sampleRate;
  const alpha = Math.sin(w0) / (2 * q);
  const cosw = Math.cos(w0);
  const b0 = alpha;
  const b2 = -alpha;
  const a0 = 1 + alpha;
  const a1 = -2 * cosw;
  const a2 = 1 - alpha;
  const out = new Float32Array(samples.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x0 = samples[i];
    const y0 = (b0 * x0 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    out[i] = y0;
  }
  return out;
}

/** Log-spaced band centres between `low` and `high`. */
function bandCentres(count, low, high) {
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push(low * Math.pow(high / low, i / (count - 1)));
  }
  return out;
}

/**
 * RMS energy per band, measured over the window that starts on each beat.
 * Each band is normalised against its own loudest beat, so quiet high bands
 * still move, and shaped with a square root for a punchier meter.
 */
function bandEnergy(samples, sampleRate, count, beatTimes, windowSeconds) {
  const centres = bandCentres(count, 60, 8000);
  const filtered = centres.map((f) => bandpass(samples, sampleRate, f, 1.6));
  const win = Math.max(1, Math.floor(windowSeconds * sampleRate));
  const rows = [];
  const lo = new Float64Array(count).fill(Infinity);
  const hi = new Float64Array(count).fill(-Infinity);

  for (let b = 0; b < beatTimes.length; b++) {
    const start = Math.floor(beatTimes[b] * sampleRate);
    const row = new Float64Array(count);
    for (let k = 0; k < count; k++) {
      const buf = filtered[k];
      let sum = 0;
      let n = 0;
      for (let i = start; i < start + win && i < buf.length; i++) {
        sum += buf[i] * buf[i];
        n++;
      }
      row[k] = Math.sqrt(n ? sum / n : 0);
      if (row[k] < lo[k]) lo[k] = row[k];
      if (row[k] > hi[k]) hi[k] = row[k];
    }
    rows.push(row);
  }

  // Stretch each band across its own min..max. A busy track holds a near
  // constant level, so normalising against the peak alone leaves every bar at
  // the top of its travel and the meter looks frozen.
  return rows.map((row) => {
    const out = [];
    for (let k = 0; k < count; k++) {
      const span = hi[k] - lo[k];
      const t = span > 1e-9 ? (row[k] - lo[k]) / span : 0.5;
      out.push(Number((0.12 + 0.88 * Math.pow(t, 0.75)).toFixed(3)));
    }
    return out;
  });
}

function onsetAt(onset, frame) {
  const i = Math.floor(frame);
  if (i < 0 || i >= onset.length - 1) return 0;
  const t = frame - i;
  return onset[i] * (1 - t) + onset[i + 1] * t;
}

/**
 * Mean onset strength on a grid of `period` frames at `phase`. The mean (not
 * the sum) keeps long and short grids comparable; the count guard stops a grid
 * with three lucky hits from winning.
 */
function gridScore(onset, period, phase) {
  let sum = 0;
  let count = 0;
  for (let k = 0; ; k++) {
    const frame = phase + k * period;
    if (frame >= onset.length - 1) break;
    sum += onsetAt(onset, frame);
    count++;
  }
  return count >= 6 ? { mean: sum / count, count } : { mean: 0, count };
}

function bestPhase(onset, period) {
  let best = { phase: 0, mean: 0, count: 0 };
  const steps = Math.max(1, Math.round(period));
  for (let s = 0; s < steps; s++) {
    const phase = (s * period) / steps;
    const fit = gridScore(onset, period, phase);
    if (fit.mean > best.mean) best = { phase, mean: fit.mean, count: fit.count };
  }
  return best;
}

/**
 * Tempo by comb filter over the onset envelope.
 *
 * Autocorrelation alone reports half or double tempo as easily as the real one,
 * so every candidate from 70 to 190 BPM is scored by how much onset energy lands
 * on its grid. When several tempos fit within a few percent, the fastest wins:
 * people tap their foot on the fast pulse in dance music, and a half-tempo grid
 * still "fits" but feels dead.
 */
function detectBeats(samples, sampleRate) {
  const onset = onsetEnvelope(samples, sampleRate);
  const frameSeconds = HOP / sampleRate;
  const frames = onset.length;
  if (frames < 24) return { bpm: 0, beatTimes: [], confidence: 0, contrast: 0 };

  let meanAll = 0;
  for (let i = 0; i < frames; i++) meanAll += onset[i];
  meanAll /= frames;

  const candidates = [];
  for (let bpm = 70; bpm <= 190.001; bpm += 0.5) {
    const period = 60 / bpm / frameSeconds;
    if (period < 3) continue;
    const fit = bestPhase(onset, period);
    if (fit.count < 6) continue;
    candidates.push({ bpm, period, phase: fit.phase, mean: fit.mean, count: fit.count });
  }
  if (candidates.length === 0) return { bpm: 0, beatTimes: [], confidence: 0, contrast: 0 };

  let top = 0;
  for (const candidate of candidates) if (candidate.mean > top) top = candidate.mean;

  // Within 6% of the best fit, take the fastest tempo (see note above).
  const winners = candidates
    .filter((candidate) => candidate.mean >= top * 0.94)
    .sort((a, b) => b.bpm - a.bpm);
  const chosen = winners[0];

  const beatTimes = [];
  for (let frame = chosen.phase; frame < frames - 1; frame += chosen.period) {
    beatTimes.push(Number((frame * frameSeconds).toFixed(4)));
  }

  // How much more onset energy sits on the beats than on an average frame:
  // ~1 means the grid is arbitrary, >2 means it is really tracking transients.
  const contrast = meanAll > 0 ? chosen.mean / meanAll : 0;

  return {
    bpm: Number(chosen.bpm.toFixed(2)),
    beatTimes,
    confidence: Number(Math.min(1, chosen.mean).toFixed(3)),
    contrast: Number(contrast.toFixed(2)),
    period: 60 / chosen.bpm,
  };
}

// -------------------------------------------------------------------- trim

/** Stream-copy the segment; the audio bits are never re-encoded. */
function trim(source, destination, start, duration) {
  run('ffmpeg', [
    '-v', 'error', '-y',
    '-ss', String(start),
    '-t', String(duration),
    '-i', source,
    '-vn', '-c:a', 'copy',
    destination,
  ]);
  return destination;
}

// --------------------------------------------------------------------- CLI

const USAGE = `
PixelFrames audio sync — external audio, trimmed to the best window, with beats

Usage:
  node bridges/audio_sync.js --audio <url|file> --out <dir> [options]

Options:
  --audio <src>       http(s) URL (fetched with yt-dlp) or a local file
  --out <dir>         output directory (default: the audio's own folder)
  --name <name>       output basename, default "song"
  --start <seconds>   cut here instead of auto-detecting the liveliest window
  --duration <sec>    segment length, default 14
  --bpm <n>           skip detection and use this tempo (phase still fitted)
  --no-cache          re-download even if the URL is already cached
  --json              machine-readable result
  -h, --help          this message

Writes <name>.m4a, <name>.json, beats.json and beats.js into --out.
The full download is kept under .cache/audio/ (git-ignored).
`;

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      const value = argv[++i];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      return value;
    };
    switch (arg) {
      case '--audio':
        opts.audio = next();
        break;
      case '--out':
      case '-o':
        opts.out = next();
        break;
      case '--name':
        opts.name = next();
        break;
      case '--start':
        opts.start = Number(next());
        break;
      case '--duration':
        opts.duration = Number(next());
        break;
      case '--bpm':
        opts.bpm = Number(next());
        break;
      case '--no-cache':
        opts.noCache = true;
        break;
      case '--json':
        opts.json = true;
        break;
      case '-h':
      case '--help':
        opts.help = true;
        break;
      default:
        throw new Error(`unknown option ${arg}`);
    }
  }
  return opts;
}

function main(argv) {
  const opts = parseArgs(argv);
  if (opts.help || !opts.audio) {
    process.stdout.write(USAGE);
    if (!opts.audio && !opts.help) process.exit(1);
    return;
  }

  const duration = opts.duration || DEFAULT_DURATION;
  const name = opts.name || 'song';
  const log = (message) => {
    if (!opts.json) process.stdout.write(`pixelframes: ${message}\n`);
  };

  // --- source -------------------------------------------------------------
  let source;
  let cached = false;
  if (isUrl(opts.audio)) {
    if (opts.noCache) fs.rmSync(CACHE_DIR, { recursive: true, force: true });
    const download1 = download(opts.audio);
    source = download1.file;
    cached = download1.cached;
    log(cached ? `using cached download ${path.relative(REPO_ROOT, source)}` : `downloaded to ${path.relative(REPO_ROOT, source)}`);
  } else {
    if (!fs.existsSync(opts.audio)) die(`no such file: ${opts.audio}`);
    source = path.resolve(opts.audio);
  }

  const info = probe(source);
  if (!(info.duration > 0)) die(`could not read a duration from ${source}`);
  log(`source: ${info.codec} ${info.sampleRate} Hz ${info.channels}ch, ${info.duration.toFixed(2)}s`);

  const outDir = path.resolve(opts.out || path.dirname(source));
  fs.mkdirSync(outDir, { recursive: true });

  // --- pick the window ----------------------------------------------------
  let start = opts.start;
  let selection = null;
  if (start === undefined) {
    const scan = decode(source, SCAN_RATE);
    selection = selectSegment(scan.samples, scan.sampleRate, duration);
    start = Math.max(0, Math.min(selection.start, info.duration - duration));
    log(
      `auto-selected ${start.toFixed(2)}s (${selection.reason}, ` +
        `${(selection.score).toFixed(3)})`
    );
  } else {
    start = Math.max(0, Math.min(start, Math.max(0, info.duration - duration)));
    log(`using requested start ${start.toFixed(2)}s`);
  }

  const clipDuration = Math.min(duration, Math.max(0.5, info.duration - start));

  // --- cut, without re-encoding ------------------------------------------
  const segmentFile = path.join(outDir, `${name}.m4a`);
  trim(source, segmentFile, start, clipDuration);
  const segmentInfo = probe(segmentFile);
  log(
    `wrote ${path.relative(process.cwd(), segmentFile)} ` +
      `(${segmentInfo.duration.toFixed(2)}s, ${(segmentInfo.bitRate / 1000).toFixed(0)} kbps, stream copy)`
  );

  // --- beats, measured on the file that will actually play ---------------
  const decoded = decode(segmentFile, BEAT_RATE);
  let beats;
  if (opts.bpm) {
    const onset = onsetEnvelope(decoded.samples, decoded.sampleRate);
    const frameSeconds = HOP / decoded.sampleRate;
    const period = 60 / opts.bpm / frameSeconds;
    const fit = bestPhase(onset, period);
    const beatTimes = [];
    for (let t = fit.phase * frameSeconds; t < clipDuration - 0.02; t += 60 / opts.bpm) {
      beatTimes.push(Number(t.toFixed(4)));
    }
    beats = {
      bpm: opts.bpm,
      beatTimes,
      confidence: Number(Math.min(1, fit.mean).toFixed(3)),
      contrast: 0,
      period: 60 / opts.bpm,
    };
  } else {
    beats = detectBeats(decoded.samples, decoded.sampleRate);
  }
  log(
    `detected ${beats.bpm} BPM, ${beats.beatTimes.length} beats ` +
      `(onset ${beats.confidence}, contrast ${beats.contrast}x)`
  );

  // --- per-band energy, for the equalizer --------------------------------
  const EQ_BANDS = 16;
  const bands = bandEnergy(
    decoded.samples,
    decoded.sampleRate,
    EQ_BANDS,
    beats.beatTimes,
    Math.min(0.16, 60 / Math.max(1, beats.bpm) * 0.5)
  );
  log(`spectrum -> ${bands.length} beats x ${EQ_BANDS} bands`);

  // --- write the beat grid ------------------------------------------------
  const payload = {
    source: isUrl(opts.audio) ? opts.audio : path.basename(source),
    bpm: beats.bpm,
    duration: Number(segmentInfo.duration.toFixed(4)),
    offset: 0,
    confidence: beats.confidence,
    contrast: beats.contrast,
    beatTimes: beats.beatTimes,
    bands,
  };

  fs.writeFileSync(path.join(outDir, 'beats.json'), JSON.stringify(payload, null, 2) + '\n');
  fs.writeFileSync(
    path.join(outDir, 'beats.js'),
    '/* generated by bridges/audio_sync.js — do not edit */\n' +
      `window.PIXELFRAMES_BEATS = ${JSON.stringify(payload)};\n`
  );

  const provenance = {
    source: payload.source,
    sourceDuration: Number(info.duration.toFixed(4)),
    sourceCodec: info.codec,
    cutStart: Number(start.toFixed(4)),
    cutDuration: Number(segmentInfo.duration.toFixed(4)),
    selection: selection ? { ...selection, start: Number(selection.start.toFixed(4)) } : 'manual',
    sha256: sha256(segmentFile),
    beats: path.join(path.basename(outDir), 'beats.json'),
  };
  fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(provenance, null, 2) + '\n');

  if (opts.json) {
    process.stdout.write(
      JSON.stringify({
        audio: path.relative(process.cwd(), segmentFile),
        beats: path.relative(process.cwd(), path.join(outDir, 'beats.json')),
        bpm: payload.bpm,
        beatCount: payload.beatTimes.length,
        confidence: payload.confidence,
        cutStart: provenance.cutStart,
        duration: provenance.cutDuration,
        cached,
      }) + '\n'
    );
    return;
  }

  log(`beats -> ${path.relative(process.cwd(), path.join(outDir, 'beats.json'))} (+ beats.js)`);
  process.stdout.write(
    `pixelframes: first beats: ${payload.beatTimes.slice(0, 8).map((t) => t.toFixed(2)).join(' ')}\n`
  );
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    if (process.env.PIXELFRAMES_DEBUG) console.error(err.stack);
    die(err && err.message ? err.message : String(err));
  }
}

module.exports = { detectBeats, selectSegment, decode, envelope, probe, trim };
