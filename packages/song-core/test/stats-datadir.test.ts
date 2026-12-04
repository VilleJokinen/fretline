import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { resolveDataDir } from '../src/data-dir.ts';
import { aggregateStats, parseStatsLog, type StatsEvent } from '../src/stats.ts';

test('resolveDataDir matches the Tauri rules', () => {
  expect(resolveDataDir({ env: { FRETLINE_HOME: 'X:/lib' }, platform: 'win32', home: 'H' })).toBe('X:/lib');
  expect(resolveDataDir({ env: { FRETLINE_HOME: '', APPDATA: 'C:/R' }, platform: 'win32', home: 'H' })).toBe(
    join('C:/R', 'fi.villejokinen.fretline'),
  );
  expect(resolveDataDir({ env: {}, platform: 'darwin', home: '/u' })).toBe(
    join('/u', 'Library', 'Application Support', 'fi.villejokinen.fretline'),
  );
  expect(resolveDataDir({ env: { XDG_DATA_HOME: '/x' }, platform: 'linux', home: '/u' })).toBe(join('/x', 'fi.villejokinen.fretline'));
  expect(resolveDataDir({ env: {}, platform: 'linux', home: '/u' })).toBe(join('/u', '.local', 'share', 'fi.villejokinen.fretline'));
});

test('parseStatsLog skips junk', () => {
  expect(parseStatsLog('{"t":"x","e":"session_start"}\n\nnot json\n{"t":1}\n{"t":"y","e":"session_end","playedMs":1')).toHaveLength(1);
});

const pass = (day: number, bpm: number, grade: 'good' | 'bad', bar = 1): StatsEvent => ({
  t: new Date(Date.UTC(2026, 11, day, 10, bpm % 60)).toISOString(),
  e: 'pass',
  range: { section: 'riff', fromBar: bar, toBar: bar },
  bpm,
  grade,
});

test('aggregateStats: clean runs, hotspots, trend, since', () => {
  const evs: StatsEvent[] = [
    pass(1, 100, 'good'),
    pass(1, 101, 'good'),
    pass(1, 102, 'good'),
    pass(1, 120, 'bad', 3),
    pass(1, 121, 'bad', 3),
    pass(10, 110, 'good', 3),
    pass(10, 112, 'bad', 3),
    pass(10, 113, 'good'),
    pass(10, 114, 'good'),
    pass(10, 115, 'good'),
  ];
  const a = aggregateStats(evs);
  const riff = a.sections[0]!;
  expect(riff.passes).toBe(10);
  expect(riff.goodRate).toBe(0.7);
  expect(riff.maxCleanBpm).toBe(113);
  expect(riff.maxAttemptedBpm).toBe(121);
  expect(riff.trend7d).toBe('+13 bpm');
  expect(riff.badHotspots).toEqual([{ fromBar: 3, toBar: 3, badRate: 0.75 }]);
  expect(a.suggestedFocus).toEqual(['riff bar 3 above 113 bpm']);
  expect(aggregateStats(evs, { since: '2026-12-05' }).sections[0]!.passes).toBe(5);
  expect(aggregateStats([]).totals).toEqual({ sessions: 0, playedMinutes: 0, lastPracticed: null });
});

test('aggregateStats: an explicit "ungraded" pass is not a graded one', () => {
  const evs: StatsEvent[] = [
    { ...(pass(1, 100, 'good') as Extract<StatsEvent, { e: 'pass' }>), grade: 'ungraded' },
    { ...(pass(1, 101, 'good') as Extract<StatsEvent, { e: 'pass' }>), grade: undefined },
    pass(1, 102, 'bad'),
  ];
  const riff = aggregateStats(evs).sections[0]!;
  expect(riff.passes).toBe(3);
  expect(riff.goodRate).toBe(0);
});
