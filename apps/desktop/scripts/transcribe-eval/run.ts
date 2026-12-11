/**
 * Transcription eval: synthetic takes (synth.ts) → Basic Pitch → findNotes → note precision,
 * recall and F1 against the known notes (a note matches with the same pitch and an onset within
 * 50 ms, one to one, as mir_eval's onset-only note F1).
 *
 *   bun apps/desktop/scripts/transcribe-eval/run.ts [variant …]
 *
 * Model activations are cached in .cache/ next to this file; computing them needs Python with
 * onnxruntime and numpy (activations.py). Variants: see VARIANTS below (default: all).
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BP_BINS, BP_RATE, guideShift, PRESETS, type Activations, type NoteEvent } from '@fretline/song-core';
import { resample } from '../../src/recording/resample.ts';
import { findNotes, type FindNotesInput, type FoundNotes } from '../../src/recording/transcribe.ts';
import { RATE, render, rng, scenes, type TruthNote } from './synth.ts';

const here = dirname(fileURLToPath(import.meta.url));
const cache = join(here, '.cache');

type Variant = (i: FindNotesInput, truth: TruthNote[]) => FoundNotes;
const VARIANTS: Record<string, Variant> = {
  baseline: (i) => findNotes({ ...i, preset: null }),
  loose: (i) => findNotes({ ...i, preset: PRESETS.loose }),
  normal: (i) => findNotes({ ...i, preset: PRESETS.normal }),
  strict: (i) => findNotes({ ...i, preset: PRESETS.strict }),
  // The tab as a guide: exactly what was played, and a tab the player strayed from.
  'normal+tab': (i, t) => findNotes({ ...i, guide: t }),
  'normal+off': (i, t) => findNotes({ ...i, guide: strayed(t) }),
  // A tab written for standard tuning, played on a guitar a whole step down: the take sounds 2
  // semitones under the tab. As is, and with the tuning check's shift applied to the guide.
  'tab-down2': (i, t) => findNotes({ ...i, guide: t.map((n) => ({ ...n, midi: n.midi + 2 })) }),
  'tab-down2+check': (i, t) => {
    const tab = t.map((n) => ({ ...n, midi: n.midi + 2 }));
    const blind = findNotes({ ...i, minMidi: i.minMidi - 7 }).notes;
    const shift = guideShift(blind, tab)?.shift ?? 0;
    return findNotes({ ...i, guide: tab.map((n) => ({ ...n, midi: n.midi + shift })) });
  },
  ...(process.env.ABLATE ? ablations() : {}),
};

/**
 * A tab the take doesn't follow exactly: a fifth of its notes on another pitch, a tenth missing
 * and a tenth extra, so a guide can't just copy the tab.
 */
function strayed(truth: TruthNote[]): TruthNote[] {
  const rand = rng(99);
  const out: TruthNote[] = [];
  for (const t of truth) {
    const r = rand();
    if (r < 0.1) continue;
    if (r < 0.3) out.push({ ms: t.ms, midi: t.midi + (rand() < 0.5 ? -2 : 1) });
    else out.push(t);
    if (rand() < 0.1) out.push({ ms: t.ms + 150, midi: t.midi + 3 });
  }
  return out;
}

/** Normal with one setting changed at a time, to see what each costs and buys (ABLATE=1). */
function ablations(): Record<string, Variant> {
  const n = PRESETS.normal;
  const v =
    (d: object, c: object): Variant =>
    (i) =>
      findNotes({ ...i, preset: { decode: { ...n.decode, ...d }, clean: { ...n.clean, ...c } } });
  return {
    'decode-only': v({}, { minAmpRel: 0, gateDb: Infinity, floorDb: -Infinity, harmonicRatio: 0, retriggerOnset: 0, maxPolyphony: 0 }),
    'on.5': v({ onsetThreshold: 0.5 }, {}),
    'on.7': v({ onsetThreshold: 0.7 }, {}),
    melodia: v({ melodia: true }, {}),
    'no-amp': v({}, { minAmpRel: 0 }),
    'no-gate': v({}, { gateDb: Infinity, floorDb: -Infinity }),
    'no-harm': v({}, { harmonicRatio: 0 }),
    'harm.5': v({}, { harmonicRatio: 0.5 }),
    'harm.9': v({}, { harmonicRatio: 0.9 }),
    'no-retrig': v({}, { retriggerOnset: 0 }),
    echo2: v({}, { echoDropDb: 2 }),
    echo3: v({}, { echoDropDb: 3 }),
    echo4: v({}, { echoDropDb: 4 }),
  };
}

function activations(name: string, samples: Float32Array): Activations {
  const audio = resample(samples, RATE, BP_RATE);
  const key = createHash('sha1')
    .update(new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength))
    .digest('hex')
    .slice(0, 12);
  const out = join(cache, `${name}-${key}.bin`);
  if (!existsSync(out)) {
    mkdirSync(cache, { recursive: true });
    const input = join(cache, `${name}-${key}.f32`);
    writeFileSync(input, new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength));
    const r = spawnSync('python3', [join(here, 'activations.py'), input, out], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('activations.py failed (pip install onnxruntime numpy)');
  }
  const b = readFileSync(out);
  const frames = b.readUInt32LE(0);
  const all = new Float32Array(b.buffer.slice(b.byteOffset + 4, b.byteOffset + 4 + frames * BP_BINS * 2 * 4));
  return { frames, note: all.slice(0, frames * BP_BINS), onset: all.slice(frames * BP_BINS) };
}

interface Score {
  tp: number;
  fp: number;
  fn: number;
  /** False positives an octave or a 12th above/below a true note sounding then. */
  harmonic: number;
}

const TOL = 50;

export function score(found: NoteEvent[], truth: TruthNote[]): Score {
  const used = new Uint8Array(truth.length);
  const pairs: [number, number, number][] = [];
  found.forEach((f, i) =>
    truth.forEach((t, j) => {
      const d = Math.abs(f.startMs - t.ms);
      if (f.midi === t.midi && d <= TOL) pairs.push([d, i, j]);
    }),
  );
  pairs.sort((a, b) => a[0] - b[0]);
  const hit = new Uint8Array(found.length);
  let tp = 0;
  for (const [, i, j] of pairs) {
    if (hit[i] || used[j]) continue;
    hit[i] = 1;
    used[j] = 1;
    tp++;
  }
  let harmonic = 0;
  found.forEach((f, i) => {
    if (hit[i]) return;
    const near = truth.some((t) => Math.abs(f.startMs - t.ms) <= 120 && [12, 19, 24, -12].includes(f.midi - t.midi));
    if (near) harmonic++;
  });
  return { tp, fp: found.length - tp, fn: truth.length - tp, harmonic };
}

/** Bends and vibrato on notes that match a played one: found right, found wrong, missed. */
interface TechScore {
  bendTp: number;
  bendFp: number;
  bendFn: number;
  /** Bends found with the right size and release. */
  bendExact: number;
  vibTp: number;
  vibFp: number;
  vibFn: number;
}

const PRESET_CENTS: Record<string, number> = { half: 100, full: 200, '1.5': 300, '2': 400 };

function techScore(found: FoundNotes['notes'], truth: TruthNote[]): TechScore {
  const s: TechScore = { bendTp: 0, bendFp: 0, bendFn: 0, bendExact: 0, vibTp: 0, vibFp: 0, vibFn: 0 };
  const used = new Set<TruthNote>();
  for (const f of found) {
    const t = truth.find((x) => !used.has(x) && x.midi === f.midi && Math.abs(x.ms - f.startMs) <= TOL);
    if (!t) continue;
    used.add(t);
    const fb = f.bend;
    if (fb && t.bend) {
      s.bendTp++;
      const amount = fb.type === 'bendRelease' ? fb.amount : fb.type;
      if (PRESET_CENTS[amount as string] === t.bend && (fb.type === 'bendRelease') === !!t.release) s.bendExact++;
    } else if (fb) s.bendFp++;
    else if (t.bend) s.bendFn++;
    if (f.vibrato && t.vibrato) s.vibTp++;
    else if (f.vibrato) s.vibFp++;
    else if (t.vibrato) s.vibFn++;
  }
  return s;
}

const pct = (x: number) => (Number.isFinite(x) ? (100 * x).toFixed(1).padStart(5) : '  n/a');
function prf(s: Score): [number, number, number] {
  const p = s.tp / (s.tp + s.fp);
  const r = s.tp / (s.tp + s.fn);
  return [p, r, (2 * p * r) / (p + r)];
}

const want = process.argv.slice(2);
const variants = Object.entries(VARIANTS).filter(([n]) => !want.length || want.includes(n));
const list = scenes().map((s) => {
  const { samples, truth } = render(s);
  return { name: s.name, samples, truth, act: activations(s.name, samples) };
});

const totals: Record<string, Score> = {};
const techTotals: Record<string, TechScore> = {};
console.log(`${'scene'.padEnd(18)} ${'variant'.padEnd(10)}  notes  truth     P     R    F1  harm.FP`);
for (const sc of list) {
  for (const [vn, v] of variants) {
    const { notes: found } = v({ samples: sc.samples, rate: RATE, act: sc.act, minMidi: 40, maxMidi: 88 }, sc.truth);
    const s = score(found, sc.truth);
    const ts = techScore(found, sc.truth);
    const tt = (techTotals[vn] ??= { bendTp: 0, bendFp: 0, bendFn: 0, bendExact: 0, vibTp: 0, vibFp: 0, vibFn: 0 });
    for (const k of Object.keys(tt) as (keyof TechScore)[]) tt[k] += ts[k];
    const t = (totals[vn] ??= { tp: 0, fp: 0, fn: 0, harmonic: 0 });
    t.tp += s.tp;
    t.fp += s.fp;
    t.fn += s.fn;
    t.harmonic += s.harmonic;
    const [p, r, f] = prf(s);
    console.log(
      `${sc.name.padEnd(18)} ${vn.padEnd(11)} ${String(found.length).padStart(6)} ${String(sc.truth.length).padStart(6)} ${pct(p)} ${pct(r)} ${pct(f)} ${String(s.harmonic).padStart(8)}`,
    );
  }
}
console.log('');
for (const [vn, t] of Object.entries(totals)) {
  const [p, r, f] = prf(t);
  console.log(
    `${'ALL'.padEnd(18)} ${vn.padEnd(11)} ${String(t.tp + t.fp).padStart(6)} ${String(t.tp + t.fn).padStart(6)} ${pct(p)} ${pct(r)} ${pct(f)} ${String(t.harmonic).padStart(8)}`,
  );
}
console.log('');
console.log(`${'techniques'.padEnd(18)} ${'variant'.padEnd(10)}  bends: found wrong missed exact   vibrato: found wrong missed`);
for (const [vn, t] of Object.entries(techTotals)) {
  if (vn === 'baseline') continue;
  const c = (x: number) => String(x).padStart(6);
  console.log(
    `${''.padEnd(18)} ${vn.padEnd(11)}       ${c(t.bendTp)}${c(t.bendFp)}${c(t.bendFn)}${c(t.bendExact)}            ${c(t.vibTp)}${c(t.vibFp)}${c(t.vibFn)}`,
  );
}
