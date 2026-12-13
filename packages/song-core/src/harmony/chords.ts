// Chords per bar or half bar (docs/21, H1).
//
// Chord labels in the song win: a label holds from its beat until the next label, within its
// section. Elsewhere the notes of every pitched track in each half bar are scored against chord
// templates (weighted by length, beat strength and the bass note, with a small bonus for chords
// in the section's key), and a Viterbi pass picks the sequence that fits best with the fewest
// changes. A half bar that only has one single-note line (a riff on a pedal note) comes back
// with a low confidence, because the harmony there is implied, not played.

import { chordMismatch, parseChordSymbol } from '../chords.ts';
import { expand, type ExpandedBar } from '../expand.ts';
import type { Song } from '../schema.ts';
import { UNITS_PER_QUARTER, UNITS_PER_TICK } from '../timing.ts';
import { analyzeKeys, parseKey, spellPitchClass, type HarmonyOptions, type KeyAnalysis } from './key.ts';
import { isPitched, soundingNotes, trackPitches } from './pitches.ts';

export type ChordQuality = 'major' | 'minor' | 'power' | 'dim' | 'aug' | 'sus2' | 'sus4' | '7' | 'm7' | 'maj7' | 'dim7' | 'm7b5';

interface Template {
  quality: ChordQuality;
  tones: number[];
  suffix: string;
  /** Plain triads win ties. */
  prior: number;
}

const TEMPLATES: Template[] = [
  { quality: 'major', tones: [0, 4, 7], suffix: '', prior: 0 },
  { quality: 'minor', tones: [0, 3, 7], suffix: 'm', prior: 0 },
  { quality: 'power', tones: [0, 7], suffix: '5', prior: 0 },
  { quality: 'dim', tones: [0, 3, 6], suffix: 'dim', prior: -0.05 },
  { quality: 'aug', tones: [0, 4, 8], suffix: 'aug', prior: -0.08 },
  { quality: 'sus2', tones: [0, 2, 7], suffix: 'sus2', prior: -0.05 },
  { quality: 'sus4', tones: [0, 5, 7], suffix: 'sus4', prior: -0.05 },
  { quality: '7', tones: [0, 4, 7, 10], suffix: '7', prior: -0.06 },
  { quality: 'm7', tones: [0, 3, 7, 10], suffix: 'm7', prior: -0.06 },
  { quality: 'maj7', tones: [0, 4, 7, 11], suffix: 'maj7', prior: -0.08 },
];

const TONES: Record<ChordQuality, number[]> = {
  ...(Object.fromEntries(TEMPLATES.map((t) => [t.quality, t.tones])) as Record<ChordQuality, number[]>),
  dim7: [0, 3, 6, 9],
  m7b5: [0, 3, 6, 10],
};

export interface ChordSpan {
  /** 0-based bar in written order (as `expand(song, { unrollRepeats: false })`). */
  bar: number;
  sectionId: string;
  /** JSON pointer of the authored bar. */
  barPath: string;
  /** Start within the bar and length, ticks. */
  tick: number;
  ticks: number;
  /** Start from the top of the timeline and length, units. */
  start: number;
  units: number;
  /** "Am", "E5", "G7"; null for no chord (rests, or a label like "N.C."). */
  symbol: string | null;
  /** Pitch class of the root. */
  root: number | null;
  quality: ChordQuality | null;
  /** Pitch classes of the chord, root first. Empty when there is no chord. */
  tones: number[];
  /** 0–1. Labels are 1. */
  confidence: number;
  source: 'label' | 'inferred' | 'none';
}

export interface ChordOptions extends HarmonyOptions {
  /** Keys per section, to prefer chords in the key (computed when absent). */
  keys?: KeyAnalysis;
}

/** Pitch classes of a chord label, or null when it isn't one (N.C., Roman numerals, …). */
export function labelChord(symbol: string): { root: number; quality: ChordQuality; tones: number[] } | null {
  const sym = parseChordSymbol(symbol);
  if (!sym) return null;
  const q = /^([A-G][#b]?)([^/]*)/.exec(symbol.trim())?.[2] ?? '';
  let quality: ChordQuality;
  if (/^m7b5|^ø/.test(q)) quality = 'm7b5';
  else if (sym.quality === 'power') quality = 'power';
  else if (sym.quality === 'aug') quality = 'aug';
  else if (sym.quality === 'sus') quality = /sus2/.test(q) ? 'sus2' : 'sus4';
  else if (sym.quality === 'dim') quality = /m7b5|ø/.test(q) ? 'm7b5' : /7/.test(q) ? 'dim7' : 'dim';
  else if (sym.quality === 'minor') quality = /7|9|11|13/.test(q) && !/maj7|M7/.test(q) ? 'm7' : 'minor';
  else if (/maj7|M7|Δ/.test(q)) quality = 'maj7';
  else if (/^(7|9|11|13)/.test(q)) quality = '7';
  else quality = 'major';
  const tones = TONES[quality].map((i) => (sym.root + i) % 12);
  return { root: sym.root, quality, tones };
}

interface Window {
  bar: ExpandedBar;
  /** Units from the top of the timeline. */
  start: number;
  units: number;
  /** Pitch-class weight. */
  pcs: number[];
  /** Bass pitch-class weight. */
  bass: number[];
  total: number;
  /** Notes that sound together, or two tracks: the chord is played, not implied. */
  chordal: boolean;
  label?: { symbol: string | null; root: number | null; quality: ChordQuality | null; tones: number[] };
  /** Notes that can be the bass: [start, end, midi]. */
  low: [number, number, number][];
}

/** Weight for a note starting `at` units into a bar: downbeat > half bar > beat > offbeat. */
function strength(at: number, bar: ExpandedBar): number {
  if (at === 0) return 2;
  const beat = (UNITS_PER_QUARTER * 4) / bar.timeSignature[1]!;
  if (bar.timeSignature[0]! % 2 === 0 && at === bar.units / 2) return 1.5;
  return at % beat === 0 ? 1.2 : 1;
}

/** Half bars when the bar is at least three quarters long and has an even number of beats, else the whole bar. */
function windowsOf(bar: ExpandedBar): [number, number][] {
  const halves = bar.timeSignature[0]! % 2 === 0 && bar.units >= 3 * UNITS_PER_QUARTER;
  return halves
    ? [
        [bar.startUnits, bar.units / 2],
        [bar.startUnits + bar.units / 2, bar.units / 2],
      ]
    : [[bar.startUnits, bar.units]];
}

interface Candidate {
  root: number | null;
  t: Template | null;
  score: number;
}

const BEAM = 8;
const CHANGE_AT_BAR = 0.1;
const CHANGE_IN_BAR = 0.2;

function candidates(w: Window, scale: number[] | null): Candidate[] {
  if (w.total <= 0) return [{ root: null, t: null, score: 0 }];
  const p = w.pcs.map((x) => x / w.total);
  const bassTotal = w.bass.reduce((s, x) => s + x, 0);
  const inScale = scale ? new Set(scale) : null;
  const out: Candidate[] = [];
  for (let root = 0; root < 12; root++) {
    for (const t of TEMPLATES) {
      const tones = t.tones.map((i) => (root + i) % 12);
      let inside = 0;
      for (const x of tones) inside += p[x]!;
      let score = inside - 0.7 * (1 - inside) + t.prior;
      // A missing tone: the third is what names the chord, the fifth is often left out. A 7th
      // has to be more than a passing note in the melody (a fifth of the weight) to make a 7th chord.
      t.tones.forEach((iv, k) => {
        const w = p[tones[k]!]!;
        if (iv >= 10) {
          if (w < 0.2) score -= 0.15;
        } else if (w < 0.02) score -= iv === 7 ? 0.08 : iv === 0 ? 0.25 : 0.15;
      });
      if (bassTotal) score += 0.25 * (w.bass[root]! / bassTotal);
      if (inScale) score += tones.every((x) => inScale.has(x)) ? 0.06 : -0.04;
      out.push({ root, t, score });
    }
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, BEAM);
}

const same = (a: Candidate, b: Candidate): boolean => a.root === b.root && a.t?.quality === b.t?.quality;

/** Chords per bar or half bar for the whole song, in written order. */
export function analyzeChords(song: Song, options: ChordOptions = {}): ChordSpan[] {
  const timeline = options.expanded ?? expand(song, { unrollRepeats: false });
  const keys = options.keys ?? analyzeKeys(song, { ...options, expanded: timeline });
  const keyOf = new Map(keys.sections.map((s) => [s.sectionId, s]));
  const tracks = song.tracks.filter((t) => isPitched(t) && (!options.tracks || options.tracks.includes(t.id)));

  // 1. Windows.
  const windows: Window[] = [];
  for (const bar of timeline.bars) {
    for (const [start, units] of windowsOf(bar)) {
      windows.push({ bar, start, units, pcs: new Array(12).fill(0), bass: new Array(12).fill(0), total: 0, chordal: false, low: [] });
    }
  }
  const windowAt = (u: number): number => {
    let lo = 0;
    let hi = windows.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (windows[mid]!.start <= u) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };

  // 2. Notes into windows, by overlap.
  const hasBass = new Set<number>();
  const perTrack = tracks.map((t) => ({ t, beats: trackPitches(song, t.id, { expanded: timeline }) }));
  const tracksIn = windows.map(() => new Set<string>());
  for (const { t, beats } of perTrack) {
    for (const b of beats) {
      if (t.kind === 'bass')
        for (let i = windowAt(b.start); i < windows.length && windows[i]!.start < b.start + b.units; i++) hasBass.add(i);
    }
  }
  for (const { t, beats } of perTrack) {
    for (const b of beats) {
      const end = b.start + b.units;
      const lowest = Math.min(...b.notes.map((n) => n.midi));
      const distinct = new Set(b.notes.map((n) => n.midi % 12)).size;
      for (let i = windowAt(b.start); i < windows.length && windows[i]!.start < end; i++) {
        const w = windows[i]!;
        const overlap = Math.min(end, w.start + w.units) - Math.max(b.start, w.start);
        if (overlap <= 0) continue;
        const onset = b.start >= w.start;
        const weight = (overlap / UNITS_PER_QUARTER) * (onset ? strength(b.start - w.bar.startUnits, w.bar) : 1);
        for (const n of b.notes) {
          w.pcs[n.midi % 12]! += weight;
          w.total += weight;
        }
        if (t.kind === 'bass' || !hasBass.has(i)) w.low.push([Math.max(b.start, w.start), Math.min(end, w.start + w.units), lowest]);
        if (distinct >= 2) w.chordal = true;
        tracksIn[i]!.add(t.id);
      }
    }
  }
  tracksIn.forEach((s, i) => {
    if (s.size >= 2) windows[i]!.chordal = true;
  });
  // The bass is the lowest note sounding at each moment, weighted by how long it sounds.
  for (const w of windows) {
    const cuts = [...new Set(w.low.flatMap(([s, e]) => [s, e]))].sort((a, b) => a - b);
    for (let c = 0; c + 1 < cuts.length; c++) {
      const [s, e] = [cuts[c]!, cuts[c + 1]!];
      let lo = Infinity;
      for (const [ls, le, m] of w.low) if (ls <= s && le >= e && m < lo) lo = m;
      if (lo !== Infinity) w.bass[lo % 12]! += (e - s) / UNITS_PER_QUARTER;
    }
  }

  // 3. Labels: from their beat to the next label, within the section occurrence.
  const labels: { start: number; occurrence: number; symbol: string; capo: number; notes: number[] }[] = [];
  for (const bar of timeline.bars) {
    for (const t of tracks) {
      const tb = bar.tracks[t.id];
      if (!tb) continue;
      let at = 0;
      for (const b of tb.beats) {
        if (b.chord && !labels.some((l) => l.start === bar.startUnits + at)) {
          const notes = soundingNotes(t, b).map((n) => n.midi);
          labels.push({ start: bar.startUnits + at, occurrence: bar.occurrence, symbol: b.chord, capo: t.capo ?? 0, notes });
        }
        at += b.units;
      }
    }
  }
  labels.sort((a, b) => a.start - b.start);
  for (let k = 0; k < labels.length; k++) {
    const l = labels[k]!;
    const next = labels[k + 1];
    let parsed = labelChord(l.symbol);
    let symbol: string | null = parsed ? l.symbol : null;
    // With a capo, a label may name the shape; turn it into the sounding chord.
    if (parsed && l.capo && l.notes.length >= 2) {
      const sym = parseChordSymbol(l.symbol)!;
      const shape = l.notes.map((x) => x - l.capo);
      if (chordMismatch(sym, l.notes) && !chordMismatch(sym, shape)) {
        const root = (parsed.root + l.capo) % 12;
        const rest = l.symbol
          .trim()
          .replace(/^[A-G][#b]?/, '')
          .replace(/\/([A-G][#b]?)$/, (_, b: string) => `/${spellPitchClass(parseKey(b)!.tonic + l.capo)}`);
        symbol = spellPitchClass(root) + rest;
        parsed = { root, quality: parsed.quality, tones: parsed.tones.map((x) => (x + l.capo) % 12) };
      }
    }
    for (let i = windowAt(l.start); i < windows.length; i++) {
      const w = windows[i]!;
      if (w.bar.occurrence !== l.occurrence) break;
      if (next && w.start >= next.start) break;
      // A window gets the label sounding at its middle (or that starts inside it, if earlier).
      if (w.start + w.units <= l.start) continue;
      w.label = parsed
        ? { symbol, root: parsed.root, quality: parsed.quality, tones: parsed.tones }
        : { symbol: null, root: null, quality: null, tones: [] };
    }
  }

  // 4. Viterbi over the windows without labels; labels are fixed points.
  const cands = windows.map((w) => {
    if (w.label) return [];
    const k = keyOf.get(w.bar.sectionId);
    return candidates(w, k?.scale ?? null);
  });
  const best: number[] = new Array(windows.length).fill(0);
  let i = 0;
  while (i < windows.length) {
    if (windows[i]!.label) {
      i++;
      continue;
    }
    let j = i;
    while (j < windows.length && !windows[j]!.label) j++;
    // Run [i, j): plain Viterbi.
    const score: number[][] = [];
    const from: number[][] = [];
    for (let k = i; k < j; k++) {
      const cs = cands[k]!;
      if (k === i) {
        score.push(cs.map((c) => c.score));
        from.push([]);
        continue;
      }
      const prev = cands[k - 1]!;
      const prevScore = score[k - i - 1]!;
      const atBar = windows[k]!.start === windows[k]!.bar.startUnits;
      const row: number[] = [];
      const back: number[] = [];
      for (const c of cs) {
        let bestS = -Infinity;
        let arg = 0;
        prev.forEach((p, pi) => {
          const change = p.t && c.t && !same(p, c) ? (atBar ? CHANGE_AT_BAR : CHANGE_IN_BAR) : 0;
          const s = prevScore[pi]! - change;
          if (s > bestS) [bestS, arg] = [s, pi];
        });
        row.push(bestS + c.score);
        back.push(arg);
      }
      score.push(row);
      from.push(back);
    }
    const last = score[j - i - 1]!;
    let arg = last.indexOf(Math.max(...last));
    for (let k = j - 1; k >= i; k--) {
      best[k] = arg;
      if (k > i) arg = from[k - i]![arg]!;
    }
    i = j;
  }

  // 5. Spans, with half bars of the same chord merged into one.
  const spans: ChordSpan[] = [];
  windows.forEach((w, k) => {
    const key = keyOf.get(w.bar.sectionId)?.key ?? undefined;
    let span: ChordSpan;
    if (w.label) {
      span = base(w, w.label.symbol, w.label.root, w.label.quality, w.label.tones, 1, 'label');
    } else {
      const cs = cands[k]!;
      const c = cs[best[k]!]!;
      if (!c.t || c.root === null) span = base(w, null, null, null, [], 0, 'none');
      else {
        const rival = cs.find((o) => !same(o, c) && !(o.root === c.root && sharesThird(o.t!, c.t!)));
        const margin = rival ? c.score - rival.score : 0.3;
        const fit = Math.max(0, Math.min(1, c.score));
        const amount = Math.min(1, w.total / 1);
        let conf = Math.min(1, margin / 0.25) * fit * amount;
        // One single-note line: the harmony is implied, not played.
        if (!w.chordal) conf = Math.min(conf, 0.4);
        span = base(
          w,
          spellPitchClass(c.root, key) + c.t.suffix,
          c.root,
          c.t.quality,
          c.t.tones.map((x) => (c.root! + x) % 12),
          Math.round(Math.max(0, conf) * 100) / 100,
          'inferred',
        );
      }
    }
    const prev = spans[spans.length - 1];
    if (prev && prev.bar === span.bar && prev.symbol === span.symbol && prev.source === span.source) {
      prev.ticks += span.ticks;
      prev.units += span.units;
      prev.confidence = Math.round(Math.min(1, (prev.confidence + span.confidence) / 2) * 100) / 100;
      if (span.source === 'label') prev.confidence = 1;
    } else spans.push(span);
  });
  return spans;
}

/** A 7th chord and its triad are the same harmony for a rival check: the 7th only adds colour. */
const sharesThird = (a: Template, b: Template): boolean => {
  const third = (t: Template) => (t.tones.includes(4) ? 4 : t.tones.includes(3) ? 3 : 0);
  return third(a) === third(b) && third(a) !== 0;
};

function base(
  w: Window,
  symbol: string | null,
  root: number | null,
  quality: ChordQuality | null,
  tones: number[],
  confidence: number,
  source: ChordSpan['source'],
): ChordSpan {
  return {
    bar: w.bar.index,
    sectionId: w.bar.sectionId,
    barPath: w.bar.barPath,
    tick: (w.start - w.bar.startUnits) / UNITS_PER_TICK,
    ticks: w.units / UNITS_PER_TICK,
    start: w.start,
    units: w.units,
    symbol,
    root,
    quality,
    tones,
    confidence,
    source,
  };
}
