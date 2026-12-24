import { describe, expect, test } from 'bun:test';
import { generateLongSong } from '../../fixtures/scripts/generate-long.ts';
import { histograms, parseKey, songHistogram, sureKey } from '../src/harmony/index.ts';
import type { Song } from '../src/schema.ts';
import { summaryOf, type SongSummary } from '../src/summary.ts';
import { validate } from '../src/validate.ts';
import { tuneSong } from './harmony-tune.ts';
import { CORPUS } from './harmony-corpus.ts';
import { baseSong, loadFixtures } from './helpers.ts';

const bar = (over = {}) => ({ tracks: { gtr: { beats: [{ d: 1, notes: [{ s: 6, f: 0 }] }] } }, ...over });
const section = (id: string, name: string, bars: number, over = {}) => ({
  id,
  name,
  bars: Array.from({ length: bars }, () => bar()),
  ...over,
});
const song = (sections: unknown[], over = {}): Song => {
  const s = { ...baseSong(), sections, ...over } as Song;
  expect(validate(s).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return s;
};
const shape = (s: SongSummary | null) => s!.parts.map((p) => [p.name, p.share]);

describe('summaryOf', () => {
  test('repeats are one part and count in the time; the arrangement gives the order', () => {
    const s = summaryOf(
      song([section('v', 'Verse', 2), section('c', 'Chorus', 1, { repeat: 4 })], { arrangement: ['v', 'c', 'v', 'v'], tempo: 120 }),
    );
    expect(shape(s)).toEqual([
      ['Verse', 0.2],
      ['Chorus', 0.4],
      ['Verse', 0.4],
    ]);
    expect(s).toMatchObject({ bars: 10, lengthMs: 20_000, tempo: 120, meter: [4, 4] });
  });

  test('a change of speed or meter: shares go by time, tempo and meter are those at the start', () => {
    const slow = { ...section('b', 'Bridge', 2), bars: [bar({ tempo: 60 }), bar()] };
    const s = summaryOf(song([section('a', 'Verse', 4), slow]));
    expect(shape(s)).toEqual([
      ['Verse', 0.5],
      ['Bridge', 0.5],
    ]);
    expect(s).toMatchObject({ tempo: 120, lengthMs: 16_000 });
    const first = { ...section('a', 'Verse', 1), bars: [{ tempo: 90, timeSignature: [3, 4] }] };
    expect(summaryOf(song([first]))).toMatchObject({ tempo: 90, meter: [3, 4], lengthMs: 2000 });
  });

  test('an empty song has its bars and no key; one that plays nothing has no summary', () => {
    const s = summaryOf(song([{ id: 'a', name: 'Verse', bars: [{}, {}] }]));
    expect(s).toEqual({ parts: [{ name: 'Verse', share: 1 }], key: null, tempo: 120, meter: [4, 4], bars: 2, lengthMs: 4000 });
    expect(summaryOf({ ...baseSong(), arrangement: ['gone'] } as Song)).toBeNull();
  });

  test('drums only: parts, no key', () => {
    const drums = loadFixtures('valid').find((f) => f.name === 'drums-all-pieces')!.json as unknown as Song;
    expect(summaryOf(drums)).toMatchObject({ key: null, parts: [{ name: 'Kit', share: 1 }] });
  });

  test('a file with a runaway repeat is refused at once', () => {
    expect(summaryOf({ ...baseSong(), sections: [section('a', 'A', 1, { repeat: 1e12 })] } as Song)).toBeNull();
  });

  for (const f of loadFixtures('valid'))
    test(`${f.name}: parts in order, shares that add up to 1`, () => {
      const s = f.json as unknown as Song;
      const got = summaryOf(s)!;
      expect(got.parts.reduce((n, p) => n + p.share, 0)).toBeCloseTo(1, 10);
      const names = (s.arrangement ?? s.sections.map((x) => x.id)).map((id) => s.sections.find((x) => x.id === id)!.name);
      expect(got.parts.map((p) => p.name)).toEqual(names);
      expect(got.lengthMs).toBe(Math.round(validate(s).expanded!.totalSeconds * 1000));
      expect(JSON.parse(JSON.stringify(got))).toEqual(got);
    });
});

describe('the key', () => {
  test('the song’s own, spelled as written', () => {
    const own = (key: string) => summaryOf({ ...baseSong(), key } as Song)!.key;
    expect(['F# minor', 'gb', 'E dorian', 'Bbm', 'C♯m', 'A harmonic minor'].map(own)).toEqual([
      'F#m',
      'Gb',
      'E dorian',
      'Bbm',
      'C#m',
      'A harmonic minor',
    ]);
    // Not a key: as if there were none.
    expect(own('loud')).toBeNull();
  });

  test('sections that name one key give it to the song, different ones none', () => {
    const keyed = (...keys: (string | undefined)[]) =>
      summaryOf({ ...baseSong(), sections: keys.map((key, i) => section(`s${i}`, 'A', 8, key ? { key } : {})) } as Song)!.key;
    expect(keyed('Em', 'E minor')).toBe('Em');
    expect(keyed('Em', 'G')).toBeNull();
    expect(keyed('D', undefined)).toBeNull();
  });

  test('of the bundled songs, only those without doubt get one from the finder', () => {
    const keys = Object.fromEntries(loadFixtures('valid').map((f) => [f.name, summaryOf(f.json as unknown as Song)!.key]));
    expect(keys).toEqual({
      // Their own.
      'claude-m0-backing-track': 'Am',
      'claude-m0-three-section-song': 'Em',
      'seven-string': 'Bm',
      // Found: a pentatonic drill on A, and a drop D gallop with an F.
      'claude-m0-speed-exercise': 'Am',
      'claude-m0-riff': 'Dm',
      // Chromatic riffs on a low C#, and technique sheets that aren't in any key.
      'claude-m0-seven-eight': null,
      'riff-drop-c-sharp': null,
      'all-techniques': null,
      'drums-all-pieces': null,
      minimal: null,
      'tempo-and-ts-changes': null,
      'tuplets-and-dots': null,
    });
  });

  test('on tunes with a known key: never a wrong one, and one for most of them', () => {
    let found = 0;
    for (const parts of [['melody', 'backing'], ['melody'], ['backing']] as const)
      for (const t of CORPUS) {
        const got = summaryOf(tuneSong(t, parts))!.key;
        if (!got) continue;
        found++;
        const want = parseKey(t.key)!;
        const minor = !['major', 'mixolydian'].includes(want.mode);
        expect({ t: t.title, key: parseKey(got) }).toEqual({ t: t.title, key: { tonic: want.tonic, mode: minor ? 'minor' : 'major' } });
      }
    expect(found).toBeGreaterThanOrEqual(24);
  });

  test('songHistogram counts what the key finder counts', () => {
    const songs = [
      ...loadFixtures('valid').map((f) => f.json as unknown as Song),
      ...CORPUS.map((t) => tuneSong(t, ['melody', 'backing'])),
      { ...generateLongSong(), sections: (generateLongSong().sections as unknown[]).slice(0, 4) } as unknown as Song,
    ];
    for (const s of songs) {
      const want = histograms(s).song;
      const got = songHistogram(s);
      expect({ ...got, pcs: 0, total: 0 }).toEqual({ ...want, pcs: 0, total: 0 });
      got.pcs.forEach((w, i) => expect(w).toBeCloseTo(want.pcs[i]!, 6));
      expect(got.total).toBeCloseTo(want.total, 6);
    }
    expect(sureKey(songHistogram({ ...baseSong(), tracks: [] } as Song))).toBeNull();
  });
});
