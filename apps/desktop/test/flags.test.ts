import { describe, expect, test } from 'bun:test';
import { flagBox, flagFont, flagRoom } from '../src/views/flags.ts';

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
  test('as wide as there is room for: to the next flag, to the end of the row, and over its own text', () => {
    const rowEnd = 1000;
    const flags = [
      { box: box(0, 50), rowEnd },
      { box: box(200, 50), rowEnd },
      // At the end of a row, with a text that goes over it.
      { box: box(960, 80), rowEnd },
      // The next row doesn't count.
      { box: box(300, 50, 200), rowEnd },
    ];
    expect(flagRoom(flags, 1020)).toEqual([197, 757, 60, 700]);
  });
});
