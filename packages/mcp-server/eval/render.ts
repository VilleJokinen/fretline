// The run's latest song, and the compact tab rendering (from src/tab.ts) for the judge and critic.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Song } from '@fretline/song-core';

export { renderSong } from '../src/tab.ts';

export function latestSong(home: string): Song | null {
  const lib = join(home, 'library');
  if (!existsSync(lib)) return null;
  let best: { t: string; song: Song } | null = null;
  for (const id of readdirSync(lib)) {
    const f = join(lib, id, 'song.json');
    if (!existsSync(f)) continue;
    const song = JSON.parse(readFileSync(f, 'utf8')) as Song;
    const t = String(song.meta?.updatedAt ?? '');
    if (!best || t > best.t) best = { t, song };
  }
  return best?.song ?? null;
}
