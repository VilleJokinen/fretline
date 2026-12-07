// The tab editor's selection (from the heartbeat), resolved against the saved song: which
// section, bar and beats the user has selected, as Song JSON beats and compact tab text.

import { copyRange, spans, writtenBars, type Beat, type Song } from '@fretline/song-core';
import { ToolError } from './errors.ts';
import type { EditorState } from './runtime.ts';
import { beatText } from './tab.ts';

interface Pos {
  bar: number;
  beat: number;
}

export interface SelectedBar {
  /** Written bar, 1-based (the arrangement written out, section repeats once). */
  bar: number;
  section: string;
  /** 1-based bar within the section. */
  sectionBar: number;
  /** JSON pointer to the bar in the song, for patch_song. */
  path: string;
  /** Selected beats, `times` written out, 1-based positions within the bar. */
  firstBeat: number;
  lastBeat: number;
  beats: Beat[];
  tab: string;
}

export interface SelectionView {
  trackId: string;
  trackName: string;
  bars: SelectedBar[];
}

const isPos = (p: unknown): p is Pos =>
  !!p && typeof p === 'object' && Number.isInteger((p as Pos).bar) && Number.isInteger((p as Pos).beat);

export function parseSelection(ed: EditorState): { trackId: string; from: Pos; to: Pos } | null {
  const s = ed.selection as { trackId?: unknown; from?: unknown; to?: unknown } | null | undefined;
  if (!s || typeof s.trackId !== 'string' || !isPos(s.from) || !isPos(s.to)) return null;
  return { trackId: s.trackId, from: s.from, to: s.to };
}

export function resolveSelection(song: Song, sel: { trackId: string; from: Pos; to: Pos }): SelectionView {
  const track = song.tracks.find((t) => t.id === sel.trackId);
  const bars = writtenBars(song);
  if (!track || sel.to.bar >= bars.length) {
    throw new ToolError('E_CONFLICT', 'The selection no longer matches the saved song; ask the user to select again.', {});
  }
  const range = { trackId: sel.trackId, from: sel.from, to: sel.to };
  const clip = copyRange(song, range);
  const sp = spans(song, range); // whole tuplet groups, as the editor selects them
  const out: SelectedBar[] = clip.segments.map((beats, k) => {
    const b = bars[sel.from.bar + k]!;
    const first = sp[k]?.first ?? 0;
    return {
      bar: b.index + 1,
      section: b.sectionId,
      sectionBar: b.sectionBar + 1,
      path: `/sections/${b.sectionIndex}/bars/${b.sectionBar}`,
      firstBeat: first + 1,
      lastBeat: first + beats.length,
      beats,
      tab: beats.map(beatText).join(' '),
    };
  });
  return { trackId: track.id, trackName: track.name, bars: out };
}

export function selectionText(v: SelectionView): string {
  const lines = v.bars.map((b) => `  ${b.section} bar ${b.sectionBar} (beats ${b.firstBeat}–${b.lastBeat}): ${b.tab}`);
  const n = v.bars.reduce((s, b) => s + b.beats.length, 0);
  return `${n} beat${n === 1 ? '' : 's'} on ${v.trackName} (${v.trackId}):\n${lines.join('\n')}`;
}
