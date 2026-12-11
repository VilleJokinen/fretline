/**
 * Which notes an edit removed, for the red flash where they were (docs/20 item 8). Pure: compares
 * the track's written bars before and after. In each bar the sounding notes, in time order, are
 * matched with a longest common subsequence, so notes that only moved (a rest inserted before
 * them) still count as kept and only the ones that went are reported.
 */
import { laneOf, parsePitch, pitchRow, writtenBars, type Song } from '@fretline/song-core';

/** A removed note, in the coordinates of the song before the edit. */
export interface RemovedNote {
  /** Written bar (master bar). */
  bar: number;
  /** Beat index in the bar, as the renderer counts it. */
  beat: number;
  /** String, drum lane or keys row (the caret's `string`). */
  string: number;
  /** What it was: the fret, the drum piece or the pitch. */
  label: string;
}

/** At most this many bars are compared, from the first changed one. */
const MAX_BARS = 64;
/** At most this many notes are reported. */
const MAX_NOTES = 64;

interface Token extends RemovedNote {
  key: string;
}

function tokens(song: Song, trackId: string, bar: number): Token[] {
  const tb = writtenBars(song)[bar]?.tracks[trackId];
  const out: Token[] = [];
  tb?.beats.forEach((b, beat) => {
    if (b.rest) return;
    for (const n of b.notes ?? []) if (!n.tie) out.push({ bar, beat, string: n.s, label: String(n.f), key: `n${n.s}:${n.f}` });
    for (const d of b.drums ?? []) out.push({ bar, beat, string: laneOf(d), label: '×', key: `d${d}` });
    for (const p of b.pitches ?? []) out.push({ bar, beat, string: pitchRow(parsePitch(p) ?? 60), label: '', key: `p${p}` });
  });
  return out;
}

/** Tokens of `a` that aren't in a longest common subsequence with `b`. */
function unmatched(a: Token[], b: Token[]): Token[] {
  const n = a.length;
  const m = b.length;
  const len: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      len[i]![j] = a[i]!.key === b[j]!.key ? len[i + 1]![j + 1]! + 1 : Math.max(len[i + 1]![j]!, len[i]![j + 1]!);
  const out: Token[] = [];
  let i = 0;
  let j = 0;
  while (i < n) {
    if (j < m && a[i]!.key === b[j]!.key) {
      i++;
      j++;
    } else if (j < m && len[i]![j + 1]! >= len[i + 1]![j]!) j++;
    else out.push(a[i++]!);
  }
  return out;
}

export function removedNotes(before: Song, after: Song, trackId: string, fromBar: number): RemovedNote[] {
  const bars = Math.min(writtenBars(before).length, fromBar + MAX_BARS);
  const out: RemovedNote[] = [];
  for (let bar = Math.max(0, fromBar); bar < bars && out.length < MAX_NOTES; bar++) {
    for (const t of unmatched(tokens(before, trackId, bar), tokens(after, trackId, bar)))
      out.push({ bar: t.bar, beat: t.beat, string: t.string, label: t.label });
  }
  return out.slice(0, MAX_NOTES);
}
