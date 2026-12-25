import type { PracticeDay } from '@fretline/song-core';

/** A day of this week, Monday first; `minutes` is null for one that is still to come. */
export interface WeekDay {
  name: string;
  minutes: number | null;
  today: boolean;
}

const NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** This week from the last seven days (today last): what is from last week is left out. */
export function thisWeek(last: readonly PracticeDay[]): WeekDay[] {
  const now = last.at(-1);
  // At noon, so that no time zone moves it to another day.
  const today = now ? (new Date(`${now.day}T12:00:00`).getDay() + 6) % 7 : 0;
  return NAMES.map((name, i) => ({
    name,
    minutes: i > today ? null : (last[last.length - 1 - today + i]?.minutes ?? 0),
    today: i === today,
  }));
}

/** "48 min", "1 h", "1 h 48 min". */
export function hoursAndMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h && `${h} h`, (m || !h) && `${m} min`].filter(Boolean).join(' ');
}
