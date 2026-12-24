// Key detection on public-domain tunes (test/harmony-corpus.ts): the tuning set for telling a
// minor key from its relative major (docs/21, H2). With the accompaniment every tonic must be
// right; the bare melody is harder (Jingle Bells' chorus sits on B and ends on D), so a floor.

import { describe, expect, test } from 'bun:test';
import { analyzeKeys, parseKey, scaleOf, type Key } from '../src/harmony/index.ts';
import { validate } from '../src/validate.ts';
import { CORPUS } from './harmony-corpus.ts';
import { tuneSong } from './harmony-tune.ts';

const pcs = (k: Key) => [...scaleOf(k)].sort((a, b) => a - b).join();

describe('key detection corpus', () => {
  test('every tune is a valid song', () => {
    for (const t of CORPUS)
      expect(validate(tuneSong(t, ['melody', 'backing'])).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  });

  test('with accompaniment: every tonic and every major/minor scale is right', () => {
    for (const t of CORPUS) {
      const want = parseKey(t.key)!;
      const got = analyzeKeys(tuneSong(t, ['melody', 'backing'])).song.inferred!;
      expect({ title: t.title, tonic: got.key.tonic }).toEqual({ title: t.title, tonic: want.tonic });
      if (want.mode === 'major' || want.mode === 'minor')
        expect([want.mode, want.mode === 'minor' ? 'harmonic minor' : 'major']).toContain(got.key.mode);
    }
  });

  test('melody only: at least 13 of 15 tonics', () => {
    const right = CORPUS.filter((t) => analyzeKeys(tuneSong(t, ['melody'])).song.inferred!.key.tonic === parseKey(t.key)!.tonic);
    expect(right.length).toBeGreaterThanOrEqual(13);
  });

  test('modes: Dorian and Mixolydian tunes get their own scale from the melody', () => {
    for (const title of ['Scarborough Fair', 'Old Joe Clark']) {
      const t = CORPUS.find((x) => x.title === title)!;
      expect(pcs(analyzeKeys(tuneSong(t, ['melody'])).song.inferred!.key)).toBe(pcs(parseKey(t.key)!));
    }
  });
});
