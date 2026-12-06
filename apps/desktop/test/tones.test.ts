import { describe, expect, test } from 'bun:test';
import { INSTRUMENT_NAMES, INSTRUMENTS } from '@fretline/song-core';
import { TONE_GROUPS, toneLabel, toneOfProgram } from '../src/player/tones.ts';

describe('tones', () => {
  test('every non-drum preset is offered exactly once', () => {
    const offered = TONE_GROUPS.flatMap((g) => g.tones.map((t) => t.name));
    expect(new Set(offered).size).toBe(offered.length);
    expect(offered.sort()).toEqual(INSTRUMENT_NAMES.filter((n) => n !== 'drums').sort());
  });
  test('programs map back to presets', () => {
    expect(toneOfProgram(INSTRUMENTS.nylon_guitar)).toBe('nylon_guitar');
    expect(toneOfProgram(120)).toBeNull();
    expect(toneLabel(30)).toBe('Distortion');
    expect(toneLabel(120)).toBe('Original (GM 121)');
  });
});
