import { describe, expect, test } from 'bun:test';
import {
  type Song,
  BASS_TUNINGS,
  bassPresetFor,
  bassPresetNames,
  GUITAR_TUNINGS,
  newSong,
  parsePitch,
  pitchName,
  toAlphaTex,
  validate,
} from '../src/index.ts';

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

  test('5-string bass: low B string accepts notes and reaches alphaTex', () => {
    for (const name of ['5-string', 'Eb 5-string', 'Drop A 5-string', 'High C 5-string']) {
      const tuning = BASS_TUNINGS[name]!;
      expect(tuning).toHaveLength(5);
      const s = newSong({ title: 'B5', kind: 'bass', tuning, tempo: 90, timeSignature: [4, 4], bars: 1 });
      expect(errors(s)).toEqual([]);
      expect(toAlphaTex(s).tex).toContain(`\\tuning (${tuning.map((p) => pitchName(parsePitch(p)!)).join(' ')})`);
    }
  });

  test('4/5-string bass switch keeps the tuning family', () => {
    expect(bassPresetFor('Standard', 5)).toBe('5-string');
    expect(bassPresetFor('Eb Standard', 5)).toBe('Eb 5-string');
    expect(bassPresetFor('Drop C', 5)).toBe('5-string');
    expect(bassPresetFor('5-string', 4)).toBe('Standard');
    expect(bassPresetFor('Drop A 5-string', 4)).toBe('Drop D');
    expect(bassPresetFor('High C 5-string', 4)).toBe('Standard');
    expect(bassPresetFor('Standard', 4)).toBe('Standard');
    expect(bassPresetNames(4)).not.toContain('5-string');
    expect(bassPresetNames(5)).toContain('High C 5-string');
  });
});
