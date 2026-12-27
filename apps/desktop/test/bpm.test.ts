import { expect, test } from 'bun:test';
import { nextPercent, percentFor } from '../src/player/bpm.ts';

const shown = (tempo: number, percent: number) => Math.round((tempo * percent) / 100);

test('a typed number of beats goes to the nearest whole per cent', () => {
  expect(percentFor(118, 62)).toBe(53);
  expect(shown(118, 53)).toBe(63);
  expect(percentFor(120, 60)).toBe(50);
});

test('the arrows always go on to another number, to the ends of the range', () => {
  for (const tempo of [40, 73, 118, 140, 260])
    for (const by of [1, -1] as const) {
      let p = by === 1 ? 25 : 200;
      for (;;) {
        const next = nextPercent(tempo, p, by, 25, 200);
        if (next === p) break;
        expect(Math.sign(shown(tempo, next) - shown(tempo, p))).toBe(by);
        p = next;
      }
      expect(shown(tempo, p)).toBe(shown(tempo, by === 1 ? 200 : 25));
    }
});
