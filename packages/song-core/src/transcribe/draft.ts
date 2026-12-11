/**
 * Notes in song time → a Song JSON draft (docs/15 phase A2): quantize to the source song's bar
 * grid (16ths, or 8th-note triplets where a beat clearly swings that way), group chords, choose
 * strings and frets, and write bars with explicit durations. The draft always validates; what it
 * can't express (overlapping notes, sustain across a bar line or a triplet beat) is cut short.
 */

import type { Beat, Bend, Song } from '../schema.ts';
import { barTicks, TICKS_PER_QUARTER } from '../timing.ts';
import { parsePitch } from '../tuning.ts';
import { assignFingering, type FrettedNote } from './fingering.ts';

export interface DraftNote {
  /** Song-time ticks (960 per quarter). */
  startTick: number;
  endTick: number;
  midi: number;
  amp?: number;
  /** String the source tab plays it on, if it matched a tab note (1 = highest). */
  s?: number;
  /** Bent (from its pitch contour). */
  bend?: Bend;
  /** Played with vibrato. */
  vibrato?: boolean;
}

export interface DraftBar {
  /** Song tick where the bar starts. */
  tick: number;
  timeSignature: [number, number];
  tempo: number;
}

export interface DraftOptions {
  title: string;
  description?: string;
  kind: 'guitar' | 'bass';
  /** Tuning, string 1 first, as in Song JSON. */
  tuning: string[];
  tuningName?: string;
  frets?: number;
  /** Capo fret: frets are written from it, as in Song JSON (default 0). */
  capo?: number;
  /** Allow triplet beats (default true). */
  triplets?: boolean;
}

export interface DraftResult {
  song: Song;
  /** Notes written, and notes dropped (unplayable, or merged into a chord on the same pitch). */
  written: number;
  dropped: number;
  /** Index of the first source bar in the draft (its bar 1). */
  firstBar: number;
}

const Q = TICKS_PER_QUARTER;
const SIXTEENTH = Q / 4;
const TRIPLET = Q / 3;
/** Onsets up to this many ticks before a beat count as on it (a 64th). */
const EARLY = 60;
const MAX_BARS = 2000;
const SECTION_BARS = 32;

interface Slot {
  /** Bar-relative tick. */
  pos: number;
  notes: DraftNote[];
  end: number;
}

/** Note values a straight span is written with, longest first: [ticks, d, dots]. */
const VALUES: [number, number, number][] = [
  [3840, 1, 0],
  [2880, 2, 1],
  [1920, 2, 0],
  [1440, 4, 1],
  [960, 4, 0],
  [720, 8, 1],
  [480, 8, 0],
  [240, 16, 0],
];

function beatLength(ts: [number, number]): number {
  const unit = 3840 / ts[1];
  // Compound meters (6/8, 9/8, 12/8) beat in dotted quarters.
  return ts[1] >= 8 && ts[0] % 3 === 0 && ts[0] > 3 ? unit * 3 : Math.max(unit, SIXTEENTH);
}

/** Split [a, b) into note values that don't cross a beat unless they start on one. */
function pieces(a: number, b: number, beat: number): [number, number, number][] {
  const out: [number, number, number][] = [];
  let p = a;
  while (p < b) {
    const toBeat = p % beat === 0 ? Infinity : beat - (p % beat);
    const v = VALUES.find(([t]) => t <= b - p && t <= toBeat && (t < beat || p % beat === 0) && p % Math.min(t, beat) === 0) ??
      VALUES.find(([t]) => t <= b - p) ?? [SIXTEENTH, 16, 0];
    out.push(v);
    p += v[0];
  }
  return out;
}

export function buildDraft(notes: DraftNote[], bars: DraftBar[], opts: DraftOptions): DraftResult {
  const capo = Math.max(0, Math.min(12, Math.round(opts.capo ?? 0)));
  // Sounding pitch of each string with the capo on; frets are counted from the capo.
  const tuning = opts.tuning.map((p) => (parsePitch(p) ?? 40) + capo);
  const triplets = opts.triplets ?? true;
  const barOf = (tick: number) => {
    let lo = 0;
    let hi = bars.length - 1;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (bars[m]!.tick <= tick + EARLY) lo = m;
      else hi = m - 1;
    }
    return lo;
  };

  // 1. Quantize onsets per bar and beat.
  const perBar = new Map<number, Slot[]>();
  const byBar = new Map<number, DraftNote[]>();
  for (const n of notes) {
    if (n.startTick < bars[0]!.tick - EARLY) continue;
    const b = barOf(n.startTick);
    (byBar.get(b) ?? byBar.set(b, []).get(b)!).push(n);
  }
  const tripletBeats = new Map<number, Set<number>>();
  for (const [b, ns] of byBar) {
    const bar = bars[b]!;
    const len = barTicks(bar.timeSignature);
    const slots = new Map<number, Slot>();
    const trip = new Set<number>();
    const quarters = bar.timeSignature[1] <= 4 && triplets ? Math.floor(len / Q) : 0;
    const local = (n: DraftNote) => n.startTick - bar.tick;
    for (let q = 0; q < quarters; q++) {
      const inQ = ns.filter((n) => local(n) >= q * Q - EARLY && local(n) < (q + 1) * Q - EARLY).map((n) => local(n) - q * Q);
      if (inQ.length < 2) continue;
      const err = (grid: number) => inQ.reduce((s, t) => s + Math.abs(t - Math.round(t / grid) * grid), 0);
      const offGrid = inQ.filter((t) => {
        const k = Math.round(t / TRIPLET);
        return k === 1 || k === 2;
      }).length;
      if (offGrid >= 1 && err(TRIPLET) < 0.5 * err(SIXTEENTH)) trip.add(q);
    }
    tripletBeats.set(b, trip);
    for (const n of ns) {
      const t = local(n);
      const q = Math.floor((t + EARLY) / Q);
      const grid = trip.has(q) ? TRIPLET : SIXTEENTH;
      let pos = trip.has(q) ? q * Q + Math.round((t - q * Q) / grid) * grid : Math.round(t / grid) * grid;
      if (trip.has(q)) pos = Math.min(pos, q * Q + 2 * TRIPLET);
      pos = Math.max(0, pos);
      if (pos >= len) continue; // rounds into the next bar: rare, dropped with the bar line
      const s = slots.get(pos) ?? { pos, notes: [], end: pos };
      s.notes.push(n);
      s.end = Math.max(s.end, n.endTick - bar.tick);
      slots.set(pos, s);
    }
    perBar.set(
      b,
      [...slots.values()].sort((x, y) => x.pos - y.pos),
    );
  }

  // 2. Strings and frets over the whole take.
  const order: [number, Slot][] = [...perBar.entries()]
    .sort((x, y) => x[0] - y[0])
    .flatMap(([b, ss]) => ss.map((s) => [b, s] as [number, Slot]));
  const fingered = assignFingering(
    order.map(([b, s]) => ({
      ms: ((bars[b]!.tick + s.pos) / Q) * (60_000 / bars[b]!.tempo),
      notes: s.notes.map((n) => ({ midi: n.midi, amp: n.amp, s: n.s })),
    })),
    tuning,
    { frets: (opts.frets ?? 22) - capo },
  );
  const fretsOf = new Map<Slot, FrettedNote[]>();
  order.forEach(([, s], i) => fretsOf.set(s, fingered[i]!));
  let written = 0;

  // 3. Bars.
  const used = [...perBar.keys()].filter((b) => perBar.get(b)!.some((s) => fretsOf.get(s)!.length));
  const first = used.length ? Math.min(...used) : 0;
  const last = Math.min(used.length ? Math.max(...used) : 0, first + MAX_BARS - 1);
  const trackId = opts.kind === 'bass' ? 'bass' : 'gtr';
  const songBars: Song['sections'][number]['bars'] = [];
  for (let b = first; b <= last; b++) {
    const bar = bars[b]!;
    const len = barTicks(bar.timeSignature);
    const beat = beatLength(bar.timeSignature);
    const trip = tripletBeats.get(b) ?? new Set<number>();
    const slots = (perBar.get(b) ?? []).filter((s) => fretsOf.get(s)!.length);
    const beats: Beat[] = [];
    const note = (ns: FrettedNote[], tie: boolean, slot?: Slot) => {
      if (!tie) written += ns.length;
      return ns.map((n) => {
        if (tie) return { s: n.s, f: n.f, tie: true };
        const src = slot?.notes.find((x) => x.midi === n.midi);
        return {
          s: n.s,
          f: n.f,
          ...(src?.bend ? { bend: src.bend } : {}),
          ...(src?.vibrato ? { tech: ['v'] } : {}),
        };
      });
    };
    // Where each slot's sound ends: its own end, the next slot, a triplet beat's edge, the bar line.
    const ends = slots.map((s, i) => {
      const next = slots[i + 1]?.pos ?? len;
      const q = Math.floor(s.pos / Q);
      const beatEnd = trip.has(q) ? (q + 1) * Q : len;
      const grid = trip.has(q) ? TRIPLET : SIXTEENTH;
      let own = Math.max(s.pos + grid, Math.round(s.end / grid) * grid);
      // A short gap before the next note is the note ringing on, not a rest worth writing.
      if (next - own <= Math.max(grid, 0.35 * (next - s.pos))) own = next;
      return Math.min(next, beatEnd, own, len);
    });
    let p = 0;
    let i = 0;
    const emitStraight = (a: number, b2: number, ns: FrettedNote[] | null, slot?: Slot) => {
      pieces(a, b2, beat).forEach(([, d, dots], k) => {
        const beatObj: Beat = ns ? { d, notes: note(ns, k > 0, slot) } : { d, rest: true };
        if (dots) beatObj.dots = dots;
        beats.push(beatObj);
      });
    };
    while (p < len) {
      const q = Math.floor(p / Q);
      if (trip.has(q) && p === q * Q) {
        // Three triplet eighths.
        for (let k = 0; k < 3; k++) {
          const at = q * Q + k * TRIPLET;
          const startHere = slots[i]?.pos === at ? i : -1;
          const ringing = slots.findIndex((s, j) => s.pos < at && ends[j]! > at && s.pos >= q * Q);
          if (startHere >= 0) {
            beats.push({ d: 8, tuplet: [3, 2], notes: note(fretsOf.get(slots[i]!)!, false, slots[i]!) });
            i++;
          } else if (ringing >= 0) beats.push({ d: 8, tuplet: [3, 2], notes: note(fretsOf.get(slots[ringing]!)!, true) });
          else beats.push({ d: 8, tuplet: [3, 2], rest: true });
        }
        p = (q + 1) * Q;
        continue;
      }
      // Straight: up to the next slot, triplet beat or bar end.
      let stop = len;
      for (let qq = q + (p % Q ? 1 : 0); qq * Q < len; qq++)
        if (trip.has(qq) && qq * Q > p - 1) {
          stop = Math.max(p, qq * Q);
          break;
        }
      if (slots[i] && slots[i]!.pos === p) {
        const end = Math.min(ends[i]!, stop);
        emitStraight(p, end, fretsOf.get(slots[i]!)!, slots[i]!);
        p = end;
        i++;
        continue;
      }
      const nextStart = slots[i] ? Math.min(slots[i]!.pos, stop) : stop;
      if (nextStart <= p) {
        // A slot we passed (inside a triplet beat or overlapping): skip it.
        i++;
        continue;
      }
      emitStraight(p, nextStart, null);
      p = nextStart;
    }
    const entry: Song['sections'][number]['bars'][number] = { tracks: { [trackId]: { beats } } };
    const prev = bars[b - 1];
    if (b > first && prev && prev.tempo !== bar.tempo) entry.tempo = Math.round(bar.tempo);
    if (b > first && prev && prev.timeSignature.join() !== bar.timeSignature.join())
      entry.timeSignature = bar.timeSignature as typeof entry.timeSignature;
    songBars.push(entry);
  }
  if (!songBars.length)
    songBars.push({
      tracks: {
        [trackId]: {
          beats: pieces(0, barTicks(bars[first]!.timeSignature), beatLength(bars[first]!.timeSignature)).map(([, d, dots]) =>
            dots ? { d, dots, rest: true } : { d, rest: true },
          ),
        },
      },
    });

  const sections: Song['sections'] = [];
  for (let k = 0; k < songBars.length; k += SECTION_BARS)
    sections.push({
      id: `bars-${k + 1}`,
      name: `Bars ${k + 1}–${Math.min(songBars.length, k + SECTION_BARS)}`,
      bars: songBars.slice(k, k + SECTION_BARS),
    });

  const song: Song = {
    format: 'fretline.song',
    version: 1,
    meta: {
      title: opts.title.slice(0, 120),
      author: 'user',
      license: 'user-owned',
      tags: ['transcription', 'draft'],
      ...(opts.description ? { description: opts.description.slice(0, 2000) } : {}),
    },
    tempo: Math.max(20, Math.min(400, Math.round(bars[first]!.tempo))),
    timeSignature: bars[first]!.timeSignature,
    tracks: [
      {
        id: trackId,
        name: 'Transcription',
        kind: opts.kind,
        instrument: opts.kind === 'bass' ? 'finger_bass' : 'clean_guitar',
        tuning: [...opts.tuning],
        ...(opts.tuningName ? { tuningName: opts.tuningName.slice(0, 40) } : {}),
        ...(opts.frets ? { frets: opts.frets } : {}),
        ...(capo ? { capo } : {}),
      },
    ],
    sections,
  } as Song;
  return { song, written, dropped: notes.length - written, firstBar: first };
}
