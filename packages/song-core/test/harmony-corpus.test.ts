// Key detection on public-domain tunes (test/harmony-corpus.ts): the tuning set for telling a
// minor key from its relative major (docs/21, H2). With the accompaniment every tonic must be
// right; the bare melody is harder (Jingle Bells' chorus sits on B and ends on D), so a floor.

import { describe, expect, test } from 'bun:test';
import { analyzeKeys, parseKey, scaleOf, type Key } from '../src/harmony/index.ts';
import type { Beat, Song } from '../src/schema.ts';
import { validate } from '../src/validate.ts';
import { CORPUS, type CorpusTune } from './harmony-corpus.ts';

const beats = (bar: string): Beat[] =>
  bar
    .trim()
    .split(/\s+/)
    .map((tok) => {
      const [p, d] = tok.split('/');
      return p === 'r' ? { d: Number(d), rest: true } : { d: Number(d), pitches: p!.split('+') };
    });

function tuneSong(t: CorpusTune, backing: boolean): Song {
  const parts: Record<string, string[]> = backing ? { melody: t.melody, backing: t.backing } : { melody: t.melody };
  return {
    format: 'fretline.song',
    version: 1,
    meta: { title: t.title, author: 'user' },
    tempo: 100,
    timeSignature: t.timeSignature as Song['timeSignature'],
    tracks: Object.keys(parts).map((id) => ({ id, name: id, kind: 'keys' as const })),
    sections: [
      {
        id: 'a',
        name: 'A',
        bars: t.melody.map((_, i) => ({
          tracks: Object.fromEntries(Object.entries(parts).map(([id, b]) => [id, { beats: beats(b[i]!) }])),
        })),
      },
    ],
  };
}

const pcs = (k: Key) => [...scaleOf(k)].sort((a, b) => a - b).join();

describe('key detection corpus', () => {
  test('every tune is a valid song', () => {
    for (const t of CORPUS) expect(validate(tuneSong(t, true)).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  });

  test('with accompaniment: every tonic and every major/minor scale is right', () => {
    for (const t of CORPUS) {
      const want = parseKey(t.key)!;
      const got = analyzeKeys(tuneSong(t, true)).song.inferred!;
      expect({ title: t.title, tonic: got.key.tonic }).toEqual({ title: t.title, tonic: want.tonic });
      if (want.mode === 'major' || want.mode === 'minor')
        expect([want.mode, want.mode === 'minor' ? 'harmonic minor' : 'major']).toContain(got.key.mode);
    }
  });

  test('melody only: at least 13 of 15 tonics', () => {
    const right = CORPUS.filter((t) => analyzeKeys(tuneSong(t, false)).song.inferred!.key.tonic === parseKey(t.key)!.tonic);
    expect(right.length).toBeGreaterThanOrEqual(13);
  });

  test('modes: Dorian and Mixolydian tunes get their own scale from the melody', () => {
    for (const title of ['Scarborough Fair', 'Old Joe Clark']) {
      const t = CORPUS.find((x) => x.title === title)!;
      expect(pcs(analyzeKeys(tuneSong(t, false)).song.inferred!.key)).toBe(pcs(parseKey(t.key)!));
    }
  });
});
