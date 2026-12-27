/**
 * How a song looks in a list and on Home: its parts with their names and colours, and its key in words. Made from the
 * song's summary, or from the open song's own map, which has the same parts in the same order.
 */
import { partLabel, type SectionRange, type SongPart, type SongSummary } from '@fretline/song-core';
import type { Timeline } from '../../player/timeline.ts';
import { sectionSpans } from '../../player/timeline.ts';
import { partColors, partVar } from '../../theme/partColor.ts';

export interface ShapePart {
  /** "Verse 2", "Riff ×4"; empty for bars that belong to no part. */
  name: string;
  /** For the mini map: as long as it takes. */
  bars: number;
  color: string;
}

function shape(parts: readonly SongPart[]): ShapePart[] {
  const colors = partColors(parts.map((p) => p.name));
  const seen = new Map<string, number>();
  const ranges = parts.map((p): SectionRange => {
    const occurrence = (seen.get(p.name) ?? 0) + 1;
    seen.set(p.name, occurrence);
    return { name: p.name, firstBar: 0, lastBar: 0, repeatBars: 0, repeats: p.repeats, occurrence };
  });
  return parts.map((p, i) => ({ name: p.name && partLabel(ranges, i), bars: p.share, color: `var(${partVar(colors[i])})` }));
}

const made = new WeakMap<SongSummary, ShapePart[]>();
export function shapeOf(summary: SongSummary): ShapePart[] {
  let s = made.get(summary);
  if (!s) made.set(summary, (s = shape(summary.parts)));
  return s;
}

/** The same from the open song, for one without a summary. Its parts are `sectionSpans`, one for one. */
export function shapeOfTimeline(tl: Timeline): ShapePart[] {
  return shape(
    sectionSpans(tl).map((s) => {
      const part = tl.sections[s.sectionIndex];
      return { name: part?.name ?? '', share: s.end - s.start, repeats: part?.repeats ?? 1 };
    }),
  );
}

/** "C♯m", "B♭": a summary's key with its proper sign. */
export const keyText = (key: string): string => key.replace(/^([A-G])#/, '$1♯').replace(/^([A-G])b/, '$1♭');

/** "C♯ minor", "B♭ major", "E dorian". */
export const keyWords = (key: string): string => {
  const text = keyText(key);
  return / /.test(text) ? text : text.endsWith('m') ? `${text.slice(0, -1)} minor` : `${text} major`;
};
