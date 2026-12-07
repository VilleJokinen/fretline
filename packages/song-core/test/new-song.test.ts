import { describe, expect, test } from 'bun:test';
import { type Song, BASS_TUNINGS, GUITAR_TUNINGS, newSong, validate } from '../src/index.ts';

const errors = (s: Song) => validate(s).diagnostics.filter((d) => d.severity === 'error');

describe('newSong', () => {
  test('valid in every time signature and tuning the dialog offers', () => {
    for (const ts of [
      [4, 4],
      [3, 4],
      [2, 4],
      [6, 8],
      [7, 8],
      [5, 4],
      [12, 8],
    ] as [number, number][]) {
      for (const tuning of Object.values(GUITAR_TUNINGS)) {
        expect(errors(newSong({ title: 'T', kind: 'guitar', tuning, tempo: 120, timeSignature: ts, bars: 8 }))).toEqual([]);
      }
    }
    for (const tuning of Object.values(BASS_TUNINGS)) {
      expect(errors(newSong({ title: 'B', kind: 'bass', tuning, tempo: 90, timeSignature: [4, 4], bars: 4 }))).toEqual([]);
    }
  });

  test('clamps tempo and bar count, defaults an empty title', () => {
    const s = newSong({ title: '  ', kind: 'guitar', tuning: GUITAR_TUNINGS['Standard E']!, tempo: 9999, timeSignature: [4, 4], bars: 0 });
    expect(s.meta.title).toBe('Untitled');
    expect(s.tempo).toBe(400);
    expect(s.sections![0]!.bars).toHaveLength(1);
  });
});
