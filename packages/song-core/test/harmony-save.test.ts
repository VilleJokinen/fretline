import { describe, expect, test } from 'bun:test';
import { EditError } from '../src/edit/types.ts';
import { analyzeChords, analyzeKeys, saveHarmonyAnnotations } from '../src/harmony/index.ts';
import type { Song } from '../src/schema.ts';
import { validate } from '../src/validate.ts';

const song = (): Song => ({
  format: 'fretline.song',
  version: 1,
  meta: { title: 'Save test', author: 'user' },
  tempo: 120,
  timeSignature: [4, 4],
  tracks: [{ id: 'g', name: 'Guitar', kind: 'guitar', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'] }],
  sections: [
    {
      id: 'a',
      name: 'A',
      bars: [0, 1].map(() => ({
        tracks: { g: { beats: [2, 3, 4, 5].map((s) => ({ d: 4, notes: [{ s, f: 0 }] })) } },
      })),
    },
  ],
});

describe('saveHarmonyAnnotations', () => {
  test('writes a section key', () => {
    const out = saveHarmonyAnnotations(song(), { track: 'g', keys: { a: 'E dorian' } });
    expect(out.sections[0]!.key).toBe('E dorian');
    expect(analyzeKeys(out).sections[0]!.source).toBe('section');
    expect(validate(out).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  });

  test('refuses a key it cannot read and a section that is not there', () => {
    expect(() => saveHarmonyAnnotations(song(), { track: 'g', keys: { a: 'banana' } })).toThrow(EditError);
    expect(() => saveHarmonyAnnotations(song(), { track: 'g', keys: { nope: 'Am' } })).toThrow(EditError);
  });

  test('writes chord labels on the beat that holds the offset, and removes them with ""', () => {
    const withChord = saveHarmonyAnnotations(song(), { track: 'g', chords: [{ bar: 1, offset: 0, symbol: 'Em' }] });
    expect(withChord.sections[0]!.bars[1]!.tracks!.g!.beats![0]!.chord).toBe('Em');
    const labels = analyzeChords(withChord).filter((c) => c.source === 'label');
    expect(labels.some((c) => c.symbol === 'Em' && c.bar === 1)).toBe(true);
    const cleared = saveHarmonyAnnotations(withChord, { track: 'g', chords: [{ bar: 1, offset: 0, symbol: '' }] });
    expect(cleared.sections[0]!.bars[1]!.tracks!.g!.beats![0]!.chord).toBeUndefined();
  });

  test('an offset inside a beat goes to that beat', () => {
    const out = saveHarmonyAnnotations(song(), { track: 'g', chords: [{ bar: 0, offset: 1, symbol: 'G' }] });
    expect(out.sections[0]!.bars[0]!.tracks!.g!.beats![0]!.chord).toBe('G');
  });
});
