#!/usr/bin/env node
/**
 * PixelFrames 8-bit sound synthesizer — zero dependencies, zero APIs.
 *
 * Pure-math PCM synthesis in the spirit of jsfxr/zzfx: oscillators, envelopes
 * and a seeded noise source rendered straight into a 16-bit mono WAV. No
 * samples are downloaded, nothing is sampled from a clock, so a spec always
 * produces byte-identical audio.
 *
 *   node bridges/sfx_8bit.js --list
 *   node bridges/sfx_8bit.js --preset blip --out out/blip.wav
 *   node bridges/sfx_8bit.js --spec bridges/specs/coin.json --out out/coin.wav
 *   node bridges/sfx_8bit.js --from-html templates/demo-scene/index.html \
 *                            --out templates/demo-scene/assets --prefix scene
 *   node bridges/sfx_8bit.js --score templates/demo-scene/score.json --out out/
 */

'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_SAMPLE_RATE = 44100;
const DEFAULT_PEAK = 0.89;
const TWO_PI = Math.PI * 2;

// ---------------------------------------------------------------- oscillators

function square(phase, duty) {
  return phase % 1 < duty ? 1 : -1;
}

function triangle(phase) {
  const p = phase % 1;
  return 4 * Math.abs(p - 0.5) - 1;
}

function sawtooth(phase) {
  return 2 * (phase % 1) - 1;
}

function sine(phase) {
  return Math.sin(TWO_PI * (phase % 1));
}

const WAVES = { square, triangle, sawtooth, sine };

/** Deterministic white noise: a plain LCG, one stream per voice. */
function noiseStream(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state / 2147483648) - 1;
  };
}

// ------------------------------------------------------------------- presets

/**
 * A voice spec is plain data so it can live in JSON:
 *   wave, freq, freqEnd, duty, duration, attack, decay, gain, vibrato, seed
 */
const PRESETS = {
  // Typewriter tick: short, bright, a hair sharper than the previous glyph.
  blip: {
    wave: 'square',
    freq: 1180,
    freqEnd: 1620,
    duty: 0.5,
    duration: 0.038,
    attack: 0.001,
    decay: 0.015,
    gain: 0.5,
  },
  // Slime hop: triangle dropping through an octave with a fast vibrato.
  boing: {
    wave: 'triangle',
    freq: 430,
    freqEnd: 128,
    duration: 0.095,
    attack: 0.002,
    decay: 0.038,
    gain: 0.6,
    vibrato: { rate: 28, depth: 0.11 },
  },
  // Landing splat: filtered noise with a low square thump under it.
  squish: {
    wave: 'noise',
    freq: 220,
    freqEnd: 90,
    duration: 0.08,
    attack: 0.001,
    decay: 0.02,
    gain: 0.35,
    seed: 991,
  },
  // Menu confirm.
  confirm: {
    wave: 'square',
    freq: 660,
    freqEnd: 1320,
    duty: 0.25,
    duration: 0.11,
    attack: 0.002,
    decay: 0.05,
    gain: 0.45,
  },
};

// -------------------------------------------------------------- voice render

function renderVoice(spec, sampleRate) {
  const wave = spec.wave === 'noise' ? null : WAVES[spec.wave || 'square'];
  if (spec.wave !== 'noise' && !wave) {
    throw new Error(`unknown wave "${spec.wave}" (use ${Object.keys(WAVES).join(', ')}, noise)`);
  }

  const duration = Number(spec.duration) || 0.1;
  const count = Math.max(1, Math.round(duration * sampleRate));
  const out = new Float32Array(count);

  const freqStart = Number(spec.freq) || 440;
  const freqEnd = spec.freqEnd === undefined ? freqStart : Number(spec.freqEnd);
  const duty = spec.duty === undefined ? 0.5 : Number(spec.duty);
  const attack = Math.max(1, Math.round((Number(spec.attack) || 0.001) * sampleRate));
  const decay = Math.max(1, (Number(spec.decay) || duration) * sampleRate);
  const gain = spec.gain === undefined ? 0.5 : Number(spec.gain);
  const vibrato = spec.vibrato || null;
  const noise = spec.wave === 'noise' ? noiseStream(spec.seed || 12345) : null;

  let phase = 0;
  for (let i = 0; i < count; i++) {
    const t = i / count;
    const elapsed = i / sampleRate;

    // exponential pitch sweep: sounds like a boing, not a siren
    let freq = freqStart * Math.pow(freqEnd / freqStart, t);
    if (vibrato) {
      freq *= 1 + Math.sin(TWO_PI * vibrato.rate * elapsed) * vibrato.depth;
    }

    phase += freq / sampleRate;

    const sample = noise ? noise() : wave(phase, duty);
    const attackGain = i < attack ? i / attack : 1;
    const decayGain = Math.exp(-i / decay);
    out[i] = sample * attackGain * decayGain * gain;
  }

  return out;
}

function voiceFromSpec(spec) {
  if (typeof spec === 'string') {
    const preset = PRESETS[spec];
    if (!preset) throw new Error(`unknown preset "${spec}"`);
    return Object.assign({}, preset);
  }
  const base = spec.preset ? PRESETS[spec.preset] : null;
  if (spec.preset && !base) throw new Error(`unknown preset "${spec.preset}"`);
  return Object.assign({}, base || {}, spec);
}

// ------------------------------------------------------------------- mixing

function createBuffer(seconds, sampleRate) {
  return new Float32Array(Math.max(1, Math.round(seconds * sampleRate)));
}

function addVoice(buffer, voice, atSeconds, sampleRate) {
  const offset = Math.round(atSeconds * sampleRate);
  if (offset >= buffer.length) return;
  const limit = Math.min(buffer.length - offset, voice.length);
  for (let i = 0; i < limit; i++) buffer[offset + i] += voice[i];
}

/** Relative when inside the working directory, absolute otherwise. */
function displayPath(file) {
  const rel = path.relative(process.cwd(), path.resolve(file));
  return rel.startsWith('..') ? path.resolve(file) : rel;
}

function peakOf(buffer) {
  let peak = 0;
  for (let i = 0; i < buffer.length; i++) {
    const value = Math.abs(buffer[i]);
    if (value > peak) peak = value;
  }
  return peak;
}

function scaleBuffer(buffer, factor) {
  for (let i = 0; i < buffer.length; i++) buffer[i] *= factor;
  return buffer;
}

// ------------------------------------------------------- chiptune generator

const NOTE = {
  A2: 110.0,
  C3: 130.81,
  D3: 146.83,
  E3: 164.81,
  F2: 87.31,
  F3: 174.61,
  G2: 98.0,
  G3: 196.0,
  A3: 220.0,
  B3: 246.94,
  C4: 261.63,
  D4: 293.66,
  E4: 329.63,
  G4: 392.0,
};

// Four bars of Am | F | C | G — one chord per bar, two beats each of arp.
const PROGRESSION = [
  { root: 'A2', arp: ['A3', 'C4', 'E4', 'C4'] },
  { root: 'F2', arp: ['F3', 'A3', 'C4', 'A3'] },
  { root: 'C3', arp: ['C4', 'E4', 'G4', 'E4'] },
  { root: 'G2', arp: ['G3', 'B3', 'D4', 'B3'] },
];

/**
 * Sparse 8-bit backing track: a square bass on every beat, a triangle arpeggio
 * in eighths, and a noise tick on beats 1 and 3. Deliberately quiet — it sits
 * under the sound effects, not in front of them.
 */
function renderChiptune(options, sampleRate) {
  const bpm = Number(options.bpm) || 96;
  const seconds = Number(options.duration) || 10;
  const gain = options.gain === undefined ? 0.5 : Number(options.gain);
  const start = Number(options.start) || 0;
  const beat = 60 / bpm;
  const totalBeats = Math.floor((seconds - start) / beat);

  const buffer = createBuffer(seconds, sampleRate);

  for (let b = 0; b < totalBeats; b++) {
    const bar = Math.floor(b / 4) % PROGRESSION.length;
    const chord = PROGRESSION[bar];
    const at = start + b * beat;

    // bass: root, two octaves down from the arp, one note per beat
    const bass = renderVoice(
      {
        wave: 'square',
        freq: NOTE[chord.root],
        duty: 0.5,
        duration: beat * 0.82,
        attack: 0.004,
        decay: beat * 0.5,
        gain: 0.26 * gain,
      },
      sampleRate
    );
    addVoice(buffer, bass, at, sampleRate);

    // arpeggio: two eighth notes per beat, cycling the chord tones
    for (let eighth = 0; eighth < 2; eighth++) {
      const note = chord.arp[(b * 2 + eighth) % chord.arp.length];
      const arp = renderVoice(
        {
          wave: 'triangle',
          freq: NOTE[note],
          duration: beat * 0.42,
          attack: 0.003,
          decay: beat * 0.3,
          gain: 0.13 * gain,
        },
        sampleRate
      );
      addVoice(buffer, arp, at + eighth * (beat / 2), sampleRate);
    }

    // hat: noise tick on the off-beats
    if (b % 2 === 1) {
      const hat = renderVoice(
        {
          wave: 'noise',
          duration: 0.035,
          attack: 0.001,
          decay: 0.008,
          gain: 0.09 * gain,
          seed: 4096 + b,
        },
        sampleRate
      );
      addVoice(buffer, hat, at + beat / 2, sampleRate);
    }
  }

  return buffer;
}

// ------------------------------------------------------------- score → audio

/**
 * Derive every sound event from the same timing numbers the composition uses.
 *
 * The one formula that matters: a `steps(n)` ease moves the element when the
 * progress crosses k/n, i.e. at `start + k * (end - start) / n`. The hop sound
 * is placed at exactly those instants, so picture and sound stay locked.
 */
function buildStems(score) {
  const sampleRate = score.sampleRate || DEFAULT_SAMPLE_RATE;
  const duration = Number(score.duration) || 0;
  const musicOptions = Object.assign({ duration }, score.audio && score.audio.music);
  const sfxGain = (score.audio && score.audio.sfx && score.audio.sfx.gain) || 1;

  const music = renderChiptune(musicOptions, sampleRate);
  const sfx = createBuffer(duration, sampleRate);

  const events = [];

  if (score.dialogue && Array.isArray(score.dialogue.lines)) {
    for (const line of score.dialogue.lines) {
      const step = Number(line.step) || 0.05;
      for (let i = 0; i < line.text.length; i++) {
        if (line.text[i] === ' ') continue;
        const at = Number(line.at) + i * step;
        // tiny deterministic pitch wobble keeps 50 blips from machine-gunning
        const detune = 1 + (((i * 7) % 5) - 2) * 0.018;
        const voice = renderVoice(
          Object.assign({}, PRESETS.blip, { freq: PRESETS.blip.freq * detune, gain: PRESETS.blip.gain * sfxGain }),
          sampleRate
        );
        addVoice(sfx, voice, at, sampleRate);
        events.push({ at, kind: 'blip', char: line.text[i] });
      }
    }
  }

  if (score.walk) {
    const start = Number(score.walk.start) || 0;
    const end = Number(score.walk.end) || 0;
    const hops = Math.max(1, Math.floor(Number(score.walk.hops) || 1));
    const step = (end - start) / hops;
    for (let k = 1; k <= hops; k++) {
      const at = start + k * step;
      if (at > duration) break;
      const up = k % 2 === 0;
      const voice = renderVoice(
        Object.assign({}, PRESETS.boing, {
          freq: PRESETS.boing.freq * (up ? 1 : 1.12),
          freqEnd: PRESETS.boing.freqEnd * (up ? 1 : 1.12),
          gain: PRESETS.boing.gain * 0.55 * sfxGain,
        }),
        sampleRate
      );
      addVoice(sfx, voice, at, sampleRate);
      events.push({ at, kind: 'boing' });
    }
  }

  // One shared normalisation factor keeps the stems balanced against each
  // other and guarantees the summed mix cannot clip.
  const ceiling = score.peak || DEFAULT_PEAK;
  const combinedPeak = peakOf(music) + peakOf(sfx);
  const factor = combinedPeak > ceiling ? ceiling / combinedPeak : 1;
  scaleBuffer(music, factor);
  scaleBuffer(sfx, factor);

  return {
    sampleRate,
    duration,
    events,
    stems: [
      { name: 'music', buffer: music },
      { name: 'sfx', buffer: sfx },
    ],
  };
}

// --------------------------------------------------------------------- WAV

function writeWav(file, samples, sampleRate) {
  const bytes = samples.length * 2;
  const buffer = Buffer.alloc(44 + bytes);

  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + bytes, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(bytes, 40);

  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }

  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, buffer);
  return { file, bytes: buffer.length, seconds: samples.length / sampleRate };
}

// --------------------------------------------------------------------- CLI

const USAGE = `
PixelFrames 8-bit SFX (pure PCM synthesis, zero dependencies)

Usage:
  node bridges/sfx_8bit.js --preset <name> --out <file.wav>
  node bridges/sfx_8bit.js --spec <voice.json> --out <file.wav>
  node bridges/sfx_8bit.js --score <score.json> --out <dir> [--prefix scene]
  node bridges/sfx_8bit.js --from-html <index.html> --out <dir> [--prefix scene]

Options:
  --preset <name>     blip | boing | squish | confirm
  --spec <file>       JSON voice: wave, freq, freqEnd, duty, duration,
                      attack, decay, gain, vibrato{rate,depth}, seed
  --score <file>      scene score JSON: duration, walk, dialogue, audio
  --from-html <file>  read the <script id="pixelframes-score"> block from a
                      composition — keeps audio in lockstep with the picture
  --out <path>        output file (single voice) or directory (stems)
  --prefix <name>     stem file prefix, default "scene"
  --sample-rate <hz>  default 44100
  --peak <0..1>       normalisation ceiling, default 0.89
  --list              list presets
  --json              machine-readable result
  -h, --help          this message

Presets:
  blip     square, 1180->1620 Hz, 45 ms      typewriter character tick
  boing    triangle, 430->128 Hz + vibrato   slime hop
  squish   noise + low sweep                 landing splat
  confirm  square, 660->1320 Hz, 110 ms      menu confirm
`;

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      const value = argv[++i];
      if (value === undefined) {
        throw new Error(`${arg} needs a value`);
      }
      return value;
    };
    switch (arg) {
      case '--preset':
        opts.preset = next();
        break;
      case '--spec':
        opts.spec = next();
        break;
      case '--score':
        opts.score = next();
        break;
      case '--from-html':
        opts.html = next();
        break;
      case '--out':
      case '-o':
        opts.out = next();
        break;
      case '--prefix':
        opts.prefix = next();
        break;
      case '--sample-rate':
        opts.sampleRate = Number(next());
        break;
      case '--peak':
        opts.peak = Number(next());
        break;
      case '--list':
        opts.list = true;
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

/** Pull the score JSON out of a composition without executing any of its JS. */
function extractScore(htmlFile) {
  const html = fs.readFileSync(htmlFile, 'utf8');
  const match = /<script[^>]*id=["']pixelframes-score["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!match) {
    throw new Error(`${htmlFile} has no <script id="pixelframes-score"> block`);
  }
  return JSON.parse(match[1]);
}

function main(argv) {
  const opts = parseArgs(argv);

  if (opts.help || argv.length === 0) {
    process.stdout.write(USAGE);
    return;
  }

  if (opts.list) {
    process.stdout.write(
      Object.entries(PRESETS)
        .map(([name, spec]) => `${name.padEnd(8)} ${spec.wave.padEnd(9)} ${spec.duration * 1000}ms`)
        .join('\n') + '\n'
    );
    return;
  }

  const sampleRate = opts.sampleRate || DEFAULT_SAMPLE_RATE;

  // --- single voice -------------------------------------------------------
  if (opts.preset || opts.spec) {
    if (!opts.out) throw new Error('--out <file.wav> is required');
    const spec = opts.spec
      ? JSON.parse(fs.readFileSync(opts.spec, 'utf8'))
      : opts.preset;
    const voice = voiceFromSpec(spec);
    const samples = renderVoice(voice, sampleRate);
    const written = writeWav(opts.out, samples, sampleRate);
    const result = {
      kind: 'voice',
      file: displayPath(written.file),
      duration: Number(written.seconds.toFixed(4)),
      sampleRate,
      peak: Number(peakOf(samples).toFixed(4)),
      bytes: written.bytes,
    };
    if (opts.json) process.stdout.write(JSON.stringify(result) + '\n');
    else process.stdout.write(`pixelframes: wrote ${result.file} (${result.duration}s, peak ${result.peak})\n`);
    return;
  }

  // --- score → stems ------------------------------------------------------
  if (!opts.score && !opts.html) {
    throw new Error('give one of --preset, --spec, --score or --from-html');
  }

  const score = opts.html
    ? extractScore(opts.html)
    : JSON.parse(fs.readFileSync(opts.score, 'utf8'));

  const built = buildStems(Object.assign({}, score, { sampleRate, peak: opts.peak }));

  const outDir = opts.out || '.';
  const prefix = opts.prefix || 'scene';
  const written = built.stems.map((stem) => {
    const file = path.join(outDir, `${prefix}_${stem.name}.wav`);
    const info = writeWav(file, stem.buffer, built.sampleRate);
    return {
      name: stem.name,
      file: displayPath(file),
      duration: Number(info.seconds.toFixed(4)),
      peak: Number(peakOf(stem.buffer).toFixed(4)),
      bytes: info.bytes,
    };
  });

  const result = {
    kind: 'stems',
    sampleRate: built.sampleRate,
    duration: built.duration,
    events: built.events.length,
    stems: written,
  };

  if (opts.json) {
    process.stdout.write(JSON.stringify(result) + '\n');
    return;
  }

  process.stdout.write(
    `pixelframes: mixed ${result.events} event(s) over ${result.duration}s at ${result.sampleRate} Hz\n`
  );
  for (const stem of written) {
    process.stdout.write(
      `pixelframes: wrote ${stem.file} (${stem.duration}s, peak ${stem.peak}, ${(
        stem.bytes / 1024
      ).toFixed(0)} KB)\n`
    );
  }
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`pixelframes: ${err && err.message ? err.message : err}\n`);
    process.exit(1);
  }
}

module.exports = {
  PRESETS,
  renderVoice,
  renderChiptune,
  buildStems,
  writeWav,
  extractScore,
  peakOf,
};
