// This week on Home: Monday to Sunday from the last seven days, without last week's (practice/week.ts).
import { describe, expect, test } from 'bun:test';
import { lastWeek } from '@fretline/song-core';
import { hoursAndMinutes, thisWeek } from '../src/practice/week.ts';

/** 1 minute on the 1st of the month, 2 on the 2nd and so on. */
const days = new Map(Array.from({ length: 31 }, (_, i) => [`2026-12-${String(i + 1).padStart(2, '0')}`, (i + 1) * 60_000]));
const week = (today: string) => thisWeek(lastWeek(days, today));

describe('this week', () => {
  test('from Monday to today; what is to come is empty and last week is left out', () => {
    // A Wednesday.
    const w = week('2026-12-23');
    expect(w.map((d) => d.minutes)).toEqual([21, 22, 23, null, null, null, null]);
    expect(w.filter((d) => d.today).map((d) => d.name)).toEqual(['Wednesday']);
  });
  test('on a Monday and on a Sunday', () => {
    expect(week('2026-12-21').map((d) => d.minutes)).toEqual([21, null, null, null, null, null, null]);
    expect(week('2026-12-27').map((d) => d.minutes)).toEqual([21, 22, 23, 24, 25, 26, 27]);
  });
  test('before it is read', () => {
    expect(thisWeek([]).map((d) => d.minutes)).toEqual([0, null, null, null, null, null, null]);
  });
  test('its length in words', () => {
    expect([0, 48, 60, 108].map(hoursAndMinutes)).toEqual(['0 min', '48 min', '1 h', '1 h 48 min']);
  });
});
