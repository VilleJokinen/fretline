/**
 * Precision filters for transcribed notes (docs/15 phase A2). Basic Pitch on a guitar take finds
 * most of the played notes but also many that weren't played: overtones of a played note (an
 * octave, a 12th, two octaves up), a ringing note picked up again when another string is struck,
 * quiet room noise, and notes guessed from leftover energy with no attack. Each filter here
 * removes one kind (plus the echoes of a delay pedal), and a Sensitivity preset sets how hard they all work.
 */

import type { DecodeOptions, NoteEvent } from './notes.ts';

export type Sensitivity = 'strict' | 'normal' | 'loose';
export const SENSITIVITIES: readonly Sensitivity[] = ['strict', 'normal', 'loose'];

export interface CleanOptions {
  /** Drop notes whose mean activation is below this share of the take's typical strong note (0 = off). */
  minAmpRel: number;
  /** Drop notes whose attack is more than this many dB below the take's loud attacks (Infinity = off). */
  gateDb: number;
  /** Drop notes whose attack is less than this many dB above the take's noise floor (-Infinity = off). */
  floorDb: number;
  /**
   * Drop notes whose sound falls more than this many dB in the 120 ms after the attack: a muted
   * string, a pick or fret noise, not a note (Infinity = off). Palm mutes fall about 6–12 dB.
   */
  maxDecayDb: number;
  /**
   * Overtone ghosts: a note an octave, 12th, two octaves… above a note sounding at the time is
   * dropped when its activation is under this share of that note's (0 = off)…
   */
  harmonicRatio: number;
  /** …and it is shorter than this share of that note (chord notes ring about as long; ghosts fade). */
  harmonicLenRatio: number;
  /**
   * A note on the same pitch as one that ends right where it starts is the same note picked up
   * again (the model sees a new attack on another string) unless its onset is at least this.
   * Merged into the earlier note (0 = off).
   */
  retriggerOnset: number;
  /** Most notes starting together (a chord), loudest kept (0 = off). */
  maxPolyphony: number;
  /**
   * Delay echoes: when the take shows a steady echo time (many quieter repeats of a pitch at the
   * same gap after it), a note repeating an earlier one at that gap (or twice or three times it)
   * whose attack is at least this many dB quieter is dropped (0 or unset = off). Needs levels.
   */
  echoDropDb?: number;
  /**
   * Share of the take's notes that must be quieter repeats at the echo time to call it a delay
   * (default ECHO_MIN_SHARE). A model that hears echoes as clear notes can use a smaller drop
   * with a higher share, so a take's rhythmic repeats aren't taken for a delay.
   */
  echoMinShare?: number;
}

export interface SensitivityPreset {
  decode: DecodeOptions;
  clean: CleanOptions;
}

/**
 * The presets. Normal is tuned on the synthetic eval (scripts/transcribe-eval) for the best F1;
 * Strict trades some quiet notes for fewer extras; Loose is close to raw Basic Pitch.
 */
export const PRESETS: Record<Sensitivity, SensitivityPreset> = {
  strict: {
    decode: { onsetThreshold: 0.7, frameThreshold: 0.3, minNoteMs: 70, melodia: false },
    clean: {
      minAmpRel: 0.5,
      gateDb: 24,
      floorDb: 10,
      maxDecayDb: 15,
      harmonicRatio: 0.9,
      harmonicLenRatio: 1,
      retriggerOnset: 0.85,
      maxPolyphony: 6,
      echoDropDb: 3,
    },
  },
  normal: {
    decode: { onsetThreshold: 0.6, frameThreshold: 0.3, minNoteMs: 58, melodia: false },
    clean: {
      minAmpRel: 0.4,
      gateDb: 30,
      floorDb: 6,
      maxDecayDb: 18,
      harmonicRatio: 0.75,
      harmonicLenRatio: 1,
      retriggerOnset: 0.8,
      maxPolyphony: 6,
      echoDropDb: 4,
    },
  },
  loose: {
    decode: { onsetThreshold: 0.5, frameThreshold: 0.3, minNoteMs: 58, melodia: false },
    clean: {
      minAmpRel: 0,
      gateDb: Infinity,
      floorDb: -Infinity,
      maxDecayDb: Infinity,
      harmonicRatio: 0.6,
      harmonicLenRatio: 1,
      retriggerOnset: 0.7,
      maxPolyphony: 6,
      echoDropDb: 6,
    },
  },
};

/** A note with its attack level, dBFS (the loudest short frame around its start), and how far it falls. */
export interface LeveledNote extends NoteEvent {
  levelDb?: number;
  /** Attack level minus the level 120 ms later, dB. */
  decayDb?: number;
  /** Matches a note of the source tab: no filter removes it. */
  guided?: boolean;
  /** The source tab's string for it (1 = highest). */
  s?: number;
}

export interface TakeLevels {
  /** RMS level per frame, dBFS. */
  db: Float32Array;
  /** Frame hop, ms. */
  hopMs: number;
  /** The take's loud attacks (95th percentile of frame levels), dBFS. */
  loudDb: number;
  /** The take's noise floor (5th percentile of frame levels), dBFS. */
  floorDb: number;
}

const LEVEL_HOP_MS = 10;
const LEVEL_FRAME_MS = 20;
const SILENT_DB = -120;

function quantile(sorted: ArrayLike<number>, q: number): number {
  if (!sorted.length) return SILENT_DB;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))]!;
}

/** Short-term RMS levels of a take, with its loud level and noise floor. */
export function takeLevels(samples: Float32Array, rate: number): TakeLevels {
  const hop = Math.max(1, Math.round((LEVEL_HOP_MS / 1000) * rate));
  const len = Math.max(1, Math.round((LEVEL_FRAME_MS / 1000) * rate));
  const n = Math.max(0, Math.floor((samples.length - len) / hop) + 1);
  const db = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    let s = 0;
    for (let i = f * hop; i < f * hop + len; i++) s += samples[i]! * samples[i]!;
    db[f] = s > 0 ? Math.max(SILENT_DB, 10 * Math.log10(s / len)) : SILENT_DB;
  }
  const sorted = Float32Array.from(db).sort();
  return { db, hopMs: (hop / rate) * 1000, loudDb: quantile(sorted, 0.95), floorDb: quantile(sorted, 0.05) };
}

/** The loudest frame from 10 ms before to 60 ms after `ms`, dBFS. */
export function attackDb(levels: TakeLevels, ms: number): number {
  const from = Math.max(0, Math.floor((ms - 10) / levels.hopMs));
  const to = Math.min(levels.db.length - 1, Math.ceil((ms + 60) / levels.hopMs));
  let best = SILENT_DB;
  for (let f = from; f <= to; f++) best = Math.max(best, levels.db[f]!);
  return best;
}

/** How far the sound falls in the 120 ms after `ms`, dB (from the attack level). */
export function decayDb(levels: TakeLevels, ms: number): number {
  const f = Math.min(levels.db.length - 1, Math.round((ms + 120) / levels.hopMs));
  return f < 0 ? 0 : attackDb(levels, ms) - levels.db[f]!;
}

/** The noise floor is taken to be at least this far under the take's loud playing, dB. */
const FLOOR_HEADROOM_DB = 24;

/** Echo times searched, ms: slapback to a long delay. */
const ECHO_MIN_MS = 80;
const ECHO_MAX_MS = 1200;
/** An echo lands this close to the delay time (or a multiple of it), ms. A pedal is exact; a player isn't. */
const ECHO_TOL_MS = 12;
/** Quieter same-pitch repeats at one gap needed to call it a delay: at least this many… */
const ECHO_MIN_PAIRS = 4;
/** …and this share of the take's notes. */
const ECHO_MIN_SHARE = 0.12;

/** Same pitch, `gap` ms after `m`, and at least `dropDb` quieter: what an echo of `m` looks like. */
function quieterRepeat(m: LeveledNote, n: LeveledNote, dropDb: number): boolean {
  return m.midi === n.midi && m.levelDb !== undefined && n.levelDb !== undefined && n.levelDb <= m.levelDb - dropDb;
}

/**
 * The take's echo time, ms, or null: the gap (in 5 ms steps) at which the most quieter
 * same-pitch repeats follow a note, if there are enough of them. Notes need `levelDb`.
 */
export function echoTime(notes: readonly LeveledNote[], dropDb: number, minShare = ECHO_MIN_SHARE): number | null {
  const sorted = [...notes].sort((a, b) => a.startMs - b.startMs);
  const gaps: number[] = [];
  for (let j = 0; j < sorted.length; j++) {
    for (let i = j - 1; i >= 0; i--) {
      const gap = sorted[j]!.startMs - sorted[i]!.startMs;
      if (gap > ECHO_MAX_MS) break;
      if (gap >= ECHO_MIN_MS && quieterRepeat(sorted[i]!, sorted[j]!, dropDb)) gaps.push(gap);
    }
  }
  let best: number | null = null;
  let bestCount = 0;
  for (let d = ECHO_MIN_MS; d <= ECHO_MAX_MS; d += 5) {
    const c = gaps.filter((g) => Math.abs(g - d) <= ECHO_TOL_MS / 2).length;
    if (c > bestCount) {
      best = d;
      bestCount = c;
    }
  }
  if (best === null || bestCount < Math.max(ECHO_MIN_PAIRS, minShare * notes.length)) return null;
  // Refine to the mean of the gaps in the winning bin.
  const near = gaps.filter((g) => Math.abs(g - best!) <= ECHO_TOL_MS / 2);
  return near.reduce((a, b) => a + b, 0) / near.length;
}

/** Drop the echoes of a delay pedal (see CleanOptions.echoDropDb). */
function dropEchoes<T extends LeveledNote>(notes: T[], dropDb: number, minShare?: number): T[] {
  const d = echoTime(notes, dropDb, minShare);
  if (d === null) return notes;
  const sorted = [...notes].sort((a, b) => a.startMs - b.startMs);
  const keep: T[] = [];
  for (let j = 0; j < sorted.length; j++) {
    const n = sorted[j]!;
    let echo = false;
    for (let i = j - 1; i >= 0 && !echo && !n.guided; i--) {
      const gap = n.startMs - sorted[i]!.startMs;
      if (gap > 3 * d + ECHO_TOL_MS) break;
      if (!quieterRepeat(sorted[i]!, n, dropDb)) continue;
      for (let k = 1; k <= 3; k++) if (Math.abs(gap - k * d) <= ECHO_TOL_MS) echo = true;
    }
    if (!echo) keep.push(n);
  }
  return keep;
}

/** Overtones of a note, semitones above it: harmonics 2–8 rounded to the nearest semitone. */
export const OVERTONES: readonly number[] = [12, 19, 24, 28, 31, 34, 36];
/** Notes starting within this of each other are a chord, ms. */
const CHORD_MS = 40;
/** A same-pitch note starting within this of the earlier one's end continues it, ms. */
const RETRIGGER_GAP_MS = 40;

export interface CleanResult {
  notes: (NoteEvent & Pick<LeveledNote, 'guided' | 's'>)[];
  /** Notes removed by each filter. */
  removed: Record<'onset' | 'amp' | 'gate' | 'floor' | 'decay' | 'harmonic' | 'retrigger' | 'polyphony' | 'echo', number> & {
    /** Merged into a bent note (set by the app's technique pass). */
    bend?: number;
  };
}

/**
 * Apply the filters, in order: level gates, retrigger merge, overtone ghosts, polyphony cap.
 * `levels` (from takeLevels) enables the level gates; notes need `levelDb` for them.
 */
export function cleanNotes(
  input: readonly LeveledNote[],
  opts: CleanOptions,
  levels?: Pick<TakeLevels, 'loudDb' | 'floorDb'>,
): CleanResult {
  const removed: CleanResult['removed'] = {
    onset: 0,
    amp: 0,
    gate: 0,
    floor: 0,
    decay: 0,
    harmonic: 0,
    retrigger: 0,
    polyphony: 0,
    echo: 0,
  };
  let notes = input.map((n) => ({ ...n }));

  // 1. Level: weak activations, and attacks far below the take's playing or close to its noise.
  if (opts.minAmpRel > 0 && notes.length) {
    const ref = quantile(
      notes.map((n) => n.amp).sort((a, b) => a - b),
      0.9,
    );
    const keep = notes.filter((n) => n.guided || n.amp >= opts.minAmpRel * ref);
    removed.amp = notes.length - keep.length;
    notes = keep;
  }
  if (levels) {
    // A take with no quiet moments has no measurable noise floor: its quietest frames are
    // playing. Never put the floor closer than FLOOR_HEADROOM_DB under the playing.
    const floor = Math.min(levels.floorDb, levels.loudDb - FLOOR_HEADROOM_DB);
    notes = notes.filter((n) => {
      if (n.levelDb === undefined || n.guided) return true;
      if (n.levelDb < levels.loudDb - opts.gateDb) {
        removed.gate++;
        return false;
      }
      if (n.levelDb < floor + opts.floorDb) {
        removed.floor++;
        return false;
      }
      if (n.decayDb !== undefined && n.decayDb > opts.maxDecayDb) {
        removed.decay++;
        return false;
      }
      return true;
    });
  }

  // 2. Retriggers: same pitch, starting where an earlier note ends, without a strong onset.
  if (opts.retriggerOnset > 0) {
    notes.sort((a, b) => a.startMs - b.startMs);
    const lastByPitch = new Map<number, LeveledNote>();
    const keep: LeveledNote[] = [];
    // Another pitch starting with it: that attack, not this string, is what the model heard.
    const struckWith = (n: LeveledNote) => notes.some((m) => m.midi !== n.midi && Math.abs(m.startMs - n.startMs) <= CHORD_MS);
    for (const n of notes) {
      const prev = lastByPitch.get(n.midi);
      if (
        prev &&
        !n.guided &&
        n.startMs - prev.endMs <= RETRIGGER_GAP_MS &&
        n.startMs > prev.startMs + CHORD_MS &&
        (n.onset ?? 0) < opts.retriggerOnset &&
        struckWith(n)
      ) {
        prev.endMs = Math.max(prev.endMs, n.endMs);
        removed.retrigger++;
        continue;
      }
      keep.push(n);
      lastByPitch.set(n.midi, n);
    }
    notes = keep;
  }

  // 2b. Delay echoes.
  if (opts.echoDropDb) {
    const before = notes.length;
    notes = dropEchoes(notes, opts.echoDropDb, opts.echoMinShare);
    removed.echo = before - notes.length;
  }

  // 3. Overtone ghosts: above a stronger note sounding when they start. Lowest pitches first, so a
  //    dropped ghost never removes a note above it.
  if (opts.harmonicRatio > 0) {
    const byPitch = [...notes].sort((a, b) => a.midi - b.midi || a.startMs - b.startMs);
    const kept: LeveledNote[] = [];
    for (const n of byPitch) {
      const ghost =
        !n.guided &&
        kept.some(
          (m) =>
            OVERTONES.includes(n.midi - m.midi) &&
            m.startMs <= n.startMs + CHORD_MS &&
            m.endMs > n.startMs + CHORD_MS &&
            n.amp < opts.harmonicRatio * m.amp &&
            n.endMs - n.startMs < opts.harmonicLenRatio * (m.endMs - m.startMs),
        );
      if (ghost) removed.harmonic++;
      else kept.push(n);
    }
    notes = kept;
  }

  // 4. Polyphony: at most maxPolyphony notes start together; the loudest stay.
  if (opts.maxPolyphony > 0) {
    notes.sort((a, b) => a.startMs - b.startMs);
    const keep: LeveledNote[] = [];
    for (let i = 0; i < notes.length;) {
      let j = i + 1;
      while (j < notes.length && notes[j]!.startMs - notes[i]!.startMs <= CHORD_MS) j++;
      const group = notes.slice(i, j);
      if (group.length > opts.maxPolyphony) {
        group.sort((a, b) => Number(!!b.guided) - Number(!!a.guided) || b.amp - a.amp);
        removed.polyphony += group.length - opts.maxPolyphony;
        keep.push(...group.slice(0, opts.maxPolyphony));
      } else keep.push(...group);
      i = j;
    }
    notes = keep;
  }

  return {
    notes: notes.map(({ levelDb: _l, decayDb: _d, ...n }) => n).sort((a, b) => a.startMs - b.startMs || a.midi - b.midi),
    removed,
  };
}
