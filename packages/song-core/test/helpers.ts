import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

export const FIXTURES = join(import.meta.dir, '../../fixtures');

export interface Fixture {
  name: string;
  file: string;
  json: Record<string, unknown>;
}

export function loadFixtures(dir: 'valid' | 'invalid'): Fixture[] {
  const root = join(FIXTURES, dir);
  return readdirSync(root)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => ({ name: basename(f, '.json'), file: join(root, f), json: JSON.parse(readFileSync(join(root, f), 'utf8')) }));
}

/** A small valid song to mutate in unit tests. */
export function baseSong(): any {
  return {
    format: 'fretline.song',
    version: 1,
    meta: { title: 'Test', author: 'user' },
    tempo: 120,
    timeSignature: [4, 4],
    tracks: [{ id: 'gtr', name: 'Guitar', kind: 'guitar', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'] }],
    sections: [
      {
        id: 'a',
        name: 'A',
        bars: [{ tracks: { gtr: { beats: [{ d: 1, notes: [{ s: 6, f: 0 }] }] } } }],
      },
    ],
  };
}
