/**
 * Played-order bar timeline: tick ↔ ms conversion with the real tempo map,
 * bar lookup by tick, and section ranges.
 *
 * Built from alphaTab's MIDI tick lookup (played order, repeats included), but
 * kept free of alphaTab types so it can be unit tested.
 */

import { partLabel, partName, sectionRanges, spansOf, type SectionRange, type SectionSpan } from '@fretline/song-core';

export type { SectionRange, SectionSpan };

export const TICKS_PER_QUARTER = 960;

export interface RawBar {
  /** Written bar index (alphaTab masterBar.index). */
  masterBarIndex: number;
  startTick: number;
  endTick: number;
  /** Tempo at the bar start. */
  tempo: number;
  /** Tempo changes inside the bar (absolute ticks), may include one at startTick. */
  tempoChanges: { tick: number; tempo: number }[];
  /** Section marker text if this bar starts a section. */
  section: string | null;
  timeSignature: [number, number];
}

export interface TimelineBar extends RawBar {
  /** Index in played order. */
  index: number;
  startMs: number;
  endMs: number;
  /** Index into `Timeline.sections`, or -1 before the first marker. */
  sectionIndex: number;
  /** Tempo segments inside the bar: [tick, ms, tempo]. First entry is the bar start. */
  segments: { tick: number; ms: number; tempo: number }[];
}

export interface Timeline {
  bars: TimelineBar[];
  sections: SectionRange[];
  totalTicks: number;
  totalMs: number;
}

// Multiply before dividing: keeps whole-beat results exact in floating point.
const ticksToMs = (ticks: number, tempo: number) => (ticks * 60000) / (tempo * TICKS_PER_QUARTER);
const msToTicks = (ms: number, tempo: number) => (ms * tempo * TICKS_PER_QUARTER) / 60000;

export function buildTimeline(raw: RawBar[]): Timeline {
  const bars: TimelineBar[] = [];
  const sections = sectionRanges(raw.map((b) => b.section));
  let sectionIndex = -1;
  let ms = 0;
  let tempo = raw[0]?.tempo ?? 120;

  raw.forEach((rb, index) => {
    tempo = rb.tempo || tempo;
    const segments: TimelineBar['segments'] = [{ tick: rb.startTick, ms, tempo }];
    const changes = [...rb.tempoChanges].sort((a, b) => a.tick - b.tick);
    let segTick = rb.startTick;
    let segMs = ms;
    for (const ch of changes) {
      if (ch.tick <= rb.startTick) {
        tempo = ch.tempo;
        segments[0] = { tick: rb.startTick, ms, tempo };
        continue;
      }
      if (ch.tick >= rb.endTick) continue;
      segMs += ticksToMs(ch.tick - segTick, tempo);
      segTick = ch.tick;
      tempo = ch.tempo;
      segments.push({ tick: segTick, ms: segMs, tempo });
    }
    const endMs = segMs + ticksToMs(rb.endTick - segTick, tempo);

    if (sections[sectionIndex + 1]?.firstBar === index) sectionIndex++;
    bars.push({ ...rb, index, startMs: ms, endMs, sectionIndex, segments });
    ms = endMs;
  });

  return {
    bars,
    sections,
    totalTicks: bars[bars.length - 1]?.endTick ?? 0,
    totalMs: ms,
  };
}

function search<T>(items: T[], key: (item: T) => number, value: number): number {
  // Last index whose key <= value; 0 when value is before the first item.
  let lo = 0;
  let hi = items.length - 1;
  let found = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (key(items[mid] as T) <= value) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

export function barIndexAtTick(tl: Timeline, tick: number): number {
  return search(tl.bars, (b) => b.startTick, tick);
}

/**
 * The same place as `tick`, but in the pass through the repeats that `near` is in. Ticks count played
 * bars, so each time through a repeated bar has ticks of its own.
 */
export function tickInPass(tl: Timeline, tick: number, near: number): number {
  const bar = tl.bars[barIndexAtTick(tl, tick)];
  if (!bar) return tick;
  for (let i = barIndexAtTick(tl, near); i >= 0; i--) {
    const b = tl.bars[i]!;
    if (b.masterBarIndex === bar.masterBarIndex) return b.startTick + (tick - bar.startTick);
  }
  return tick;
}

export function barIndexAtMs(tl: Timeline, ms: number): number {
  return search(tl.bars, (b) => b.startMs, ms);
}

export function msToTick(tl: Timeline, ms: number): number {
  const bar = tl.bars[barIndexAtMs(tl, ms)];
  if (!bar) return 0;
  const seg = bar.segments[search(bar.segments, (s) => s.ms, ms)]!;
  const tick = seg.tick + msToTicks(ms - seg.ms, seg.tempo);
  return Math.max(0, Math.min(tick, tl.totalTicks));
}

export function tickToMs(tl: Timeline, tick: number): number {
  const bar = tl.bars[barIndexAtTick(tl, tick)];
  if (!bar) return 0;
  const seg = bar.segments[search(bar.segments, (s) => s.tick, tick)]!;
  return seg.ms + ticksToMs(tick - seg.tick, seg.tempo);
}

/** Tempo in effect at a tick. */
export function tempoAtTick(tl: Timeline, tick: number): number {
  const bar = tl.bars[barIndexAtTick(tl, tick)];
  if (!bar) return 120;
  return bar.segments[search(bar.segments, (s) => s.tick, tick)]!.tempo;
}

/** A part's name wherever the app shows one: "Verse 2", "Riff ×4" (song-core `partLabel`). */
export function sectionLabel(tl: Timeline, sectionIndex: number): string {
  return partLabel(tl.sections, sectionIndex);
}

/** What a loop over played bars covers: the part it lies in, or the first and last part of several. */
export interface LoopName {
  /** "Verse 1", "Verse 1 to Chorus 1", or "Bars 3–6" where the bars belong to no part. */
  name: string;
  /** "bars 3–6"; null when the name says it already. */
  bars: string | null;
  /** The part all of it lies in, or -1. */
  sectionIndex: number;
  /** From the start of a part to the end of one, or of one time through it. */
  whole: boolean;
}

export function loopName(tl: Timeline, firstBar: number, lastBar: number): LoopName {
  const bars = firstBar === lastBar ? `bar ${firstBar + 1}` : `bars ${firstBar + 1}–${lastBar + 1}`;
  const a = tl.bars[firstBar]?.sectionIndex ?? -1;
  const b = tl.bars[lastBar]?.sectionIndex ?? -1;
  if (a < 0 || b < 0) return { name: bars.replace(/^b/, 'B'), bars: null, sectionIndex: -1, whole: false };
  const end = tl.sections[b]!;
  const whole = tl.sections[a]!.firstBar === firstBar && (end.lastBar === lastBar || end.firstBar + end.repeatBars - 1 === lastBar);
  if (a !== b) return { name: `${partName(tl.sections, a)} to ${partName(tl.sections, b)}`, bars, sectionIndex: -1, whole };
  return { name: sectionLabel(tl, a), bars, sectionIndex: a, whole };
}

/** The song as consecutive spans in played time, for drawing sections to scale. */
export function sectionSpans(tl: Timeline): SectionSpan[] {
  return spansOf(
    tl.sections,
    tl.bars.map((b) => b.endMs),
  );
}

/** Pass counter inside a repeated section, e.g. "Riff ×4" playing pass 2. */
export function sectionRepeat(tl: Timeline, barIndex: number): { repeat: number; of: number } | null {
  const bar = tl.bars[barIndex];
  const s = bar && bar.sectionIndex >= 0 ? tl.sections[bar.sectionIndex] : undefined;
  if (!s || s.repeats < 2) return null;
  return { repeat: Math.min(s.repeats, Math.floor((barIndex - s.firstBar) / s.repeatBars) + 1), of: s.repeats };
}

/** Tick range for a loop over played bars [first, last]. */
export function barRange(tl: Timeline, first: number, last: number): { startTick: number; endTick: number } {
  const a = tl.bars[Math.max(0, Math.min(first, last))];
  const b = tl.bars[Math.min(tl.bars.length - 1, Math.max(first, last))];
  return { startTick: a?.startTick ?? 0, endTick: b?.endTick ?? 0 };
}

/** Position of `tick` inside a beat's absolute [start, end) tick range, clamped to 0..1. */
export function interpolationFraction(tick: number, start: number, end: number): number {
  const span = end - start;
  return span > 0 ? Math.min(1, Math.max(0, (tick - start) / span)) : 0;
}
