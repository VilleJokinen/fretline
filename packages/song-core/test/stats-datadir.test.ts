import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { resolveDataDir } from '../src/data-dir.ts';
import {
  aggregateStats,
  parseStatsLog,
  practiceFocus,
  parseStatsSummary,
  planCompaction,
  type StatsEvent,
  type StatsSummary,
} from '../src/stats.ts';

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

test('practiceFocus: the part furthest behind, as data, and not in the output for other programs', () => {
  const at = (n: number) => new Date(Date.UTC(2026, 11, 1) + n * 60_000).toISOString();
  let n = 0;
  const play = (section: string, bpm: number, grades: string, fromBar = 1, toBar = 4): StatsEvent[] =>
    [...grades].map((g) => ({ t: at(n++), e: 'pass', range: { section, fromBar, toBar }, bpm, grade: g === 'g' ? 'good' : 'bad' }));
  const verse = play('verse', 110, 'gggbbbb');
  const solo = [...play('solo', 60, 'ggg'), ...play('solo', 80, 'gbgb', 3, 4)];
  const stats = aggregateStats([...verse, ...solo]);
  expect(practiceFocus(stats)).toEqual({ part: 'solo', firstBar: 3, lastBar: 4, cleanBpm: 60 });
  expect(stats.suggestedFocus).toContain('solo bars 3-4 above 60 bpm');
  expect(Object.keys(stats)).toEqual(['totals', 'sections', 'suggestedFocus']);
  // No clean run at all is further behind than any.
  expect(practiceFocus(aggregateStats([...verse, ...solo, ...play('outro', 100, 'gbgb', 2, 2)]))).toEqual({
    part: 'outro',
    firstBar: 2,
    lastBar: 2,
    cleanBpm: null,
  });
  // Nothing to suggest: no practice, or no bars that go wrong.
  expect(practiceFocus(aggregateStats([]))).toBeNull();
  expect(practiceFocus(aggregateStats(play('verse', 100, 'gggg')))).toBeNull();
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

// ── Compaction ──────────────────────────────────────────────────────────

/** A deterministic pseudo-random log: sessions with graded passes over ~60 days. */
function randomLog(seed: number, sessions = 120): StatsEvent[] {
  let x = seed;
  const rnd = () => (x = (x * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const out: StatsEvent[] = [];
  let t = Date.UTC(2026, 9, 1, 8);
  const at = () => new Date(t).toISOString();
  for (let s = 0; s < sessions; s++) {
    t += Math.floor(rnd() * 20) * 3_600_000 + 60_000;
    out.push({ t: at(), e: 'session_start', rev: 1 });
    const n = 1 + Math.floor(rnd() * 12);
    for (let i = 0; i < n; i++) {
      t += 2_000 + Math.floor(rnd() * 3_000);
      const section = rnd() < 0.6 ? 'riff' : 'chorus';
      const bar = 1 + Math.floor(rnd() * 3);
      const g = rnd();
      out.push({
        t: at(),
        e: 'pass',
        range: { section, fromBar: bar, toBar: bar + (rnd() < 0.3 ? 1 : 0) },
        speed: 1,
        bpm: 90 + Math.floor(rnd() * 70),
        ms: 2000,
        ...(g < 0.6 ? { grade: 'good' as const } : g < 0.85 ? { grade: 'bad' as const } : {}),
      });
      if (rnd() < 0.1) out.push({ t: at(), e: 'speed', from: 0.9, to: 0.95, reason: 'trainer' });
    }
    t += 1000;
    out.push({ t: at(), e: 'session_end', playedMs: 60_000 + Math.floor(rnd() * 600_000) });
  }
  return out;
}

const toLog = (evs: StatsEvent[]) => evs.map((e) => JSON.stringify(e) + '\n').join('');
const bytes = (s: string) => new TextEncoder().encode(s).length;
/** Apply a plan the way the shell does: drop the head bytes. */
const dropHead = (log: string, n: number) => new TextDecoder().decode(new TextEncoder().encode(log).slice(n));

test('compaction: stats are the same before and after, over repeated compactions', () => {
  for (const seed of [1, 7, 42]) {
    const evs = randomLog(seed);
    const full = aggregateStats(evs);
    let log = toLog(evs);
    let summary: StatsSummary | null = null;
    for (let round = 0; round < 3; round++) {
      const plan = planCompaction(log, summary, Math.floor(bytes(log) * 0.5));
      expect(plan).not.toBeNull();
      summary = plan!.summary;
      log = dropHead(log, plan!.dropBytes);
      expect(log === '' || log.startsWith('{')).toBe(true);
      expect(aggregateStats(parseStatsLog(log), { summary })).toEqual(full);
    }
    // The summary survives a JSON round trip.
    expect(aggregateStats(parseStatsLog(log), { summary: parseStatsSummary(JSON.stringify(summary)) })).toEqual(full);
  }
});

test('compaction: a crash after writing the summary but before truncating the log does not double-count', () => {
  const evs = randomLog(3);
  const full = aggregateStats(evs);
  const log = toLog(evs);
  const plan = planCompaction(log, null, Math.floor(bytes(log) / 3))!;
  // Log not truncated: the summarized head is still there.
  expect(aggregateStats(parseStatsLog(log), { summary: plan.summary })).toEqual(full);
  // The next compaction recovers and moves on.
  const again = planCompaction(log, plan.summary, Math.floor(bytes(log) / 4))!;
  expect(again).not.toBeNull();
  expect(again.dropBytes).toBeGreaterThan(plan.dropBytes);
  expect(aggregateStats(parseStatsLog(dropHead(log, again.dropBytes)), { summary: again.summary })).toEqual(full);
});

test('compaction: never splits events with the same timestamp, keeps a torn last line', () => {
  const t = '2026-12-01T10:00:00.000Z';
  const same: StatsEvent[] = [
    { t, e: 'session_start' },
    { t, e: 'pass', range: { section: 'riff', fromBar: 1, toBar: 1 }, bpm: 100, grade: 'good' },
    { t, e: 'session_end', playedMs: 1 },
  ];
  const lastLine = bytes(toLog(same.slice(-1)));
  expect(planCompaction(toLog(same), null, lastLine)).toBeNull();
  const torn = '{"t":"2026-12-02T';
  const log = toLog([{ t: '2026-11-01T00:00:00.000Z', e: 'session_start' }, ...same]) + torn;
  const plan = planCompaction(log, null, lastLine + bytes(torn))!;
  expect(dropHead(log, plan.dropBytes)).toStartWith(`{"t":"${t}"`);
  expect(dropHead(log, plan.dropBytes)).toEndWith('{"t":"2026-12-02T');
  expect(plan.summary.through).toBe('2026-11-01T00:00:00.000Z');
});

test('compaction: non-ASCII section names cut on byte offsets', () => {
  const evs = randomLog(5, 30).map((e) => (e.e === 'pass' ? { ...e, range: { ...e.range, section: 'säkeistö 🎸' } } : e));
  const log = toLog(evs);
  const plan = planCompaction(log, null, Math.floor(bytes(log) / 2))!;
  const tail = dropHead(log, plan.dropBytes);
  expect(tail.startsWith('{')).toBe(true);
  expect(aggregateStats(parseStatsLog(tail), { summary: plan.summary })).toEqual(aggregateStats(evs));
});

test('compaction: since counts compacted days whole', () => {
  const evs = randomLog(9);
  const log = toLog(evs);
  const plan = planCompaction(log, null, Math.floor(bytes(log) / 2))!;
  const tail = parseStatsLog(dropHead(log, plan.dropBytes));
  const since = '2026-11-01';
  expect(aggregateStats(tail, { summary: plan.summary, since })).toEqual(aggregateStats(evs, { since }));
  // A since after everything compacted ignores the summary.
  const late = tail[Math.floor(tail.length / 2)]!.t;
  expect(aggregateStats(tail, { summary: plan.summary, since: late })).toEqual(aggregateStats(evs, { since: late }));
});

test('a damaged summary, or a section named like an object method, does not break the stats', () => {
  const stored = parseStatsSummary(
    '{"v":1,"through":"2026-12-01T00:00:00.000Z","days":{"2026-12-01":{"sessions":"9","sections":{"a":{"ranges":null}}}},"sections":{"a":{},"b":null}}',
  );
  const range = { section: 'constructor', fromBar: 1, toBar: 2 };
  const stats = aggregateStats([{ t: '2026-12-02T00:00:00.000Z', e: 'pass', range, bpm: 90, grade: 'good' } as never], { summary: stored });
  expect(stats.sections.map((s) => s.section)).toEqual(['constructor', 'a']);
  expect(stats.totals.sessions).toBe(0);
});
