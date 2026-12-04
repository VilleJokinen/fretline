/**
 * Loop range → stats range: section + 1-based bars within the section pass,
 * so it survives tempo edits and means something to Claude (docs/08#event-log).
 */
import type { PassRange } from '@fretline/song-core';
import type { Timeline } from '../player/timeline.ts';
import { positionOf, type SectionRefs } from '../runtime/runtime.ts';

/** Section name used for bars before the first marker or songs without sections. */
export const WHOLE_SONG = 'song';

export function passRange(tl: Timeline, sections: SectionRefs, firstBar: number, lastBar: number): PassRange | null {
  const pos = positionOf(tl, sections, firstBar);
  if (!pos) return null;
  const span = Math.max(0, lastBar - firstBar);
  if (!pos.section) return { section: WHOLE_SONG, fromBar: firstBar + 1, toBar: firstBar + 1 + span };
  return { section: pos.section, fromBar: pos.bar, toBar: pos.bar + span };
}
