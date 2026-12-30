import { describe, expect, test } from 'bun:test';
import { dbOf, dbText, share } from '../src/components/tracks/level.ts';
import { signed, typedNumber } from '../src/components/tracks/number.ts';

describe('numbers in the panel of Tracks', () => {
  test('are written with a real minus and one decimal at most', () => {
    expect([-12, 0, 3.5, -2.7000000000000002, -0.04].map((n) => signed(n))).toEqual(['−12', '0', '3.5', '−2.7', '0']);
    expect([12, 0, -1].map((n) => signed(n, true))).toEqual(['+12', '0', '−1']);
  });

  test('are read as they are written, and as people type them', () => {
    expect(['−12 ms', '-12', '+3,5', ' 0.25 s', '120 BPM', '.5'].map(typedNumber)).toEqual([-12, -12, 3.5, 0.25, 120, 0.5]);
    for (const text of ['', 'ms', 'abc', '1 2', '1-2']) expect(typedNumber(text)).toBeNaN();
  });
});

test('the level: a meter from −60 to 0 dB', () => {
  expect(dbOf(0)).toBe(-Infinity);
  expect([dbOf(1), dbOf(0.1)].map(share)).toEqual([1, 2 / 3]);
  expect([share(-Infinity), dbText(-Infinity), dbText(-70), dbText(-12.2)]).toEqual([0, '−∞', '−∞', '−12']);
});
