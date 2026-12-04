import { aggregateStats, parseStatsLog, parseStatsSummary, type StatsEvent } from '@fretline/song-core';
import { describe, expect, test } from 'bun:test';
import { buildTimeline, type RawBar } from '../src/player/timeline.ts';
import { trainerConfig } from '../src/practice/config.ts';
import { passRange, WHOLE_SONG } from '../src/practice/range.ts';
import { IDLE_MS, PracticeRecorder, type PassInfo } from '../src/practice/recorder.ts';
import {
  initialState,
  onPass,
  passesToNext,
  STEP_RESTART_MS,
  stepTiming,
  type Grade,
  type TrainerConfig,
} from '../src/practice/speedTrainer.ts';
import { MemoryStats, StatsWriter } from '../src/practice/stats.ts';
import { DEFAULT_SETTINGS, mergeSettings } from '../src/settings/settings.ts';

const cfg = (over: Partial<TrainerConfig> = {}): TrainerConfig => ({
  start: 0.6,
  target: 0.8,
  step: 0.1,
  advance: 'afterNGood',
  n: 2,
  onBad: 'hold',
  onTarget: 'keep',
  ...over,
});

const run = (c: TrainerConfig, grades: Grade[]) => grades.reduce((s, g) => onPass(s, g, c), initialState(c));

describe('speed trainer', () => {
  test('a step from a grade lands now, by restarting the pass, or at the wrap', () => {
    expect(stepTiming({ betweenPasses: true, passValid: false, elapsedMs: 99_999 })).toBe('now');
    expect(stepTiming({ betweenPasses: false, passValid: true, elapsedMs: 300 })).toBe('restart');
    expect(stepTiming({ betweenPasses: false, passValid: true, elapsedMs: STEP_RESTART_MS })).toBe('wrap');
    // The user seeked into this pass: leave it alone.
    expect(stepTiming({ betweenPasses: false, passValid: false, elapsedMs: 0 })).toBe('wrap');
  });

  test('after N good passes', () => {
    const c = cfg();
    expect(run(c, ['good']).speed).toBe(0.6);
    expect(run(c, ['good', 'bad', 'ungraded']).speed).toBe(0.6);
    expect(run(c, ['good', 'bad', 'good']).speed).toBe(0.7);
    const s = run(c, ['good', 'good', 'good', 'good']);
    expect(s.speed).toBe(0.8);
    expect(s.reachedTarget).toBe(true);
    expect(passesToNext(s, c)).toBeNull();
  });

  test('every pass and every N passes ignore grades', () => {
    expect(run(cfg({ advance: 'everyPass' }), ['bad']).speed).toBe(0.7);
    expect(run(cfg({ advance: 'everyN', n: 3 }), ['bad', 'ungraded']).speed).toBe(0.6);
    expect(run(cfg({ advance: 'everyN', n: 3 }), ['bad', 'ungraded', 'good']).speed).toBe(0.7);
  });

  test('step back on a bad pass, never below the start', () => {
    const c = cfg({ onBad: 'stepBack', advance: 'everyPass' });
    expect(run(c, ['good', 'bad']).speed).toBe(0.6);
    expect(run(c, ['good', 'good', 'bad']).speed).toBe(0.7);
    expect(run(c, ['bad']).speed).toBe(0.6);
    const s = run(c, ['good', 'good', 'bad']);
    expect(s.passesAtSpeed).toBe(0);
    expect(s.reachedTarget).toBe(false);
  });

  test('the last step lands exactly on the target', () => {
    const c = cfg({ start: 0.6, target: 0.75, advance: 'everyPass' });
    expect(run(c, ['good', 'good']).speed).toBe(0.75);
  });

  test('on target: keep, stop, push once', () => {
    const atTarget = ['good', 'good', 'good', 'good'] as Grade[];
    const keep = run(cfg(), [...atTarget, 'good', 'good']);
    expect(keep.speed).toBe(0.8);
    expect(keep.done).toBe(false);

    const stop = run(cfg({ onTarget: 'stop' }), [...atTarget, 'good', 'good']);
    expect(stop.done).toBe(true);
    expect(onPass(stop, 'good', cfg({ onTarget: 'stop' }))).toBe(stop);

    const c = cfg({ onTarget: 'push' });
    expect(passesToNext(run(c, atTarget), c)).toBe(2);
    const pushed = run(c, [...atTarget, 'good', 'good']);
    expect(pushed.speed).toBe(0.9);
    expect(pushed.pushed).toBe(true);
    expect(run(c, [...atTarget, 'good', 'good', 'good', 'good']).speed).toBe(0.9);
  });

  test('push is capped at 2x', () => {
    const c = cfg({ start: 1.95, target: 1.95, onTarget: 'push', advance: 'everyPass' });
    expect(run(c, ['good']).speed).toBe(2);
  });
});

describe('trainer config', () => {
  const t = DEFAULT_SETTINGS.practice.trainer;
  test('song meta.practice wins over settings', () => {
    expect(trainerConfig(t, true, { tempo: 200, startTempo: 120, targetTempo: 180, stepPercent: 10 })).toMatchObject({
      start: 0.6,
      target: 0.9,
      step: 0.1,
    });
    expect(trainerConfig(t, true, null)).toMatchObject({ start: 0.6, target: 1, step: 0.05, advance: 'afterNGood', n: 2 });
  });
  test('without grading, "after N good" becomes "every N"', () => {
    expect(trainerConfig(t, false).advance).toBe('everyN');
    expect(trainerConfig({ ...t, advance: 'everyPass' }, false).advance).toBe('everyPass');
  });
  test('target is never below start', () => {
    expect(trainerConfig({ ...t, startPercent: 90, targetPercent: 70 }, true)).toMatchObject({ start: 0.9, target: 0.9 });
  });
});

describe('trainer settings', () => {
  test('merge clamps and falls back', () => {
    const s = mergeSettings({
      practice: { grading: false, trainer: { step: 500, n: 2.6, advance: 'nope', onBad: 'stepBack', startPercent: '70' } },
    });
    expect(s.practice.grading).toBe(false);
    expect(s.practice.trainer).toEqual({ ...DEFAULT_SETTINGS.practice.trainer, step: 50, n: 3, onBad: 'stepBack' });
  });
});

const Q = 960;
const bar = (i: number, section: string | null = null): RawBar => ({
  masterBarIndex: i,
  startTick: i * 4 * Q,
  endTick: (i + 1) * 4 * Q,
  tempo: 120,
  tempoChanges: [],
  section,
  timeSignature: [4, 4],
});

describe('pass range', () => {
  const tl = buildTimeline([bar(0, 'Intro'), bar(1), bar(2, 'Riff'), bar(3), bar(4, 'Riff'), bar(5)]);
  const sections = [
    { id: 'intro', name: 'Intro' },
    { id: 'riff', name: 'Riff' },
  ];
  test('section id and bars within the section pass', () => {
    expect(passRange(tl, sections, 2, 3)).toEqual({ section: 'riff', fromBar: 1, toBar: 2 });
    expect(passRange(tl, sections, 5, 5)).toEqual({ section: 'riff', fromBar: 2, toBar: 2 });
    expect(passRange(tl, null, 1, 1)).toEqual({ section: 'Intro', fromBar: 2, toBar: 2 });
  });
  test('songs without markers use song bars', () => {
    const plain = buildTimeline([bar(0), bar(1), bar(2)]);
    expect(passRange(plain, null, 1, 2)).toEqual({ section: WHOLE_SONG, fromBar: 2, toBar: 3 });
    expect(passRange(plain, null, 9, 9)).toBeNull();
  });
});

describe('practice recorder', () => {
  const ID = '01JE8Q7Z3K5V9X2M4N6P8R0T1W';
  const info = (speed = 0.8): PassInfo => ({
    range: { section: 'riff', fromBar: 1, toBar: 2 },
    speed,
    bpm: Math.round(96 * speed),
    ms: 4000,
  });

  function setup() {
    let now = Date.UTC(2026, 11, 4, 9, 0, 0);
    const log: StatsEvent[] = [];
    const rec = new PracticeRecorder(
      (id, evs) => {
        expect(id).toBe(ID);
        log.push(...evs);
      },
      () => now,
    );
    return { rec, log, advance: (ms: number) => (now += ms) };
  }

  test('session starts on first play and records played time', () => {
    const { rec, log, advance } = setup();
    rec.openSong(ID, 3);
    expect(log).toEqual([]);
    rec.setPlaying(true);
    expect(log).toEqual([{ t: '2026-12-04T09:00:00.000Z', e: 'session_start', rev: 3 }]);
    advance(60_000);
    rec.setPlaying(false);
    advance(10_000);
    rec.setPlaying(true);
    advance(30_000);
    rec.endSession();
    expect(log.at(-1)).toEqual({ t: '2026-12-04T09:01:40.000Z', e: 'session_end', playedMs: 90_000 });
    expect(rec.sessionActive).toBe(false);
  });

  test('a pass waits for its grade, then lands in one line', () => {
    const { rec, log } = setup();
    rec.openSong(ID);
    rec.setPlaying(true);
    expect(rec.passFinished(info(), true)).toEqual([]);
    expect(rec.awaitingGrade).toBe(true);
    expect(log.filter((e) => e.e === 'pass')).toEqual([]);
    expect(rec.grade('good')).toEqual({ grade: 'good', speed: 0.8 });
    expect(rec.grade('bad')).toBeNull();
    expect(log.at(-1)).toMatchObject({ e: 'pass', grade: 'good', bpm: 77, speed: 0.8, range: { section: 'riff' } });
    expect(rec.passes).toBe(1);
  });

  test('an ungraded pass is flushed by the next pass and by session end', () => {
    const { rec, log } = setup();
    rec.openSong(ID);
    rec.setPlaying(true);
    rec.passFinished(info(0.7), true);
    expect(rec.passFinished(info(0.8), true)).toEqual([{ grade: 'ungraded', speed: 0.7 }]);
    expect(rec.endSession()).toEqual({ grade: 'ungraded', speed: 0.8 });
    const passes = log.filter((e) => e.e === 'pass');
    expect(passes).toHaveLength(2);
    expect(passes.every((p) => !('grade' in p))).toBe(true);
    expect(log.at(-1)!.e).toBe('session_end');
  });

  test('without grading, passes are logged at once', () => {
    const { rec, log } = setup();
    rec.openSong(ID);
    rec.setPlaying(true);
    expect(rec.passFinished(info(), false)).toEqual([{ grade: 'ungraded', speed: 0.8 }]);
    expect(rec.awaitingGrade).toBe(false);
    expect(log.filter((e) => e.e === 'pass')).toHaveLength(1);
  });

  test('ends after 5 idle minutes; playing keeps it alive', () => {
    const { rec, log, advance } = setup();
    rec.openSong(ID);
    rec.setPlaying(true);
    advance(IDLE_MS * 2);
    rec.tick();
    expect(rec.sessionActive).toBe(true);
    rec.setPlaying(false);
    advance(IDLE_MS - 1);
    rec.tick();
    expect(rec.sessionActive).toBe(true);
    advance(1);
    rec.tick();
    expect(rec.sessionActive).toBe(false);
    rec.setPlaying(true);
    expect(log.filter((e) => e.e === 'session_start')).toHaveLength(2);
  });

  test('song switch ends the session; reopening the same song does not', () => {
    const { rec, log } = setup();
    rec.openSong(ID);
    rec.setPlaying(true);
    rec.openSong(ID, 4);
    expect(rec.sessionActive).toBe(true);
    rec.openSong(null);
    expect(rec.sessionActive).toBe(false);
    expect(log.map((e) => e.e)).toEqual(['session_start', 'session_end']);
    // Untracked songs record nothing.
    rec.setPlaying(true);
    expect(rec.passFinished(info(), false)).toEqual([]);
    expect(log).toHaveLength(2);
  });

  test('trainer speed changes are logged inside a session only', () => {
    const { rec, log } = setup();
    rec.openSong(ID);
    rec.speedChanged(0.6, 0.65, 'trainer');
    expect(log).toEqual([]);
    rec.setPlaying(true);
    rec.speedChanged(0.6, 0.65, 'trainer');
    rec.speedChanged(0.65, 0.65, 'trainer');
    expect(log.at(-1)).toMatchObject({ e: 'speed', from: 0.6, to: 0.65, reason: 'trainer' });
    expect(log).toHaveLength(2);
  });
});

describe('daily goal input', () => {
  test('the live session counts its played time until it ends', () => {
    let now = 0;
    const rec = new PracticeRecorder(
      () => {},
      () => now,
    );
    rec.openSong('A');
    expect(rec.sessionPlayedMs).toBe(0);
    rec.setPlaying(true);
    now = 60_000;
    expect(rec.sessionPlayedMs).toBe(60_000);
    rec.setPlaying(false);
    now = 90_000;
    expect(rec.sessionPlayedMs).toBe(60_000);
    rec.endSession();
    expect(rec.sessionPlayedMs).toBe(0);
  });
});

describe('stats writer', () => {
  test('writes JSON lines in order and the aggregate reads them back', async () => {
    const backend = new MemoryStats();
    const w = new StatsWriter(backend);
    const t = (s: number) => new Date(Date.UTC(2026, 11, 4, 9, 0, s)).toISOString();
    w.write('A', [{ t: t(0), e: 'session_start' }]);
    for (let i = 1; i <= 3; i++)
      w.write('A', [{ t: t(i), e: 'pass', range: { section: 'riff', fromBar: 1, toBar: 1 }, bpm: 100, grade: 'good' }]);
    w.write('A', [{ t: t(9), e: 'session_end', playedMs: 120_000 }]);
    const { log: text } = await w.read('A');
    expect(text.endsWith('\n')).toBe(true);
    expect(text.trim().split('\n')).toHaveLength(5);
    const stats = aggregateStats(parseStatsLog(text));
    expect(stats.totals).toEqual({ sessions: 1, playedMinutes: 2, lastPracticed: '2026-12-04' });
    expect(stats.sections[0]).toMatchObject({ section: 'riff', passes: 3, goodRate: 1, maxCleanBpm: 100 });
    expect(await w.read('B')).toEqual({ log: '', summary: '' });
  });

  test('compacts a log past the threshold without changing the stats', async () => {
    const backend = new MemoryStats();
    const w = new StatsWriter(backend, 4_000, 1_000);
    const t = (s: number) => new Date(Date.UTC(2026, 11, 1, 9) + s * 60_000).toISOString();
    const all: StatsEvent[] = [];
    const put = (ev: StatsEvent) => {
      all.push(ev);
      w.write('A', [ev]);
    };
    for (let s = 0; s < 40; s++) {
      put({ t: t(s * 10), e: 'session_start' });
      for (let i = 1; i <= 4; i++)
        put({
          t: t(s * 10 + i),
          e: 'pass',
          range: { section: 'riff', fromBar: 1, toBar: 1 },
          bpm: 100 + s,
          grade: i === 2 && s % 3 ? 'bad' : 'good',
        });
      put({ t: t(s * 10 + 5), e: 'session_end', playedMs: 60_000 });
    }
    const { log, summary } = await w.read('A');
    expect(new TextEncoder().encode(log).length).toBeLessThanOrEqual(4_000);
    expect(summary).not.toBe('');
    expect(aggregateStats(parseStatsLog(log), { summary: parseStatsSummary(summary) })).toEqual(aggregateStats(all));
  });

  test('a failing append does not block later ones', async () => {
    let fail = true;
    const backend = new MemoryStats();
    const w = new StatsWriter({
      append: async (id, text) => {
        if (fail) {
          fail = false;
          throw new Error('disk full');
        }
        return backend.append(id, text);
      },
      read: (id) => backend.read(id),
      readSummary: (id) => backend.readSummary(id),
      compact: (id, s, n) => backend.compact(id, s, n),
    });
    const orig = console.error;
    console.error = () => {};
    w.write('A', [{ t: 'x', e: 'session_start' }]);
    w.write('A', [{ t: 'y', e: 'session_start' }]);
    await w.flush();
    console.error = orig;
    expect((await w.read('A')).log).toBe('{"t":"y","e":"session_start"}\n');
  });
});
