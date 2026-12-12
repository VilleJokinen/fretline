// Stable ids for live shared editing (docs/22-shared-projects.md, ADR 0011).
//
// Bars get an optional random `id` so a shared song can address a bar no matter how many bars
// are inserted before it. Edit ops keep ids and never copy them; `assignBarIds` gives every bar
// without one a fresh id (and re-ids a repeated id) before a song is shared.

import type { Bar, Song } from '../schema.ts';

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

/** `n` random base-36 characters from the platform CSPRNG. */
export function randomId(n = 10): string {
  const bytes = new Uint8Array(n);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += ALPHABET[b % 36];
  return out;
}

/** A new bar id: 10 base-36 characters (~51 bits), so ids made on different machines don't collide. */
export const newBarId = (): string => randomId(10);

/**
 * Every bar gets an id: bars without one get `gen()`, and a repeated id is kept on its first bar
 * (in section order) and replaced on the later ones. Returns the same object when nothing changed.
 */
export function assignBarIds(song: Song, gen: () => string = newBarId): Song {
  const seen = new Set<string>();
  let changed = false;
  const fresh = (): string => {
    for (;;) {
      const id = gen();
      if (!seen.has(id)) return id;
    }
  };
  const sections = song.sections.map((sec) => {
    let secChanged = false;
    const bars = sec.bars.map((bar): Bar => {
      if (bar.id !== undefined && !seen.has(bar.id)) {
        seen.add(bar.id);
        return bar;
      }
      const id = fresh();
      seen.add(id);
      secChanged = true;
      return { id, ...withoutId(bar) };
    });
    if (!secChanged) return sec;
    changed = true;
    return { ...sec, bars };
  });
  return changed ? { ...song, sections } : song;
}

/** The song without any bar ids (for export to people who don't share it). */
export function stripBarIds(song: Song): Song {
  if (!song.sections.some((s) => s.bars.some((b) => b.id !== undefined))) return song;
  return { ...song, sections: song.sections.map((s) => ({ ...s, bars: s.bars.map(withoutId) })) };
}

function withoutId(bar: Bar): Bar {
  const { id: _id, ...rest } = bar;
  return rest;
}
