// Copy-on-write: before an edit, make the beat under the caret a single authored beat that
// belongs to this bar only (unless the caller asked to edit a shared pattern).

import type { ExpandedBar } from '../expand.ts';
import type { Beat, Song } from '../schema.ts';
import { getIn, setIn, updateIn } from './tree.ts';
import { generatedRests, locate, writtenBars } from './locate.ts';
import { EditError, type Caret, type EditOptions } from './types.ts';

const stripExpanded = ({ units: _u, src: _s, ...b }: Beat & { units?: number; src?: unknown }): Beat => b as Beat;

export interface Materialized {
  song: Song;
  bars: ExpandedBar[];
  /** JSON pointer of the authored beat under the caret. */
  beatPath: string;
  /** JSON pointer of the authored beats array holding it. */
  beatsPath: string;
}

/** Split `times: N` so that copy `copy` of beat `index` becomes its own beat. */
export function splitTimes(beats: Beat[], index: number, copy: number): Beat[] {
  const b = beats[index]!;
  const n = b.times ?? 1;
  if (n === 1) return beats;
  const { times: _t, chord, ...plain } = b;
  const part = (count: number, first: boolean): Beat => {
    const out: Beat = { ...plain };
    if (first && chord !== undefined) out.chord = chord;
    if (count > 1) out.times = count;
    return out;
  };
  const pieces: Beat[] = [];
  if (copy > 0) pieces.push(part(copy, true));
  pieces.push(part(1, copy === 0));
  if (n - copy - 1 > 0) pieces.push(part(n - copy - 1, false));
  return [...beats.slice(0, index), ...pieces, ...beats.slice(index + 1)];
}

export function materialize(song: Song, caret: Caret, opts: EditOptions = {}, known?: ExpandedBar[]): Materialized {
  let bars = known ?? writtenBars(song);
  let loc = locate(song, caret, bars);
  const kind = loc.track.kind;
  if (kind !== 'guitar' && kind !== 'bass')
    throw new EditError(`${loc.track.name} is a ${kind} track; only guitar and bass tracks can be edited for now.`);
  const entryPath = `${loc.bar.barPath}/tracks/${caret.trackId}`;
  let changed = false;

  if (!loc.authored) {
    song = setIn(song, entryPath, { beats: generatedRests(loc.bar).map(stripExpanded) });
    changed = true;
  } else {
    const tb = loc.bar.tracks[caret.trackId]!;
    if (tb.patternId && (opts.scope ?? 'bar') === 'bar') {
      const pattern = getIn(song, tb.beatsPath) as Beat[];
      song = setIn(song, entryPath, { beats: structuredClone(pattern) });
      changed = true;
    }
  }
  if (changed) {
    bars = writtenBars(song);
    loc = locate(song, caret, bars);
  }

  const { path, beatIndex, copy } = loc.beat.src;
  const beatsPath = path.slice(0, path.lastIndexOf('/'));
  const beats = getIn(song, beatsPath) as Beat[];
  if ((beats[beatIndex]!.times ?? 1) > 1) {
    song = updateIn(song, beatsPath, () => splitTimes(beats, beatIndex, copy));
    bars = writtenBars(song);
    loc = locate(song, caret, bars);
  }
  return { song, bars, beatPath: loc.beat.src.path, beatsPath };
}
