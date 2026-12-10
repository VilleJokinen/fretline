// Drum edits. On a drum track the caret's `string` is a lane: one drum piece, in DRUM_LANES order
// (top of the staff to the bottom, as alphaTab draws them). A hit toggles the lane's piece in the
// beat's `drums`; the last hit removed turns the beat into a rest.

import { DRUM_LANES, type DrumPiece } from '../constants.ts';
import type { Beat, Song } from '../schema.ts';
import { firstBarUsing, trackOf } from './locate.ts';
import { materialize } from './materialize.ts';
import { getIn, setIn } from './tree.ts';
import { EditError, type Caret, type EditOptions, type EditResult } from './types.ts';

/** The lane (1-based, like Caret.string) a piece is on. */
export const laneOf = (piece: string): number => (DRUM_LANES as readonly string[]).indexOf(piece) + 1;

/** Where the caret starts on a drum track. */
export const DEFAULT_DRUM_LANE = laneOf('snare');

/** The piece on the caret's lane. */
export function drumAt(caret: Caret): DrumPiece {
  const p = DRUM_LANES[caret.string - 1];
  if (!p) throw new EditError(`Lane ${caret.string} doesn't exist on a drum track.`);
  return p;
}

function checkDrums(song: Song, caret: Caret) {
  const t = trackOf(song, caret.trackId);
  if (t.kind !== 'drums') throw new EditError(`${t.name} isn't a drum track.`);
  return drumAt(caret);
}

function editBeat(song: Song, caret: Caret, opts: EditOptions, fn: (beat: Beat) => Beat): EditResult {
  const m = materialize(song, caret, opts);
  const before = getIn(m.song, m.beatPath) as Beat;
  return { song: setIn(m.song, m.beatPath, fn(before)), caret, firstChangedBar: firstBarUsing(m.bars, m.beatPath) };
}

const byLane = (a: string, b: string) => laneOf(a) - laneOf(b);

/** A beat with these pieces: a rest (accent and flam dropped) when there are none. */
function withDrums(beat: Beat, drums: string[]): Beat {
  const { rest: _r, drums: _d, ...b } = beat;
  if (drums.length) return { ...b, drums };
  const { accent: _a, flam: _f, ...r } = b;
  return { ...r, rest: true };
}

/** Add or remove a hit on the caret's lane. */
export function toggleDrum(song: Song, caret: Caret, opts: EditOptions = {}): EditResult {
  const p = checkDrums(song, caret);
  return editBeat(song, caret, opts, (beat) => {
    const cur = beat.rest ? [] : (beat.drums ?? []);
    return withDrums(beat, cur.includes(p) ? cur.filter((d) => d !== p) : [...cur, p].sort(byLane));
  });
}

/** Put a hit on the caret's lane; does nothing when it's already there. */
export function addDrum(song: Song, caret: Caret, opts: EditOptions = {}): EditResult {
  const p = checkDrums(song, caret);
  return editBeat(song, caret, opts, (beat) => {
    const cur = beat.rest ? [] : (beat.drums ?? []);
    return cur.includes(p) ? beat : withDrums(beat, [...cur, p].sort(byLane));
  });
}

/** Remove the hit on the caret's lane, if any. */
export function removeDrum(song: Song, caret: Caret, opts: EditOptions = {}): EditResult {
  const p = checkDrums(song, caret);
  return editBeat(song, caret, opts, (beat) =>
    beat.drums?.includes(p)
      ? withDrums(
          beat,
          beat.drums.filter((d) => d !== p),
        )
      : beat,
  );
}

/** Toggle `accent` or `flam` on the caret's drum beat. A rest can't have either. */
export function toggleDrumFlag(song: Song, caret: Caret, flag: 'accent' | 'flam', opts: EditOptions = {}): EditResult {
  checkDrums(song, caret);
  return editBeat(song, caret, opts, (beat) => {
    if (beat.rest || !beat.drums?.length) throw new EditError(`A rest can't have ${flag === 'accent' ? 'an accent' : 'a flam'}.`);
    const { [flag]: on, ...b } = beat;
    return on ? b : { ...b, [flag]: true };
  });
}
