// Large songs: get_song returns an outline, and one section at a time, so a result stays under what
// clients accept (Claude Code cuts tool results at about 25,000 tokens by default). docs/05#large-songs.

import type { Song } from '@fretline/song-core';
import { ToolError } from './errors.ts';

/** Songs whose compact JSON is longer than this come back as an outline (≈ 15,000 tokens). */
export const LARGE_SONG_CHARS = 60_000;

type Section = { id?: unknown; name?: unknown; bars?: unknown[] };

const sectionsOf = (song: Song): Section[] => (Array.isArray(song.sections) ? (song.sections as Section[]) : []);

/** Everything but the bars: what Claude needs to pick a section and to write patch paths. */
export function songOutline(song: Song) {
  const { sections: _sections, patterns, ...rest } = song as Song & { patterns?: Record<string, unknown> };
  return {
    ...rest,
    patterns: Object.keys(patterns ?? {}),
    sections: sectionsOf(song).map((s, index) => ({
      index,
      id: s.id,
      ...(typeof s.name === 'string' ? { name: s.name } : {}),
      bars: Array.isArray(s.bars) ? s.bars.length : 0,
      chars: JSON.stringify(s).length,
    })),
  };
}

/** One section by id, with its index (for patch paths) and the patterns its bars use. */
export function songSection(song: Song, sectionId: string) {
  const all = sectionsOf(song);
  const index = all.findIndex((s) => s.id === sectionId);
  if (index < 0) throw new ToolError('E_NOT_FOUND', `No section "${sectionId}" in this song.`, { sections: all.map((s) => s.id) });
  const section = all[index]!;
  const used = new Set<string>();
  JSON.stringify(section, (k, v) => {
    if (k === 'pattern' && typeof v === 'string') used.add(v);
    return v;
  });
  const patterns = (song as Song & { patterns?: Record<string, unknown> }).patterns ?? {};
  return {
    sectionIndex: index,
    section,
    patterns: Object.fromEntries([...used].filter((p) => p in patterns).map((p) => [p, patterns[p]])),
  };
}
