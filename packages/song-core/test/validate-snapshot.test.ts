// validateSnapshot skips the bars it has seen; its answer must be validate's, to the letter.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateLongSong } from '../../fixtures/scripts/generate-long.ts';
import { validate, validateSnapshot, type Song } from '../src/index.ts';

const FIXTURES = join(import.meta.dir, '../../fixtures');
const songs = ['valid', 'invalid'].flatMap((dir) =>
  readdirSync(join(FIXTURES, dir))
    .filter((f) => f.endsWith('.json'))
    .flatMap((f) => {
      try {
        const song = JSON.parse(readFileSync(join(FIXTURES, dir, f), 'utf8')) as Song;
        return song && typeof song === 'object' ? [[`${dir}/${f}`, song] as const] : [];
      } catch {
        return [];
      }
    }),
);

/** Nothing may write into a song that is checked without being copied. */
const freeze = <T>(x: T): T => {
  if (x && typeof x === 'object') {
    Object.values(x).forEach(freeze);
    Object.freeze(x);
  }
  return x;
};
const same = (song: Song) => {
  const full = validate(structuredClone(song));
  for (const again of [validateSnapshot(song), validateSnapshot(song)]) {
    expect(again.ok).toBe(full.ok);
    expect(again.diagnostics).toEqual(full.diagnostics);
    expect(again.song).toEqual(full.song);
  }
};

describe('validateSnapshot', () => {
  test.each(songs)('says what validate says: %s', (_, song) => same(freeze(structuredClone(song))));

  test('a changed bar is looked at, among bars seen before', () => {
    // The long song's first sections and bars: enough bars to be seen before, and quick to check in full.
    const long = generateLongSong() as unknown as Song;
    const song = freeze({ ...long, sections: long.sections.slice(0, 3).map((s) => ({ ...s, bars: s.bars.slice(0, 8) })) } as Song);
    expect(validate(structuredClone(song)).ok).toBe(true);
    same(song);
    const [first, ...rest] = song.sections;
    const [bar, ...bars] = first!.bars;
    for (const bad of [{ ...bar, tempo: 5 }, { ...bar, nonsense: true }, { ...bar, marker: 'x'.repeat(200) }, null]) {
      const next = { ...song, sections: [{ ...first!, bars: [bad, ...bars] }, ...rest] } as Song;
      expect(validateSnapshot(next).ok).toBe(false);
      same(next);
    }
    // The rest of the song is looked at every time.
    same({ ...song, tempo: 9999 });
    same({ ...song, sections: [{ ...first!, bars: [] }, ...rest] });
  });
});
