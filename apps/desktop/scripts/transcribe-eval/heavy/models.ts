/**
 * Heavy-model comparison (heavy/README.md): the shipped Basic Pitch path against YourMT3+ and the
 * Riley/GAPS guitar CRNNs, on the synthetic scenes (synth.ts) and on GuitarSet's mic recordings.
 * Same score as run.ts: onset-only note F1, same pitch and onset within 50 ms, one to one.
 *
 *   bun apps/desktop/scripts/transcribe-eval/heavy/models.ts [synth|guitarset|guitarset-drive|guitarset-delay]… [--models a,b] [--md]
 *
 * Models: bp-raw (Basic Pitch, raw decoding), bp-normal (Basic Pitch + the app's Normal filters,
 * what ships), crnn-fl, crnn-gaps, ymt3-plus, ymt3-moe, and any heavy model with +echo (its notes
 * through the app's delay-echo filter only; the other filters read Basic Pitch activations), and
 * crnn-fl-app / crnn-gaps-app: the CRNN's raw outputs through the app's own decoding and CRNN
 * Normal preset (song-core crnn.ts; -app-strict, -app-loose: those presets; -app-raw: decoding
 * only; $CRNN_PRESET overrides the preset as JSON). Heavy models run through transcribe.py
 * with $HEAVY_PY (default .cache/heavy/venv/bin/python, made by setup.py); their notes are cached in
 * .cache/heavy/out/. GuitarSet: $GUITARSET (default .cache/guitarset, with annotation/ and mic/),
 * files matching $GS_FILTER (default ^05_, player 05's 60 excerpts). guitarset-drive and
 * guitarset-delay: those files through a drive (all, or $DRIVE_FILTER) or a delay (the solos, or
 * $DELAY_FILTER).
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  attackDb,
  BP_BINS,
  BP_RATE,
  cleanNotes,
  CRNN_BINS,
  CRNN_PRESETS,
  decayDb,
  PRESETS,
  takeLevels,
  type Activations,
  type CrnnOutputs,
  type CrnnPreset,
} from '@fretline/song-core';
import { resample } from '../../../src/recording/resample.ts';
import { findNotes } from '../../../src/recording/transcribe.ts';
import { decodeWav, encodeWav } from '../../../src/recording/wav.ts';
import { RATE, render, scenes, type TruthNote } from '../synth.ts';

const here = dirname(fileURLToPath(import.meta.url));
const evalDir = dirname(here);
const cache = join(evalDir, '.cache');
const heavyHome = process.env.HEAVY_HOME ?? join(cache, 'heavy');
const py = process.env.HEAVY_PY ?? join(heavyHome, 'venv/bin/python');
const gsDir = process.env.GUITARSET ?? join(cache, 'guitarset');
const gsFilter = new RegExp(process.env.GS_FILTER ?? '^05_');

const HEAVY = ['crnn-fl', 'crnn-gaps', 'ymt3-plus', 'ymt3-moe'] as const;
const ALL = ['bp-raw', 'bp-normal', ...HEAVY];
const MIN_MIDI = 40;
const MAX_MIDI = 88;
const TOL = 50;

type SetName = 'synth' | 'guitarset' | 'guitarset-drive' | 'guitarset-delay';

interface Item {
  set: SetName;
  name: string;
  /** Unique file stem: the heavy models' cache key. */
  stem: string;
  wav: string;
  truth: TruthNote[];
}

interface Found {
  ms: number;
  midi: number;
  endMs?: number;
}

interface Score {
  tp: number;
  fp: number;
  fn: number;
}

const args = process.argv.slice(2);
const flag = (f: string) => {
  const i = args.indexOf(f);
  return i >= 0 ? args.splice(i, 2)[1] : undefined;
};
const md = args.includes('--md') && !!args.splice(args.indexOf('--md'), 1);
const models = (flag('--models') ?? ALL.join(',')).split(',');
const sets = args.length ? args : ['synth', 'guitarset', 'guitarset-drive', 'guitarset-delay'];

function synthItems(): Item[] {
  const dir = join(heavyHome, 'wav/synth');
  mkdirSync(dir, { recursive: true });
  return scenes().map((s) => {
    const { samples, truth } = render(s);
    const key = createHash('sha1').update(new Uint8Array(samples.buffer)).digest('hex').slice(0, 10);
    const stem = `${s.name}-${key}`;
    const wav = join(dir, `${stem}.wav`);
    if (!existsSync(wav)) writeFileSync(wav, encodeWav({ sampleRate: RATE, channels: [samples] }, 'float32'));
    return { set: 'synth', name: s.name, stem, wav, truth };
  });
}

/** GuitarSet's note_midi annotations (one per string), rounded to the nearest semitone. */
function guitarsetItems(): Item[] {
  const ann = join(gsDir, 'annotation');
  if (!existsSync(ann)) throw new Error(`GuitarSet not found in ${gsDir} (heavy/README.md: python setup.py --guitarset)`);
  return readdirSync(ann)
    .filter((f) => f.endsWith('.jams') && gsFilter.test(f))
    .sort()
    .map((f) => {
      const id = f.replace(/\.jams$/, '');
      const jams = JSON.parse(readFileSync(join(ann, f), 'utf8')) as {
        annotations: { namespace: string; data: { time: number; duration: number; value: number }[] }[];
      };
      const truth = jams.annotations
        .filter((a) => a.namespace === 'note_midi')
        .flatMap((a) => a.data.map((d) => ({ ms: d.time * 1000, midi: Math.round(d.value) })))
        .sort((a, b) => a.ms - b.ms);
      return { set: 'guitarset', name: id, stem: `${id}_mic`, wav: join(gsDir, 'mic', `${id}_mic.wav`), truth };
    });
}

/**
 * GuitarSet through an effect, for real playing with what the synthetic crunch and delay scenes
 * test: drive (tanh at 20× gain, then a one-pole 4 kHz low-pass standing in for a cab) or a delay
 * pedal (350 ms, feedback 0.35, mix 0.4). The truth stays the played notes.
 */
function effectItems(set: 'guitarset-drive' | 'guitarset-delay', filter: RegExp): Item[] {
  const dir = join(heavyHome, 'wav', set);
  mkdirSync(dir, { recursive: true });
  return guitarsetItems()
    .filter((i) => filter.test(i.name))
    .map((i) => {
      const stem = `${i.stem}-${set.slice(10)}`;
      const wav = join(dir, `${stem}.wav`);
      if (!existsSync(wav)) {
        const { samples, rate } = readMono(i.wav);
        const out = set === 'guitarset-drive' ? drive(samples, rate) : delay(samples, rate);
        writeFileSync(wav, encodeWav({ sampleRate: rate, channels: [out] }, 'float32'));
      }
      return { ...i, set, stem, wav };
    });
}

function drive(x: Float32Array, rate: number): Float32Array {
  let peak = 1e-9;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  const g = 20;
  const a = Math.exp((-2 * Math.PI * 4000) / rate);
  const out = new Float32Array(x.length);
  let y = 0;
  for (let i = 0; i < x.length; i++) {
    y = (1 - a) * (Math.tanh((g * x[i]!) / peak) / Math.tanh(g)) * 0.7 + a * y;
    out[i] = y;
  }
  return out;
}

function delay(x: Float32Array, rate: number): Float32Array {
  const d = Math.round(0.35 * rate);
  const line = new Float32Array(x.length);
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) {
    line[i] = i >= d ? x[i - d]! + 0.35 * line[i - d]! : 0;
    out[i] = x[i]! + 0.4 * line[i]!;
  }
  return out;
}

function readMono(wav: string): { samples: Float32Array; rate: number } {
  const a = decodeWav(readFileSync(wav));
  if (a.channels.length === 1) return { samples: a.channels[0]!, rate: a.sampleRate };
  const out = new Float32Array(a.channels[0]!.length);
  for (const c of a.channels) for (let i = 0; i < out.length; i++) out[i]! += c[i]! / a.channels.length;
  return { samples: out, rate: a.sampleRate };
}

/** Basic Pitch activations through ../activations.py (onnxruntime), cached like run.ts does. */
function activations(name: string, samples: Float32Array, rate: number): Activations {
  const audio = resample(samples, rate, BP_RATE);
  const key = createHash('sha1')
    .update(new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength))
    .digest('hex')
    .slice(0, 12);
  const out = join(cache, `${name}-${key}.bin`);
  if (!existsSync(out)) {
    mkdirSync(cache, { recursive: true });
    const input = join(cache, `${name}-${key}.f32`);
    writeFileSync(input, new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength));
    const r = spawnSync(existsSync(py) ? py : 'python3', [join(evalDir, 'activations.py'), input, out], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('activations.py failed (pip install onnxruntime numpy)');
  }
  const b = readFileSync(out);
  const frames = b.readUInt32LE(0);
  const all = new Float32Array(b.buffer.slice(b.byteOffset + 4, b.byteOffset + 4 + frames * BP_BINS * 2 * 4));
  return { frames, note: all.slice(0, frames * BP_BINS), onset: all.slice(frames * BP_BINS) };
}

/** The CRNN's outputs for an item, from transcribe.py's -raw mode. */
function crnnRaw(base: string, it: Item): CrnnOutputs {
  const b = readFileSync(join(heavyHome, 'out', `${base}-raw`, `${it.stem}.bin`));
  const frames = b.readUInt32LE(0);
  const n = frames * CRNN_BINS;
  const all = new Float32Array(b.buffer.slice(b.byteOffset + 4, b.byteOffset + 4 + n * 4 * 4));
  return {
    model: 'crnn',
    frames,
    onset: all.slice(0, n),
    offset: all.slice(n, 2 * n),
    frame: all.slice(2 * n, 3 * n),
    velocity: all.slice(3 * n),
  };
}

/** Runs a heavy model on every item it hasn't seen yet; returns notes and timing per stem. */
function heavy(model: string, items: Item[]): Map<string, { notes: Found[]; audioS: number; inferS: number; device: string }> {
  const out = join(heavyHome, 'out', model);
  const todo = items.filter((i) => !existsSync(join(out, `${i.stem}.json`)));
  if (todo.length) {
    if (!existsSync(py)) throw new Error(`${py} missing: run heavy/setup.py first, or set HEAVY_PY`);
    mkdirSync(out, { recursive: true });
    const list = join(out, 'todo.txt');
    writeFileSync(list, todo.map((i) => i.wav).join('\n'));
    const r = spawnSync(py, ['-I', join(here, 'transcribe.py'), model, list, out], {
      stdio: 'inherit',
      env: { ...process.env, HEAVY_HOME: heavyHome },
    });
    if (r.status !== 0) throw new Error(`transcribe.py ${model} failed`);
  }
  const res = new Map();
  for (const i of items) {
    const j = JSON.parse(readFileSync(join(out, `${i.stem}.json`), 'utf8')) as {
      notes: [number, number, number, number][];
      audio_s: number;
      infer_s: number;
      device: string;
    };
    const notes = dedupe(
      j.notes.filter(([, , m]) => m >= MIN_MIDI && m <= MAX_MIDI).map(([on, off, midi]) => ({ ms: on * 1000, endMs: off * 1000, midi })),
    );
    res.set(i.stem, { notes, audioS: j.audio_s, inferS: j.infer_s, device: j.device });
  }
  return res;
}

/** One note per pitch per 30 ms: multi-instrument decoders can emit a note on two programs. */
function dedupe(notes: Found[]): Found[] {
  const sorted = [...notes].sort((a, b) => a.ms - b.ms);
  const last = new Map<number, number>();
  return sorted.filter((n) => {
    const prev = last.get(n.midi);
    if (prev !== undefined && n.ms - prev < 30) return false;
    last.set(n.midi, n.ms);
    return true;
  });
}

/** The app's delay-echo filter alone (clean.ts), with attack levels measured on the take. */
function echoOnly(it: Item, notes: Found[]): Found[] {
  const { samples, rate } = readMono(it.wav);
  const levels = takeLevels(samples, rate);
  const leveled = notes.map((n) => ({
    startMs: n.ms,
    endMs: Math.max(n.ms + 1, n.endMs ?? n.ms + 200),
    midi: n.midi,
    amp: 1,
    onset: 1,
    levelDb: attackDb(levels, n.ms),
    decayDb: decayDb(levels, n.ms),
  }));
  const off = {
    minAmpRel: 0,
    gateDb: Infinity,
    floorDb: -Infinity,
    maxDecayDb: Infinity,
    harmonicRatio: 0,
    harmonicLenRatio: 1,
    retriggerOnset: 0,
    maxPolyphony: 0,
  };
  return cleanNotes(leveled, { ...off, echoDropDb: PRESETS.normal.clean.echoDropDb }, levels).notes.map((n) => ({
    ms: n.startMs,
    midi: n.midi,
  }));
}

export function score(found: Found[], truth: TruthNote[]): Score {
  const pairs: [number, number, number][] = [];
  found.forEach((f, i) =>
    truth.forEach((t, j) => {
      const d = Math.abs(f.ms - t.ms);
      if (f.midi === t.midi && d <= TOL) pairs.push([d, i, j]);
    }),
  );
  pairs.sort((a, b) => a[0] - b[0]);
  const hit = new Uint8Array(found.length);
  const used = new Uint8Array(truth.length);
  let tp = 0;
  for (const [, i, j] of pairs) {
    if (hit[i] || used[j]) continue;
    hit[i] = used[j] = 1;
    tp++;
  }
  return { tp, fp: found.length - tp, fn: truth.length - tp };
}

const add = (a: Score, b: Score): Score => ({ tp: a.tp + b.tp, fp: a.fp + b.fp, fn: a.fn + b.fn });
function prf(s: Score): [number, number, number] {
  const p = s.tp / (s.tp + s.fp || 1);
  const r = s.tp / (s.tp + s.fn || 1);
  return [p, r, p + r ? (2 * p * r) / (p + r) : 0];
}
const pct = (x: number) => (100 * x).toFixed(1);

function evaluate(items: Item[]) {
  const per: Record<string, Record<string, Score>> = {};
  const time: Record<string, { audioS: number; inferS: number; device: string }> = {};
  for (const m of models) {
    if (m === 'bp-raw' || m === 'bp-normal') {
      for (const it of items) {
        const { samples, rate } = readMono(it.wav);
        const act = activations(`${it.set}-${it.name}`, samples, rate);
        const preset = m === 'bp-raw' ? null : PRESETS.normal;
        const found = findNotes({ samples, rate, act, minMidi: MIN_MIDI, maxMidi: MAX_MIDI, preset }).notes;
        (per[it.name] ??= {})[m] = score(
          found.map((n) => ({ ms: n.startMs, midi: n.midi })),
          it.truth,
        );
      }
      continue;
    }
    if (m.includes('-app')) {
      const base = m.slice(0, m.indexOf('-app'));
      const res = heavy(`${base}-raw`, items);
      const t = (time[m] = { audioS: 0, inferS: 0, device: '' });
      const preset: CrnnPreset | null = m.endsWith('-app-raw')
        ? null
        : process.env.CRNN_PRESET
          ? (JSON.parse(process.env.CRNN_PRESET) as CrnnPreset)
          : CRNN_PRESETS[(['strict', 'loose'] as const).find((x) => m.endsWith(`-app-${x}`)) ?? 'normal'];
      for (const it of items) {
        const { samples, rate } = readMono(it.wav);
        const act = crnnRaw(base, it);
        const found = findNotes({ samples, rate, act, minMidi: MIN_MIDI, maxMidi: MAX_MIDI, preset, techniques: false }).notes;
        (per[it.name] ??= {})[m] = score(
          found.map((n) => ({ ms: n.startMs, midi: n.midi })),
          it.truth,
        );
        const r = res.get(it.stem)!;
        t.audioS += r.audioS;
        t.inferS += r.inferS;
        t.device = r.device;
      }
      continue;
    }
    const [base, post] = m.split('+');
    const res = heavy(base!, items);
    const t = (time[m] = { audioS: 0, inferS: 0, device: '' });
    for (const it of items) {
      const r = res.get(it.stem)!;
      (per[it.name] ??= {})[m] = score(post === 'echo' ? echoOnly(it, r.notes) : r.notes, it.truth);
      t.audioS += r.audioS;
      t.inferS += r.inferS;
      t.device = r.device;
    }
  }
  return { per, time };
}

/** GuitarSet groups: style (BN, Funk, Jazz, Rock, SS) and comp vs solo. */
function groupOf(set: string, name: string): string[] {
  if (set === 'synth') return [name];
  const style = /_(BN|Funk|Jazz|Rock|SS)/.exec(name)?.[1] ?? '?';
  return [style, name.endsWith('_comp') ? 'comp' : 'solo'];
}

const results: Record<string, unknown> = {};
for (const set of sets) {
  const items =
    set === 'synth'
      ? synthItems()
      : set === 'guitarset'
        ? guitarsetItems()
        : set === 'guitarset-drive'
          ? effectItems(set, new RegExp(process.env.DRIVE_FILTER ?? ''))
          : effectItems('guitarset-delay', new RegExp(process.env.DELAY_FILTER ?? '_solo$'));
  const { per, time } = evaluate(items);
  const groups = new Map<string, Record<string, Score>>();
  const total: Record<string, Score> = {};
  for (const it of items) {
    for (const m of models) {
      const s = per[it.name]![m]!;
      total[m] = add(total[m] ?? { tp: 0, fp: 0, fn: 0 }, s);
      for (const g of groupOf(set, it.name)) {
        const row = groups.get(g) ?? {};
        row[m] = add(row[m] ?? { tp: 0, fp: 0, fn: 0 }, s);
        groups.set(g, row);
      }
    }
  }
  const notes = items.reduce((n, i) => n + i.truth.length, 0);
  console.log(`\n${set}: ${items.length} files, ${notes} notes. Note F1 (onset ±${TOL} ms, pitch exact)\n`);
  const w = Math.max(10, ...models.map((m) => m.length + 2));
  const cols = models.map((m) => m.padStart(w)).join('');
  if (md) {
    console.log(`| ${set === 'synth' ? 'scene' : 'group'} | ${models.join(' | ')} |`);
    console.log(`|---|${models.map(() => '---:').join('|')}|`);
  } else console.log(`${''.padEnd(18)}${cols}`);
  const line = (label: string, row: Record<string, Score>, bold = false) => {
    const f = models.map((m) => pct(prf(row[m]!)[2]));
    if (md) console.log(`| ${bold ? `**${label}**` : label} | ${f.map((x) => (bold ? `**${x}**` : x)).join(' | ')} |`);
    else console.log(`${label.padEnd(18)}${f.map((x) => x.padStart(w)).join('')}`);
  };
  const order = (g: string) => (g === 'comp' || g === 'solo' ? 1 : 0);
  for (const [g, row] of [...groups].sort((a, b) => order(a[0]) - order(b[0]))) line(g, row);
  line('ALL', total, true);
  console.log('');
  for (const m of models) {
    const [p, r, f] = prf(total[m]!);
    const t = time[m];
    const speed = t ? `, ${((60 * t.inferS) / t.audioS).toFixed(1)} s per minute of audio on ${t.device}` : '';
    console.log(`${m.padEnd(w - 2)} P ${pct(p)}  R ${pct(r)}  F1 ${pct(f)}${speed}`);
  }
  results[set] = { files: items.length, notes, total, groups: Object.fromEntries(groups), time };
}
mkdirSync(heavyHome, { recursive: true });
writeFileSync(join(heavyHome, 'results.json'), JSON.stringify(results, null, 1));
