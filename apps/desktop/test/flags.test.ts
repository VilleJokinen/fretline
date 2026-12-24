import { describe, expect, test } from 'bun:test';
import { flagBox, flagFont, placeFlags } from '../src/views/flags.ts';

const box = (x: number, w: number, y = 0) => ({ x, y, w, h: 22 });

describe('flags', () => {
  test('22 high at 112 %, over the whole text', () => {
    expect(flagBox({ x: 100, y: 50, w: 40, h: 19 })).toEqual({ x: 92, y: 47, w: 56, h: 22 });
    expect(flagFont(22)).toBe(13);
  });
  test('as large as the zoom makes the score, with text of 12 px at least from 100 % on', () => {
    expect(flagBox({ x: 100, y: 50, w: 80, h: 38 }).h).toBe(44);
    expect(flagFont(flagBox({ x: 0, y: 0, w: 1, h: 17 }).h)).toBe(12);
    expect(flagFont(11)).toBe(6.5);
  });
  test('it never starts left of the page', () => {
    expect(flagBox({ x: 3, y: 0, w: 40, h: 19 }).x).toBe(0);
  });
  const at = (x: number, w: number, wide: number, y = 0) => ({ box: box(x, w, y), wide, rowEnd: 1000 });
  test('as wide as the label, and at least as its text', () => {
    expect(placeFlags([at(100, 50, 70), at(300, 90, 70)], [], 1020)).toEqual([
      { x: 100, w: 70 },
      { x: 300, w: 90 },
    ]);
  });
  test('it never runs into the next flag in its row: a long name is cut, also when its own text goes on', () => {
    expect(placeFlags([at(100, 300, 280), at(250, 50, 60), at(200, 50, 60, 100)], [], 1020)[0]).toEqual({ x: 92, w: 155 });
  });
  test('it stays off the other texts beside it, and moves a little to the left for that', () => {
    const bend = { x: 142, y: 2, w: 20, h: 17 };
    expect(placeFlags([at(100, 40, 45)], [bend], 1020)).toEqual([{ x: 95, w: 45 }]);
    expect(placeFlags([at(100, 40, 45)], [{ ...bend, x: 78 }], 1020)).toEqual([{ x: 100, w: 45 }]);
    expect(placeFlags([at(100, 40, 45)], [{ ...bend, x: 85 }], 1020)).toEqual([{ x: 107, w: 45 }]);
    // What is above or below doesn't count, also when the lines of text just meet.
    expect(placeFlags([at(100, 40, 45)], [{ ...bend, y: 20 }], 1020)).toEqual([{ x: 100, w: 45 }]);
  });
  test('at the end of a row it goes on only as far as its text, and never out of the score', () => {
    expect(placeFlags([at(960, 30, 90)], [], 1100)).toEqual([{ x: 952, w: 48 }]);
    expect(placeFlags([at(960, 200, 90)], [], 1020)).toEqual([{ x: 952, w: 68 }]);
  });
});
