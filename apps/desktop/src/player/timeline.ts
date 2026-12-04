/**
 * Played-order bar timeline: tick ↔ ms conversion with the real tempo map,
 * bar lookup by tick, and section ranges.
 *
 * Built from alphaTab's MIDI tick lookup (played order, repeats included), but
 * kept free of alphaTab types so it can be unit tested.
 */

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

export interface SectionRange {
  name: string;
  /** Played bar indices, inclusive, over all passes. */
  firstBar: number;
  lastBar: number;
  /** Which occurrence of this name this is (1-based), for labels like "Riff (2)". */
  occurrence: number;
  /** Back-to-back repeats of the same section (a "Riff ×4") are one range with several passes. */
  passes: number;
  /** Bars in one pass. */
  passBars: number;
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
  const sections: SectionRange[] = [];
  const seen = new Map<string, number>();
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

    if (rb.section) {
      const prev = sections[sections.length - 1];
      if (prev) prev.lastBar = index - 1;
      // A pass of the same section starting exactly where the next pass is due.
      const passLen = prev ? (prev.passes === 1 ? index - prev.firstBar : prev.passBars) : 0;
      if (prev && prev.name === rb.section && index === prev.firstBar + passLen * prev.passes) {
        prev.passBars = passLen;
        prev.passes++;
      } else {
        const occurrence = (seen.get(rb.section) ?? 0) + 1;
        seen.set(rb.section, occurrence);
        sections.push({ name: rb.section, firstBar: index, lastBar: index, occurrence, passes: 1, passBars: 1 });
      }
    }

    bars.push({ ...rb, index, startMs: ms, endMs, sectionIndex: sections.length - 1, segments });
    ms = endMs;
  });

  const last = sections[sections.length - 1];
  if (last) last.lastBar = bars.length - 1;
  for (const sec of sections) if (sec.passes === 1) sec.passBars = sec.lastBar - sec.firstBar + 1;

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

export function sectionLabel(tl: Timeline, sectionIndex: number): string {
  const s = tl.sections[sectionIndex];
  if (!s) return '';
  const total = tl.sections.filter((x) => x.name === s.name).length;
  const name = total > 1 ? `${s.name} (${s.occurrence})` : s.name;
  return s.passes > 1 ? `${name} ×${s.passes}` : name;
}

/** Pass counter inside a repeated section, e.g. "Riff ×4" playing pass 2. */
export function sectionPass(tl: Timeline, barIndex: number): { pass: number; of: number } | null {
  const bar = tl.bars[barIndex];
  const s = bar && bar.sectionIndex >= 0 ? tl.sections[bar.sectionIndex] : undefined;
  if (!s || s.passes < 2) return null;
  return { pass: Math.min(s.passes, Math.floor((barIndex - s.firstBar) / s.passBars) + 1), of: s.passes };
}

/** Tick range for a loop over played bars [first, last]. */
export function barRange(tl: Timeline, first: number, last: number): { startTick: number; endTick: number } {
  const a = tl.bars[Math.max(0, Math.min(first, last))];
  const b = tl.bars[Math.min(tl.bars.length - 1, Math.max(first, last))];
  return { startTick: a?.startTick ?? 0, endTick: b?.endTick ?? 0 };
}
