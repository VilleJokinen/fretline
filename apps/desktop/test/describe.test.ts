import { describe, expect, test } from 'bun:test';
import { barNotes, tuningWords } from '../src/player/describe.ts';

const note = (string: number, fret: number, more: { dead?: boolean; tie?: boolean } = {}) => ({
  string,
  fret,
  dead: false,
  tie: false,
  ...more,
});

describe('the tab in words', () => {
  test('tuning is read from the lowest string up', () => {
    expect(tuningWords([63, 58, 54, 49, 44, 37])).toBe('C# G# C# F# A# D#');
  });

  test('a bar lists its own beats, without held notes', () => {
    const beats = [
      { ms: 0, durMs: 500, notes: [note(6, 0)] },
      { ms: 500, durMs: 500, notes: [note(5, 2), note(4, 2)] },
      { ms: 1000, durMs: 500, notes: [note(5, 2, { tie: true })] },
      { ms: 1500, durMs: 500, notes: [note(3, 7, { dead: true })] },
      { ms: 2000, durMs: 500, notes: [note(1, 12)] },
    ];
    expect(barNotes(beats, 0, 2000)).toBe('string 6 open; string 5 fret 2 and string 4 fret 2; string 3 muted');
    expect(barNotes(beats, 2000, 4000)).toBe('string 1 fret 12');
  });
});
