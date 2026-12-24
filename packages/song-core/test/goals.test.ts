import { expect, test } from 'bun:test';
import { dailyGoal, goalProgress, lastWeek, playedByDay, sumByDay } from '../src/goals.ts';
import { aggregateStats, foldStats, emptySummary, type PracticeStats, type StatsEvent } from '../src/stats.ts';

const stats = (clean: Record<string, number | null>): PracticeStats => ({
  totals: { sessions: 1, playedMinutes: 1, lastPracticed: '2026-12-04' },
  sections: Object.entries(clean).map(([section, maxCleanBpm]) => ({
    section,
    passes: 3,
    goodRate: 1,
    maxCleanBpm,
    maxAttemptedBpm: maxCleanBpm,
    trend7d: null,
    badHotspots: [],
  })),
  suggestedFocus: [],
});

test('goalProgress: slowest clean section against the target, user target first', () => {
  const s = stats({ riff: 150, chorus: 120, bridge: null });
  expect(goalProgress(s, {})).toBeNull();
  expect(goalProgress(s, { songBpm: 160 })).toEqual({
    targetBpm: 160,
    source: 'song',
    cleanBpm: 120,
    progress: 0.75,
    sections: [
      { section: 'chorus', cleanBpm: 120, progress: 0.75 },
      { section: 'riff', cleanBpm: 150, progress: 0.94 },
    ],
  });
  const user = goalProgress(s, { songBpm: 160, userBpm: 100 })!;
  expect(user).toMatchObject({ targetBpm: 100, source: 'user', progress: 1 });
  expect(goalProgress(stats({ riff: null }), { songBpm: 160 })).toMatchObject({ cleanBpm: null, progress: 0, sections: [] });
});

const day = (d: number, h: number) => new Date(2026, 11, d, h).toISOString();
const session = (d: number, minutes: number): StatsEvent[] => [
  { t: day(d, 9), e: 'session_start' },
  { t: day(d, 10), e: 'session_end', playedMs: minutes * 60_000 },
];

test('daily goal and streak', () => {
  const evs = [...session(1, 25), ...session(2, 10), ...session(2, 12), ...session(3, 30), ...session(4, 5)];
  const byDay = playedByDay(evs, null);
  expect(byDay.get('2026-12-02')).toBe(22 * 60_000);
  // Today (4th) not met yet: the streak runs to yesterday.
  expect(dailyGoal(byDay, 20, '2026-12-04')).toEqual({ goalMinutes: 20, todayMinutes: 5, streak: 3, metToday: false });
  // The live session's time counts towards today.
  expect(dailyGoal(byDay, 20, '2026-12-04', 15 * 60_000)).toMatchObject({ todayMinutes: 20, streak: 4, metToday: true });
  expect(dailyGoal(byDay, 20, '2026-12-06').streak).toBe(0);
  expect(dailyGoal(byDay, 0, '2026-12-04').streak).toBe(0);
  // Several songs add up.
  const other = playedByDay(session(4, 16), null);
  expect(dailyGoal(sumByDay([byDay, other]), 20, '2026-12-04').streak).toBe(4);
});

test('playedByDay reads compacted days and skips log lines already in the summary', () => {
  const evs = [...session(1, 25), ...session(2, 10)];
  const summary = foldStats(emptySummary(), evs.slice(0, 2));
  const utc = (t: string) => t.slice(0, 10);
  const byDay = playedByDay(evs, summary, utc);
  expect([...byDay.values()].reduce((a, b) => a + b)).toBe(35 * 60_000);
  expect(aggregateStats(evs, { summary }).totals.playedMinutes).toBe(35);
});

test('lastWeek: seven local days, today last, over the turn of a month, with the session in progress', () => {
  const min = 60_000;
  const days = new Map([
    ['2026-11-24', 90 * min],
    ['2026-11-28', 10.9 * min],
    ['2026-12-03', 5 * min],
  ]);
  expect(lastWeek(days, '2026-12-03', 2 * min)).toEqual([
    { day: '2026-11-27', minutes: 0 },
    { day: '2026-11-28', minutes: 10 },
    { day: '2026-11-29', minutes: 0 },
    { day: '2026-11-30', minutes: 0 },
    { day: '2026-12-01', minutes: 0 },
    { day: '2026-12-02', minutes: 0 },
    { day: '2026-12-03', minutes: 7 },
  ]);
  expect(lastWeek(new Map(), '2026-12-03').every((d) => d.minutes === 0)).toBe(true);
});
