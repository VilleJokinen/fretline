import { describe, expect, test } from 'bun:test';
import { SentRanges } from '../src/player/ownRanges';

const a = { startTick: 0, endTick: 100 };
const b = { startTick: 100, endTick: 200 };

describe('SentRanges', () => {
  test('a late report of an older range is still ours', () => {
    const s = new SentRanges();
    s.add(a);
    s.add(b);
    expect(s.takeEcho(a)).toBe(true);
    expect(s.takeEcho(b)).toBe(true);
  });

  test('a range is ours once; after that it is the user selecting it', () => {
    const s = new SentRanges();
    s.add(a);
    expect(s.takeEcho(a)).toBe(true);
    expect(s.takeEcho(a)).toBe(false);
  });

  test('a report that never came does not stay behind a later one', () => {
    const s = new SentRanges();
    s.add(a);
    s.add(b);
    expect(s.takeEcho(b)).toBe(true);
    expect(s.takeEcho(a)).toBe(false);
  });
});
