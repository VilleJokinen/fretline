/** What Home and Progress say about a song: the part that is furthest from its speed, and which bars to loop for it (docs/08#practice-goals). */
import { goalProgress, type GoalProgress, type PracticeFocus, type PracticeStats, type StatsEvent } from '@fretline/song-core';

export interface Furthest {
  /** The part as the log names it: a section id for Song JSON, a name for other files. */
  part: string;
  /** Null while it has no clean run at any speed. */
  cleanBpm: number | null;
  targetBpm: number;
  /** 1-based bars inside the part to loop; null: all of it. */
  bars: [first: number, last: number] | null;
}

/**
 * `goal` is the song's target when it has one, else its full speed (`tempo`) is. Null when nothing is known to be off:
 * nothing practised yet, or (`done`) every part that was is at the target.
 */
export function furthest(
  stats: PracticeStats & { focus: PracticeFocus | null },
  goal: GoalProgress | null,
  tempo: number,
): { off: Furthest | null; done: boolean } {
  const g = goal ?? goalProgress(stats, { songBpm: Math.round(tempo) });
  if (!g) return { off: null, done: false };
  const f = stats.focus;
  if (f && (f.cleanBpm ?? 0) < g.targetBpm)
    return { off: { part: f.part, cleanBpm: f.cleanBpm, targetBpm: g.targetBpm, bars: [f.firstBar, f.lastBar] }, done: false };
  const slowest = g.sections[0];
  if (!slowest) return { off: null, done: false };
  if (slowest.cleanBpm >= g.targetBpm) return { off: null, done: true };
  return { off: { part: slowest.section, cleanBpm: slowest.cleanBpm, targetBpm: g.targetBpm, bars: null }, done: false };
}

/** The last passes over some bars that were answered: `bad` of `of` with Again. */
export interface Lately {
  bad: number;
  of: number;
}
export function lately(events: readonly StatsEvent[], at: Pick<PracticeFocus, 'part' | 'firstBar' | 'lastBar'>, last = 6): Lately | null {
  const grades = events.flatMap((e) =>
    e.e === 'pass' &&
    (e.grade === 'good' || e.grade === 'bad') &&
    e.range?.section === at.part &&
    e.range.fromBar === at.firstBar &&
    e.range.toBar === at.lastBar
      ? [e.grade]
      : [],
  );
  const seen = grades.slice(-last);
  return seen.length ? { bad: seen.filter((g) => g === 'bad').length, of: seen.length } : null;
}

const KINDS =
  /^(intro|outro|ending|coda|verse|pre-?chorus|chorus|refrain|hook|bridge|middle|interlude|breakdown|solo|lead|riff|groove|vamp|break)$/i;
/** A part inside a sentence: "the solo", but "Verse 2" and "Guitar solo" by their names. */
export const partInText = (name: string): string => (KINDS.test(name) ? `the ${name.toLowerCase()}` : name);
export const atStart = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
