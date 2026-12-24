// Key and scale per section (docs/21, H1).
//
// Inference: a duration-weighted pitch-class histogram of every pitched track, correlated with
// the Krumhansl–Kessler major and minor key profiles. A diatonic harmony line needs only the
// seven notes, not the tonic (C major and A minor give the same 3rds), so two confidences are
// reported: one for the scale and one for the tonic. A minor key whose music plays the raised
// 7th more than the flat 7th gets the harmonic minor scale.
//
// Explicit keys win: `sections[].key`, then `song.key`. The inference is still returned next to
// them so a UI can show a disagreement.

import { expand, type Expanded } from '../expand.ts';
import type { Song } from '../schema.ts';
import { beatUnits, UNITS_PER_QUARTER } from '../timing.ts';
import { parsePitch } from '../tuning.ts';
import { isPitched, trackPitches, type SoundingBeat } from './pitches.ts';

export const MODES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  'harmonic minor': [0, 2, 3, 5, 7, 8, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
} as const;

export type Mode = keyof typeof MODES;

export interface Key {
  /** Pitch class of the tonic, 0 = C. */
  tonic: number;
  mode: Mode;
}

const LETTER: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const MAJOR_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MINOR_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];

const MODE_WORDS: Record<string, Mode> = {
  '': 'major',
  maj: 'major',
  major: 'major',
  ionian: 'major',
  m: 'minor',
  min: 'minor',
  minor: 'minor',
  aeolian: 'minor',
  '-': 'minor',
  'harmonic minor': 'harmonic minor',
  'minor harmonic': 'harmonic minor',
  'harm minor': 'harmonic minor',
  'harm. minor': 'harmonic minor',
  'm harm': 'harmonic minor',
  'm harmonic': 'harmonic minor',
  hm: 'harmonic minor',
  dorian: 'dorian',
  dor: 'dorian',
  phrygian: 'phrygian',
  phr: 'phrygian',
  lydian: 'lydian',
  lyd: 'lydian',
  mixolydian: 'mixolydian',
  mix: 'mixolydian',
  locrian: 'locrian',
  loc: 'locrian',
};

/**
 * "C#m", "Bb", "F# minor", "E dorian", "A harmonic minor" → a key. Case-insensitive except that
 * a lone "M" means major and "m" minor. Null when it isn't a key this understands.
 */
export function parseKey(text: string): Key | null {
  const m = /^\s*([A-Ga-g])([#b♯♭]?)\s*(.*?)\s*$/.exec(text);
  if (!m) return null;
  const acc = m[2] === '#' || m[2] === '♯' ? 1 : m[2] === 'b' || m[2] === '♭' ? -1 : 0;
  const tonic = (LETTER[m[1]!.toUpperCase()]! + acc + 12) % 12;
  const rest = m[3]!;
  if (rest === 'M') return { tonic, mode: 'major' };
  const mode = MODE_WORDS[rest.toLowerCase().replace(/\s+/g, ' ')];
  return mode ? { tonic, mode } : null;
}

/** A key as text that `parseKey` reads back: "E", "C#m", "A harmonic minor", "D dorian". */
export function keyName(key: Key): string {
  if (key.mode === 'major') return MAJOR_NAMES[key.tonic]!;
  if (key.mode === 'minor') return `${MINOR_NAMES[key.tonic]}m`;
  const names = key.mode === 'harmonic minor' ? MINOR_NAMES : MAJOR_NAMES;
  return `${names[key.tonic]} ${key.mode}`;
}

/** The key's seven pitch classes, from the tonic up. */
export const scaleOf = (key: Key): number[] => MODES[key.mode].map((i) => (key.tonic + i) % 12);

/** Name of a pitch class spelled for a key: flats in flat keys, sharps otherwise. */
export function spellPitchClass(pc: number, key?: Key): string {
  const flats = key ? usesFlats(key) : false;
  return (
    flats
      ? ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
      : ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
  )[((pc % 12) + 12) % 12]!;
}

/** True for keys whose signature has flats (F, Bb, …; Dm, Gm, …; modes by their parent major). */
function usesFlats(key: Key): boolean {
  // Parent major: the major scale holding the same notes (harmonic minor: its natural minor).
  const offset: Record<Mode, number> = {
    major: 0,
    minor: 3,
    'harmonic minor': 3,
    dorian: 10,
    phrygian: 8,
    lydian: 7,
    mixolydian: 5,
    locrian: 1,
  };
  const parent = (key.tonic + offset[key.mode]) % 12;
  return [5, 10, 3, 8, 1].includes(parent); // F Bb Eb Ab Db (Gb/F# spelled with sharps)
}

// ── Inference ───────────────────────────────────────────────────────────────────────────────

/** Krumhansl–Kessler probe-tone profiles, tonic first. */
const KK_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KK_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

/** Pitch-class weights in quarter notes. `bass` counts each bar's lowest downbeat note. */
export interface Histogram {
  pcs: number[];
  bass: number[];
  /** Pitch class of the first bar's lowest downbeat note: songs and sections tend to start on the tonic. */
  first: number | null;
  /** Pitch class of the lowest note of the last beat that sounds: songs and sections tend to end on the tonic. */
  last: number | null;
  /** Total of `pcs`, quarters. */
  total: number;
}

export const emptyHistogram = (): Histogram => ({
  pcs: new Array(12).fill(0),
  bass: new Array(12).fill(0),
  first: null,
  last: null,
  total: 0,
});

const SHORT = UNITS_PER_QUARTER / 8; // a 32nd note
const LONG = UNITS_PER_QUARTER * 2; // a half note

/** Weight of a note: its length in quarters, capped at a half note so one held note can't decide the key; 32nds and shorter count half. */
export function noteWeight(units: number): number {
  const w = Math.min(units, LONG) / UNITS_PER_QUARTER;
  return units <= SHORT ? w / 2 : w;
}

/** Add beats to a histogram. Tied notes add their length to the note they continue. */
export function addToHistogram(h: Histogram, beats: Pick<SoundingBeat, 'units' | 'notes'>[]): void {
  for (const b of beats) {
    const w = noteWeight(b.units);
    for (const n of b.notes) {
      h.pcs[n.midi % 12]! += w;
      h.total += w;
    }
  }
}

export interface KeyEstimate {
  key: Key;
  name: string;
  /** The seven pitch classes to harmonize with (harmonic minor when the raised 7th is played). */
  scale: number[];
  /** 0–1: how sure the seven notes are right. This is what a harmony line needs. */
  scaleConfidence: number;
  /** 0–1: how sure the tonic is, i.e. this key rather than its relative major or minor. */
  confidence: number;
  /** Pearson correlation with the key profile, −1–1. */
  score: number;
}

const corr = (a: number[], b: number[]): number => {
  const n = a.length;
  const ma = a.reduce((s, x) => s + x, 0) / n;
  const mb = b.reduce((s, x) => s + x, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i]! - ma) * (b[i]! - mb);
    da += (a[i]! - ma) ** 2;
    db += (b[i]! - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
};

const rotate = (profile: number[], tonic: number): number[] => profile.map((_, i) => profile[(i - tonic + 12) % 12]!);

const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));

/** Penalty per share of the notes that fall outside a key's scale. */
const OUTSIDE = 0.5;

/** Major/minor key scores for a histogram: 24 entries, tonic 0–11 major then minor. */
export function keyScores(h: Histogram): { key: Key; score: number }[] {
  const out: { key: Key; score: number }[] = [];
  const bassTotal = h.bass.reduce((s, x) => s + x, 0);
  for (const mode of ['major', 'minor'] as const) {
    for (let tonic = 0; tonic < 12; tonic++) {
      let score = corr(h.pcs, rotate(mode === 'major' ? KK_MAJOR : KK_MINOR, tonic));
      // Notes outside the scale count against it (a minor key may raise its 7th): the profiles
      // alone let a key win that contradicts a note played often.
      if (h.total) {
        const inKey = new Set(MODES[mode].map((i) => (tonic + i) % 12));
        if (mode === 'minor') inKey.add((tonic + 11) % 12);
        score -= OUTSIDE * (h.pcs.reduce((s, w, pc) => (inKey.has(pc) ? s : s + w), 0) / h.total);
      }
      // The bass on the downbeat points at the tonic: it tells relative major and minor apart.
      if (bassTotal) score += 0.15 * (h.bass[tonic]! / bassTotal);
      if (h.first === tonic) score += 0.15;
      if (h.last === tonic) score += 0.2;
      out.push({ key: { tonic, mode }, score });
    }
  }
  return out;
}

const sameScale = (a: Key, b: Key): boolean => {
  const sa = new Set(scaleOf(a));
  return scaleOf(b).every((x) => sa.has(x));
};

/** Harmonic minor when the raised 7th sounds at least as much as the flat 7th. */
export function refineScale(key: Key, h: Histogram): Key {
  if (key.mode !== 'minor') return key;
  const raised = h.pcs[(key.tonic + 11) % 12]!;
  const flat = h.pcs[(key.tonic + 10) % 12]!;
  return raised > 0 && raised >= flat && raised >= 0.02 * h.total ? { ...key, mode: 'harmonic minor' } : key;
}

/**
 * Dorian or Mixolydian when the notes say so (inferred keys only; a key the song names is kept):
 * a minor key whose raised 6th sounds more than its flat 6th is Dorian, a major key whose flat
 * 7th sounds more than its natural 7th is Mixolydian. The tonic stays; only the scale changes.
 */
export function refineMode(key: Key, h: Histogram): Key {
  const at = (i: number) => h.pcs[(key.tonic + i) % 12]!;
  const enough = (w: number) => w > 0 && w >= 0.02 * h.total;
  if (key.mode === 'minor' && enough(at(9)) && at(9) > at(8)) return { ...key, mode: 'dorian' };
  if (key.mode === 'major' && enough(at(10)) && at(10) > at(11)) return { ...key, mode: 'mixolydian' };
  return key;
}

/** Quarters of music it takes to trust a key fully (four bars of 4/4 in every voice). */
const ENOUGH = 16;

/**
 * The most likely key for a histogram, or null when it has no notes. `prefer` gets a small
 * bonus, so a section only leaves the song's key when its own notes clearly say so.
 */
export function estimateKey(h: Histogram, prefer?: Key): KeyEstimate | null {
  if (h.total <= 0) return null;
  const scores = keyScores(h);
  if (prefer) {
    for (const s of scores) {
      if (s.key.tonic === prefer.tonic && s.key.mode === prefer.mode) s.score += 0.08;
      else if (sameScale(s.key, prefer)) s.score += 0.02;
    }
  }
  scores.sort((a, b) => b.score - a.score);
  const best = scores[0]!;
  const otherScale = scores.find((s) => !sameScale(s.key, best.key))!;
  const relative = scores.find((s) => s !== best && sameScale(s.key, best.key))!;
  const amount = clamp01(h.total / ENOUGH);
  const fit = clamp01(best.score / 0.5);
  const key = refineMode(refineScale(best.key, h), h);
  // Notes the chosen scale leaves out (chromatic riffs) make any seven-note reading shaky.
  const scale = new Set(scaleOf(key));
  const outside = h.pcs.reduce((s, w, pc) => (scale.has(pc) ? s : s + w), 0) / h.total;
  const scaleConfidence = clamp01(((best.score - otherScale.score) / 0.15) * fit * amount * (1 - 2 * outside));
  // Starting on one tonic and ending on its relative (an Em intro, a chorus that ends on G) is a
  // fair reading either way.
  const split = h.first !== null && h.last !== null && h.first !== h.last && [h.first, h.last].includes(relative.key.tonic);
  const confidence = Math.min(scaleConfidence, clamp01((best.score - relative.score) / 0.12), split ? 0.5 : 1);
  return { key, name: keyName(key), scale: scaleOf(key), scaleConfidence, confidence, score: best.score };
}

// ── Per section ─────────────────────────────────────────────────────────────────────────────

export interface SectionKey {
  sectionId: string;
  sectionName: string;
  /** The key to use: the section's own, else the song's, else the inferred one. Null: no notes and no key. */
  key: Key | null;
  name: string | null;
  /** The seven pitch classes to harmonize with. */
  scale: number[] | null;
  source: 'section' | 'song' | 'inferred' | 'none';
  /** What the notes say, whatever the source. Null when the section has no pitched notes. */
  inferred: KeyEstimate | null;
}

export interface KeyAnalysis {
  /** The song-wide key: `song.key` when it parses, else inferred from every section. */
  song: { key: Key | null; name: string | null; source: 'song' | 'inferred' | 'none'; inferred: KeyEstimate | null };
  /** One per section that the arrangement plays, in `song.sections` order. */
  sections: SectionKey[];
}

export interface HarmonyOptions {
  /** Tracks to listen to (default: every guitar, bass and keys track). */
  tracks?: string[];
  /** A written-order timeline from `expand`, to share between analyses. */
  expanded?: Expanded;
}

/** Histograms of the whole song and of each section, from the chosen tracks. */
export function histograms(song: Song, options: HarmonyOptions = {}): { song: Histogram; sections: Map<string, Histogram> } {
  const timeline = options.expanded ?? expand(song, { unrollRepeats: false });
  const ids = song.tracks.filter((t) => isPitched(t) && (!options.tracks || options.tracks.includes(t.id))).map((t) => t.id);
  const whole = emptyHistogram();
  const sections = new Map<string, Histogram>();
  const of = (id: string) => {
    let h = sections.get(id);
    if (!h) sections.set(id, (h = emptyHistogram()));
    return h;
  };
  const lowestOnDownbeat = new Map<number, number>();
  // The last beat that sounds, song-wide and per section: [start, lowest MIDI].
  const lastOf = new Map<string, [number, number]>();
  const noteLast = (key: string, start: number, lo: number) => {
    const prev = lastOf.get(key);
    if (!prev || start > prev[0] || (start === prev[0] && lo < prev[1])) lastOf.set(key, [start, lo]);
  };
  for (const id of ids) {
    const beats = trackPitches(song, id, { expanded: timeline });
    for (const b of beats) {
      const low = Math.min(...b.notes.map((n) => n.midi));
      noteLast('', b.start, low);
      noteLast(`s:${b.sectionId}`, b.start, low);
      addToHistogram(whole, [b]);
      addToHistogram(of(b.sectionId), [b]);
      if (b.tick === 0) {
        const lo = Math.min(...b.notes.map((n) => n.midi));
        const prev = lowestOnDownbeat.get(b.bar);
        if (prev === undefined || lo < prev) lowestOnDownbeat.set(b.bar, lo);
      }
    }
  }
  for (const [bar, midi] of [...lowestOnDownbeat].sort((a, b) => a[0] - b[0])) {
    const h = of(timeline.bars[bar]!.sectionId);
    whole.bass[midi % 12]! += 1;
    h.bass[midi % 12]! += 1;
    whole.first ??= midi % 12;
    h.first ??= midi % 12;
  }
  for (const [key, [, midi]] of lastOf) {
    if (key === '') whole.last = midi % 12;
    else of(key.slice(2)).last = midi % 12;
  }
  return { song: whole, sections };
}

/**
 * The whole song's histogram, the same as `histograms(song).song`, read straight from the authored
 * beats. A song list asks for every song's key, and this takes a tenth of the time.
 */
export function songHistogram(song: Song): Histogram {
  const h = emptyHistogram();
  let lastStart = -1;
  let lastLow = 0;
  const tracks = song.tracks.filter(isPitched).map((t) => ({ id: t.id, open: (t.tuning ?? []).map(parsePitch), capo: t.capo ?? 0, t }));
  for (const bar of expand(song, { unrollRepeats: false, beats: false }).bars) {
    const content = song.sections[bar.sectionIndex]!.bars[bar.sectionBar]!.tracks ?? {};
    let downbeat = Infinity;
    for (const { id, open, capo, t } of tracks) {
      const entry = Object.hasOwn(content, id) ? content[id] : undefined;
      const pattern = entry?.pattern;
      const beats = !pattern
        ? entry?.beats
        : !entry.beats && Object.hasOwn(song.patterns ?? {}, pattern)
          ? song.patterns![pattern]!.beats
          : undefined;
      let at = 0;
      for (const b of beats ?? []) {
        const units = beatUnits(b);
        const times = b.times ?? 1;
        const w = noteWeight(units) * times;
        let low = Infinity;
        const add = (midi: number) => {
          h.pcs[midi % 12]! += w;
          h.total += w;
          if (midi < low) low = midi;
        };
        if (!b.rest && t.kind === 'keys')
          for (const p of b.pitches ?? []) {
            const midi = parsePitch(p);
            if (midi !== null) add(midi);
          }
        else if (!b.rest)
          for (const n of b.notes ?? []) {
            const string = open[n.s - 1];
            if (typeof n.f === 'number' && string !== undefined && string !== null) add(string + capo + n.f);
          }
        if (low < Infinity) {
          if (at === 0) downbeat = Math.min(downbeat, low);
          const start = bar.startUnits + at + units * (times - 1);
          if (start > lastStart || (start === lastStart && low < lastLow)) [lastStart, lastLow] = [start, low];
        }
        at += units * times;
      }
    }
    if (downbeat < Infinity) {
      h.bass[downbeat % 12]! += 1;
      h.first ??= downbeat % 12;
    }
  }
  if (lastStart >= 0) h.last = lastLow % 12;
  return h;
}

/** From here up the finder's `confidence` counts as sure. */
const SURE = 0.9;

/**
 * The key a histogram gives when there is no real doubt, as "Am" or "D", else null. Sure means the
 * confidence is at least 0.9 (the runner-up and the relative key are far behind, and there are enough
 * notes) and the music both starts and ends on the key's tonic. The confidence alone isn't enough: a
 * piece that rests on another chord can score full marks for that chord's key (harmony-corpus.test.ts).
 * Only major or minor is claimed: which mode (Dorian, harmonic minor) hangs on a few notes.
 */
export function sureKey(h: Histogram): string | null {
  const k = estimateKey(h);
  if (!k || k.confidence < SURE || h.first !== k.key.tonic || h.last !== k.key.tonic) return null;
  return keyName({ tonic: k.key.tonic, mode: MODES[k.key.mode][2] === 4 ? 'major' : 'minor' });
}

/** Key and scale of the song and of each section (docs/21 "What it needs beforehand"). */
export function analyzeKeys(song: Song, options: HarmonyOptions = {}): KeyAnalysis {
  const timeline = options.expanded ?? expand(song, { unrollRepeats: false });
  const h = histograms(song, { ...options, expanded: timeline });
  const songInferred = estimateKey(h.song);
  const songExplicit = song.key ? parseKey(song.key) : null;
  const songKey = songExplicit ? refineScale(songExplicit, h.song) : (songInferred?.key ?? null);
  const played = new Set(timeline.bars.map((b) => b.sectionId));
  const sections: SectionKey[] = [];
  for (const sec of song.sections) {
    if (!played.has(sec.id)) continue;
    const hs = h.sections.get(sec.id) ?? emptyHistogram();
    const inferred = estimateKey(hs, songKey ?? undefined);
    const own = sec.key ? parseKey(sec.key) : null;
    let key: Key | null;
    let source: SectionKey['source'];
    if (own) [key, source] = [refineScale(own, hs), 'section'];
    else if (songExplicit) [key, source] = [refineScale(songExplicit, hs), 'song'];
    else if (inferred && inferred.scaleConfidence >= 0.2) [key, source] = [inferred.key, 'inferred'];
    // Too little to go on in this section alone: fall back to the whole song's notes.
    else if (songKey) [key, source] = [refineScale(songKey, hs), 'inferred'];
    else [key, source] = [null, 'none'];
    sections.push({
      sectionId: sec.id,
      sectionName: sec.name,
      key,
      name: key ? keyName(key) : null,
      scale: key ? scaleOf(key) : null,
      source,
      inferred,
    });
  }
  return {
    song: {
      key: songKey,
      name: songKey ? keyName(songKey) : null,
      source: songExplicit ? 'song' : songKey ? 'inferred' : 'none',
      inferred: songInferred,
    },
    sections,
  };
}
