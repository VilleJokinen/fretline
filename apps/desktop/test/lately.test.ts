import { expect, test } from 'bun:test';
import type { StatsEvent } from '@fretline/song-core';
import { lately } from '../src/practice/furthest.ts';

const pass = (grade: 'good' | 'bad' | null, section = 'solo', fromBar = 1, toBar = 2) =>
  ({ t: '2026-12-01T10:00:00Z', e: 'pass', range: { section, fromBar, toBar }, bpm: 60, grade }) as StatsEvent;
const solo = { part: 'solo', firstBar: 1, lastBar: 2 };

test('lately: the last six answered passes over exactly those bars', () => {
  expect(lately([], solo)).toBe(null);
  // Not answered, another part, other bars.
  expect(lately([pass(null), pass('bad', 'verse'), pass('bad', 'solo', 1, 4)], solo)).toBe(null);
  expect(lately([pass('bad'), pass('good')], solo)).toEqual({ bad: 1, of: 2 });
  const older = [pass('bad'), pass('bad')];
  expect(lately([...older, pass('good'), pass('bad'), pass(null), pass('good'), pass('good'), pass('bad'), pass('good')], solo)).toEqual({
    bad: 2,
    of: 6,
  });
});
