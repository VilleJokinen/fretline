/**
 * Fingering eval: tabs with known strings and frets → keep only the pitches → assignFingering →
 * how often each note lands on the tab's string and fret, plus playability counts.
 *
 *   bun apps/desktop/scripts/transcribe-eval/fingering.ts [-v]
 *
 * Sources: every valid Song JSON in the repo with guitar or bass tracks (fixtures, spike songs,
 * the eval songs) and the hand-written passages below, which are fingered the way a player
 * usually would (positions, power chords, open chords, a repeated riff). The repo songs are
 * mostly Claude-written; neither set is a human corpus like GuitarSet, so use the numbers to
 * compare versions of the search, not as a tab accuracy claim.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assignFingering,
  expand,
  parsePitch,
  unitsToSeconds,
  validate,
  type FingerGroup,
  type FrettedNote,
  type Song,
} from '@fretline/song-core';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../../../..');
const verbose = process.argv.includes('-v');
/** Weights to try, as JSON (W='{"open":1}'): see WEIGHTS in song-core's fingering.ts. */
const weights = process.env.W ? (JSON.parse(process.env.W) as Record<string, number>) : {};

interface Passage {
  name: string;
  tuning: number[];
  frets: number;
  groups: FingerGroup[];
  truth: FrettedNote[][];
}

const STD = ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'];
const DROP_CS = ['D#4', 'A#3', 'F#3', 'C#3', 'G#2', 'C#2'];

/**
 * A passage written as groups separated by spaces, chord notes joined by `+`, each note
 * `string/fret`; `|` is ignored (bar lines for reading). Every group lasts `stepMs`.
 */
function written(name: string, tuning: string[], tab: string, stepMs = 250): Passage {
  const midis = tuning.map((p) => parsePitch(p)!);
  const groups: FingerGroup[] = [];
  const truth: FrettedNote[][] = [];
  let ms = 0;
  for (const tok of tab.split(/\s+/).filter((t) => t && t !== '|')) {
    if (tok === '-') {
      ms += stepMs;
      continue;
    }
    const ns = tok.split('+').map((x) => {
      const [s, f] = x.split('/').map(Number) as [number, number];
      return { s, f, midi: midis[s - 1]! + f };
    });
    groups.push({ ms, notes: ns.map((n) => ({ midi: n.midi })) });
    truth.push(ns);
    ms += stepMs;
  }
  return { name, tuning: midis, frets: 22, groups, truth };
}

const PASSAGES: Passage[] = [
  written(
    'E minor pentatonic, 12th position',
    STD,
    '6/12 6/15 5/12 5/14 4/12 4/14 3/12 3/14 2/12 2/15 1/12 1/15 | 1/15 1/12 2/15 2/12 3/14 3/12 4/14 4/12 5/14 5/12 6/15 6/12',
    150,
  ),
  written(
    'A minor pentatonic lick, 5th position',
    STD,
    '1/5 1/8 2/5 2/8 1/5 2/8 3/7 3/5 | 4/7 4/5 3/7 2/5 3/5 4/7 5/7 5/5 | 6/8 6/5 5/7 5/5 4/7 4/5 3/7 3/5',
    150,
  ),
  written(
    'Lead line, 7th position',
    STD,
    '3/7 3/9 2/7 2/8 2/10 1/7 1/8 1/10 | 1/12 1/10 1/8 2/10 2/8 2/7 3/9 3/7 | 4/9 4/7 3/9 3/7 2/8 2/10 1/7 -',
    180,
  ),
  written(
    'Power chord riff, standard',
    STD,
    '6/0+5/2+4/2 - 6/3+5/5+4/5 - 6/5+5/7+4/7 - 6/3+5/5+4/5 - | 5/3+4/5+3/5 - 5/5+4/7+3/7 - 6/5+5/7+4/7 - 6/0+5/2+4/2 -',
  ),
  written(
    'Drop C# chug and stabs',
    DROP_CS,
    '6/0 6/0 6/0 6/0+5/0+4/0 6/0 6/0 6/3+5/3+4/3 6/5+5/5+4/5 | 6/0 6/0 6/0 6/0+5/0+4/0 6/0 6/0 6/7+5/7+4/7 6/5+5/5+4/5 | 6/0 6/1 6/0 6/3 6/0 6/5 6/3 6/1',
    140,
  ),
  written(
    'Open chords',
    STD,
    '6/3+5/2+4/0+3/0+2/0+1/3 - 5/3+4/2+3/0+2/1+1/0 - 4/0+3/2+2/3+1/2 - 6/0+5/2+4/2+3/0+2/0+1/0 - | 5/0+4/2+3/2+2/1+1/0 - 5/0+4/2+3/2+2/2+1/0 - 6/0+5/2+4/2+3/1+2/0+1/0 - 5/3+4/2+3/0+2/1+1/0 -',
    300,
  ),
  written(
    'Barre chords',
    STD,
    '6/1+5/3+4/3+3/2+2/1+1/1 - 5/2+4/4+3/4+2/3+1/2 - 6/3+5/5+4/5+3/4+2/3+1/3 - 5/5+4/7+3/7+2/6+1/5 - | 6/5+5/7+4/7+3/5+2/5+1/5 - 5/3+4/5+3/5+2/5+1/3 - 6/8+5/10+4/10+3/9+2/8+1/8 - 5/7+4/9+3/9+2/8+1/7 -',
    300,
  ),
  written(
    'Repeated riff',
    STD,
    '5/5 5/7 4/5 4/7 3/4 4/7 5/7 5/5 | 5/5 5/7 4/5 4/7 3/4 4/7 5/7 5/5 | 5/5 5/7 4/5 4/7 3/4 4/7 5/7 5/5 | 5/5 5/7 4/5 4/7 3/4 4/7 5/7 5/5',
    160,
  ),
  written(
    'Chromatic, one finger per fret',
    STD,
    '6/1 6/2 6/3 6/4 5/1 5/2 5/3 5/4 4/1 4/2 4/3 4/4 3/1 3/2 3/3 3/4 2/1 2/2 2/3 2/4 1/1 1/2 1/3 1/4',
    150,
  ),
  written(
    'Arpeggios, 5th position',
    STD,
    '5/7 4/7 3/5 2/5 1/5 2/5 3/5 4/7 | 6/5 5/7 4/7 3/5 2/5 3/5 4/7 5/7 | 5/8 4/7 3/5 2/5 1/8 2/5 3/5 4/7',
    150,
  ),
];

/** Passages from every valid Song JSON in the repo: one per guitar or bass track. */
function fromSongs(): Passage[] {
  const dirs = ['packages/fixtures/valid', 'apps/desktop/scripts/transcribe-eval/songs'];
  const out: Passage[] = [];
  for (const d of dirs) {
    for (const f of readdirSync(join(root, d)).filter((x) => x.endsWith('.json'))) {
      const song = JSON.parse(readFileSync(join(root, d, f), 'utf8')) as Song;
      if (!validate(song).ok) continue;
      const ex = expand(song);
      for (const t of song.tracks) {
        if (t.kind !== 'guitar' && t.kind !== 'bass') continue;
        const capo = t.capo ?? 0;
        const tuning = (t.tuning ?? (t.kind === 'bass' ? ['G2', 'D2', 'A1', 'E1'] : STD)).map((p) => parsePitch(p)! + capo);
        const groups: FingerGroup[] = [];
        const truth: FrettedNote[][] = [];
        let sec = 0;
        for (const bar of ex.bars) {
          let u = 0;
          for (const b of bar.tracks[t.id]?.beats ?? []) {
            const ns = (b.notes ?? []).filter((n) => !n.tie && typeof n.f === 'number') as { s: number; f: number }[];
            const pitched = ns.map((n) => ({ s: n.s, f: n.f, midi: tuning[n.s - 1]! + n.f }));
            // Unisons on two strings can't be told apart by pitch: skip those groups.
            if (pitched.length && new Set(pitched.map((n) => n.midi)).size === pitched.length) {
              groups.push({ ms: (sec + unitsToSeconds(u, bar.tempo)) * 1000, notes: pitched.map((n) => ({ midi: n.midi })) });
              truth.push(pitched);
            }
            u += b.units;
          }
          sec += unitsToSeconds(bar.units, bar.tempo);
        }
        if (groups.length) out.push({ name: `${f.replace(/\.json$/, '')}:${t.id}`, tuning, frets: (t.frets ?? 24) - capo, groups, truth });
      }
    }
  }
  return out;
}

interface Score {
  notes: number;
  right: number;
  /** Groups whose fretted span is over 5 frets. */
  wide: number;
  /** Moves of the hand by more than 4 frets within 300 ms. */
  jumps: number;
  /** Repeats of a 4-group pitch pattern fingered unlike its first occurrence. */
  riffMiss: number;
  riffs: number;
}

const key = (ns: { midi: number }[]) =>
  ns
    .map((n) => n.midi)
    .sort((a, b) => a - b)
    .join(',');
const fing = (ns: FrettedNote[]) =>
  ns
    .map((n) => `${n.s}/${n.f}`)
    .sort()
    .join(' ');
const pos = (ns: FrettedNote[]) => {
  const f = ns.filter((n) => n.f > 0).map((n) => n.f);
  return f.length ? f.reduce((a, b) => a + b, 0) / f.length : null;
};

function score(p: Passage, got: FrettedNote[][]): Score {
  const s: Score = { notes: 0, right: 0, wide: 0, jumps: 0, riffMiss: 0, riffs: 0 };
  let prev: { pos: number; ms: number } | null = null;
  got.forEach((g, i) => {
    const t = p.truth[i]!;
    s.notes += t.length;
    for (const n of t) if (g.some((m) => m.s === n.s && m.f === n.f)) s.right++;
    const fr = g.filter((n) => n.f > 0).map((n) => n.f);
    if (fr.length && Math.max(...fr) - Math.min(...fr) > 5) s.wide++;
    const ps = pos(g);
    if (ps !== null) {
      if (prev && Math.abs(ps - prev.pos) > 4 && p.groups[i]!.ms - prev.ms < 300) s.jumps++;
      prev = { pos: ps, ms: p.groups[i]!.ms };
    }
  });
  // Riff consistency: each 4-group pitch pattern, every later occurrence vs. the first.
  const L = 4;
  const first = new Map<string, number>();
  for (let i = 0; i + L <= got.length; i++) {
    const k = p.groups
      .slice(i, i + L)
      .map((g) => key(g.notes))
      .join('|');
    const j = first.get(k);
    if (j === undefined) {
      first.set(k, i);
      continue;
    }
    if (j + L > i) continue; // overlapping repeat (a trill or a held pattern)
    s.riffs++;
    const same = got.slice(i, i + L).every((g, d) => fing(g) === fing(got[j + d]!));
    if (!same) s.riffMiss++;
  }
  return s;
}

const all = [...PASSAGES, ...fromSongs()];
const tot: Score = { notes: 0, right: 0, wide: 0, jumps: 0, riffMiss: 0, riffs: 0 };
const pct = (a: number, b: number) => (b ? ((100 * a) / b).toFixed(1) : 'n/a').padStart(6);
console.log(`${'passage'.padEnd(44)} notes  acc%  wide jumps riffs(diff)`);
for (const p of all) {
  const got = assignFingering(p.groups, p.tuning, { frets: p.frets, weights });
  const s = score(p, got);
  for (const k of Object.keys(tot) as (keyof Score)[]) tot[k] += s[k];
  console.log(
    `${p.name.slice(0, 44).padEnd(44)} ${String(s.notes).padStart(5)} ${pct(s.right, s.notes)} ${String(s.wide).padStart(4)} ${String(s.jumps).padStart(5)} ${String(s.riffs).padStart(5)}(${s.riffMiss})`,
  );
  if (verbose && s.right < s.notes)
    got.forEach((g, i) => {
      if (fing(g) !== fing(p.truth[i]!)) console.log(`    #${i}: got ${fing(g)}  tab ${fing(p.truth[i]!)}`);
    });
}
const hand = PASSAGES.reduce((a, p) => a + p.truth.flat().length, 0);
console.log('');
console.log(
  `${'ALL'.padEnd(44)} ${String(tot.notes).padStart(5)} ${pct(tot.right, tot.notes)} ${String(tot.wide).padStart(4)} ${String(tot.jumps).padStart(5)} ${String(tot.riffs).padStart(5)}(${tot.riffMiss})`,
);
let hr = 0;
for (const p of PASSAGES) hr += score(p, assignFingering(p.groups, p.tuning, { frets: p.frets, weights })).right;
console.log(`${'hand-written passages only'.padEnd(44)} ${String(hand).padStart(5)} ${pct(hr, hand)}`);
