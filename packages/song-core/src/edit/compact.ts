// compact(): re-merge identical consecutive beats into `times`, so a song stays small (and cheap
// for Claude to read) after heavy editing. Edits split `times` into single beats; this undoes
// that where the beats ended up the same. The played music doesn't change: expand(compact(s))
// has the same timeline as expand(s).

import type { Bar, Beat, Song } from '../schema.ts';

const MAX_TIMES = 64;

/** Deep equality for plain JSON values. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const withoutTimes = ({ times: _t, ...b }: Beat): Beat => b;

/**
 * Merge runs of equal beats. A chord symbol prints only on the first copy of a repeated beat, so
 * a beat with a chord can start a run but never join one.
 */
export function compactBeats(beats: Beat[]): Beat[] {
  const out: Beat[] = [];
  for (const b of beats) {
    const prev = out[out.length - 1];
    if (prev && b.chord === undefined) {
      const p = withoutTimes(prev);
      const { chord: _c, ...pRest } = p;
      const n = (prev.times ?? 1) + (b.times ?? 1);
      if (n <= MAX_TIMES && same(pRest, withoutTimes(b))) {
        out[out.length - 1] = { ...p, times: n };
        continue;
      }
    }
    out.push(b);
  }
  return out.map((b) => (b.times === 1 ? withoutTimes(b) : b));
}

/** The song with every beat list compacted. Returns the same object when nothing changed. */
export function compact(song: Song): Song {
  let changed = false;
  const run = (beats: Beat[]): Beat[] => {
    const c = compactBeats(beats);
    if (c.length !== beats.length || c.some((b, i) => b !== beats[i])) {
      changed = true;
      return c;
    }
    return beats;
  };
  const sections = song.sections.map((sec) => ({
    ...sec,
    bars: sec.bars.map((bar): Bar => {
      if (!bar.tracks) return bar;
      const tracks = Object.fromEntries(Object.entries(bar.tracks).map(([id, e]) => [id, e.beats ? { ...e, beats: run(e.beats) } : e]));
      return { ...bar, tracks };
    }),
  }));
  const patterns = song.patterns
    ? Object.fromEntries(Object.entries(song.patterns).map(([id, p]) => [id, { ...p, beats: run(p.beats) }]))
    : undefined;
  if (!changed) return song;
  return patterns ? { ...song, sections, patterns } : { ...song, sections };
}
