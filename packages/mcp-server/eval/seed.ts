// Seed songs for edit cases: a fixture from packages/fixtures/valid, optionally without some tracks
// (the add_part cases remove the part they then ask Claude to write).

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Song } from '@fretline/song-core';

const fixtures = resolve(dirname(new URL(import.meta.url).pathname), '../../fixtures/valid');

/** The song without the given track ids: the tracks, their bar entries and patterns only they used. */
export function dropTracks(song: Song, ids: string[]): Song {
  if (!ids.length) return song;
  const s = structuredClone(song) as Song;
  const gone = new Set(ids);
  s.tracks = s.tracks.filter((t) => !gone.has(t.id));
  const used = new Set<string>();
  for (const sec of s.sections)
    for (const bar of sec.bars) {
      const tracks = (bar.tracks ?? {}) as Record<string, { pattern?: string } | undefined>;
      for (const id of ids) delete tracks[id];
      for (const e of Object.values(tracks)) if (e?.pattern) used.add(e.pattern);
    }
  if (s.patterns) {
    for (const p of Object.keys(s.patterns)) if (!used.has(p)) delete s.patterns[p];
    if (!Object.keys(s.patterns).length) delete s.patterns;
  }
  return s;
}

export function seedSong(c: { seed?: string; drop?: string[] }): Song | null {
  if (!c.seed) return null;
  return dropTracks(JSON.parse(readFileSync(join(fixtures, c.seed), 'utf8')) as Song, c.drop ?? []);
}
