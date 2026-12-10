// Keys edits. On a keys track the caret's `string` is a row: one semitone of the keyboard, row 1
// = C8 at the top down to row 88 = A0, so ↑ goes up in pitch as it does on the staff. A note
// toggles the row's pitch in the beat's `pitches`; the last one removed turns the beat into a rest.

import type { Beat, Song } from '../schema.ts';
import { KEYS_RANGE, parsePitch, pitchName } from '../tuning.ts';
import { firstBarUsing, trackOf } from './locate.ts';
import { materialize } from './materialize.ts';
import { getIn, setIn } from './tree.ts';
import { EditError, type Caret, type EditOptions, type EditResult } from './types.ts';

/** Rows on a keys track: one per key, A0–C8. */
export const KEYS_ROWS = KEYS_RANGE.max - KEYS_RANGE.min + 1;

/** MIDI pitch of a keys row, and back. */
export const rowPitch = (row: number): number => KEYS_RANGE.max + 1 - row;
export const pitchRow = (midi: number): number => KEYS_RANGE.max + 1 - midi;

/** Where the caret starts on a keys track: middle C. */
export const DEFAULT_KEYS_ROW = pitchRow(60);

/** The pitch name (sharps) on the caret's row. */
export function keyAt(caret: Caret): string {
  const midi = rowPitch(caret.string);
  if (midi < KEYS_RANGE.min || midi > KEYS_RANGE.max) throw new EditError(`Row ${caret.string} is off the keyboard.`);
  return pitchName(midi);
}

function checkKeys(song: Song, caret: Caret): number {
  const t = trackOf(song, caret.trackId);
  if (t.kind !== 'keys') throw new EditError(`${t.name} isn't a keys track.`);
  keyAt(caret);
  return rowPitch(caret.string);
}

function editBeat(song: Song, caret: Caret, opts: EditOptions, fn: (beat: Beat) => Beat): EditResult {
  const m = materialize(song, caret, opts);
  const before = getIn(m.song, m.beatPath) as Beat;
  return { song: setIn(m.song, m.beatPath, fn(before)), caret, firstChangedBar: firstBarUsing(m.bars, m.beatPath) };
}

const midiOf = (p: string) => parsePitch(p) ?? -1;

/** A beat with these pitches (low to high): a rest when there are none. */
function withPitches(beat: Beat, pitches: string[]): Beat {
  const { rest: _r, pitches: _p, ...b } = beat;
  return pitches.length ? { ...b, pitches: [...pitches].sort((a, z) => midiOf(a) - midiOf(z)) } : { ...b, rest: true };
}

const current = (beat: Beat) => (beat.rest ? [] : (beat.pitches ?? []));

/** Add or remove the caret row's pitch on the caret's beat. A pitch spelled with a flat counts as the same key. */
export function togglePitch(song: Song, caret: Caret, opts: EditOptions = {}): EditResult {
  const midi = checkKeys(song, caret);
  return editBeat(song, caret, opts, (beat) => {
    const cur = current(beat);
    const has = cur.some((p) => midiOf(p) === midi);
    return withPitches(beat, has ? cur.filter((p) => midiOf(p) !== midi) : [...cur, pitchName(midi)]);
  });
}

/** Remove the caret row's pitch, if the beat has it. */
export function removePitch(song: Song, caret: Caret, opts: EditOptions = {}): EditResult {
  const midi = checkKeys(song, caret);
  return editBeat(song, caret, opts, (beat) => {
    const cur = current(beat);
    return cur.some((p) => midiOf(p) === midi)
      ? withPitches(
          beat,
          cur.filter((p) => midiOf(p) !== midi),
        )
      : beat;
  });
}
