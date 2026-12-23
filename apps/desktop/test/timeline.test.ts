import { describe, expect, test } from 'bun:test';
import {
  barIndexAtMs,
  interpolationFraction,
  barIndexAtTick,
  barRange,
  buildTimeline,
  msToTick,
  sectionLabel,
  sectionRepeat,
  sectionSpans,
  tempoAtTick,
  tickInPass,
  tickToMs,
  type RawBar,
} from '../src/player/timeline.ts';

const Q = 960;
function bar(i: number, tempo: number, section: string | null = null, changes: RawBar['tempoChanges'] = []): RawBar {
  return {
    masterBarIndex: i,
    startTick: i * 4 * Q,
    endTick: (i + 1) * 4 * Q,
    tempo,
    tempoChanges: changes,
    section,
    timeSignature: [4, 4],
  };
}

describe('timeline', () => {
  test('tickInPass keeps the pass through a repeat', () => {
    // Written bars 0 1 1 1 2: bar 1 is played three times.
    const tl = buildTimeline([0, 1, 1, 1, 2].map((written, i) => ({ ...bar(i, 120), masterBarIndex: written })));
    const inFirst = 4 * Q + Q;
    expect(tickInPass(tl, inFirst, 3 * 4 * Q + 2 * Q)).toBe(3 * 4 * Q + Q);
    expect(tickInPass(tl, inFirst, 4 * Q + 2 * Q)).toBe(inFirst);
    // Paused just after the bar line, still on the last beat of the bar before.
    expect(tickInPass(tl, 4 * Q + 3 * Q, 4 * 4 * Q + 10)).toBe(3 * 4 * Q + 3 * Q);
    expect(tickInPass(tl, 0, 2 * Q)).toBe(0);
  });

  test('constant tempo: 4/4 at 120 BPM is 2 s per bar', () => {
    const tl = buildTimeline([bar(0, 120), bar(1, 120)]);
    expect(tl.totalMs).toBe(4000);
    expect(tl.bars[1]!.startMs).toBe(2000);
    expect(tickToMs(tl, 6 * Q)).toBe(3000);
    expect(msToTick(tl, 3000)).toBe(6 * Q);
  });

  test('tempo change between bars and inside a bar', () => {
    const tl = buildTimeline([
      bar(0, 120),
      bar(1, 60, null, [
        { tick: 4 * Q, tempo: 60 },
        { tick: 6 * Q, tempo: 240 },
      ]),
    ]);
    // bar 0: 2000 ms; bar 1: 2 beats at 60 (2000 ms) + 2 beats at 240 (500 ms)
    expect(tl.totalMs).toBe(4500);
    expect(tickToMs(tl, 6 * Q)).toBe(4000);
    expect(tempoAtTick(tl, 5 * Q)).toBe(60);
    expect(tempoAtTick(tl, 7 * Q)).toBe(240);
    for (const tick of [0, 1234, 4 * Q, 5000, 6 * Q, 7000, 8 * Q]) {
      expect(msToTick(tl, tickToMs(tl, tick))).toBeCloseTo(tick, 6);
    }
  });

  test('bar lookup by tick and ms', () => {
    const tl = buildTimeline([bar(0, 120), bar(1, 120), bar(2, 120)]);
    expect(barIndexAtTick(tl, 0)).toBe(0);
    expect(barIndexAtTick(tl, 4 * Q - 1)).toBe(0);
    expect(barIndexAtTick(tl, 4 * Q)).toBe(1);
    expect(barIndexAtTick(tl, 99999)).toBe(2);
    expect(barIndexAtMs(tl, 4100)).toBe(2);
    expect(barRange(tl, 2, 1)).toEqual({ startTick: 4 * Q, endTick: 12 * Q });
  });

  test('sections, repeated passes and labels', () => {
    // Intro, Riff x3 (one bar each, repeats of written bar 1), Verse (2 bars), Riff again.
    const raw = [
      bar(0, 100, 'Intro'),
      bar(1, 100, 'Riff'),
      bar(2, 100, 'Riff'),
      bar(3, 100, 'Riff'),
      bar(4, 100, 'Verse'),
      bar(5, 100),
      bar(6, 100, 'Riff'),
    ];
    const tl = buildTimeline(raw);
    expect(tl.sections.map((s) => [s.name, s.firstBar, s.lastBar, s.repeats, s.repeatBars])).toEqual([
      ['Intro', 0, 0, 1, 1],
      ['Riff', 1, 3, 3, 1],
      ['Verse', 4, 5, 1, 2],
      ['Riff', 6, 6, 1, 1],
    ]);
    expect(sectionLabel(tl, 1)).toBe('Riff (1) ×3');
    expect(sectionLabel(tl, 2)).toBe('Verse');
    expect(sectionLabel(tl, 3)).toBe('Riff (2)');
    expect(sectionRepeat(tl, 2)).toEqual({ repeat: 2, of: 3 });
    expect(sectionRepeat(tl, 5)).toBeNull();
    expect(tl.bars[5]!.sectionIndex).toBe(2);
  });

  test('multi-bar passes', () => {
    const raw = [bar(0, 100, 'A'), bar(1, 100), bar(2, 100, 'A'), bar(3, 100), bar(4, 100, 'B')];
    const tl = buildTimeline(raw);
    expect(tl.sections[0]).toMatchObject({ repeats: 2, repeatBars: 2, firstBar: 0, lastBar: 3 });
    expect(sectionRepeat(tl, 3)).toEqual({ repeat: 2, of: 2 });
  });

  test('empty timeline is safe', () => {
    const tl = buildTimeline([]);
    expect(tl.totalMs).toBe(0);
    expect(msToTick(tl, 100)).toBe(0);
    expect(tickToMs(tl, 100)).toBe(0);
  });
});

describe('interpolationFraction', () => {
  test('uses absolute beat ticks, so bars after the first interpolate smoothly', () => {
    // Beat in bar 3 of 4/4 at 960 tpq: absolute range [7680, 8640).
    expect(interpolationFraction(7680, 7680, 8640)).toBe(0);
    expect(interpolationFraction(8160, 7680, 8640)).toBeCloseTo(0.5);
    // Regression: bar-relative range [0, 960) clamped everything past bar 1 to 1.
    expect(interpolationFraction(8160, 0, 960)).toBe(1);
  });
  test('clamps and handles zero span', () => {
    expect(interpolationFraction(5, 10, 20)).toBe(0);
    expect(interpolationFraction(25, 10, 20)).toBe(1);
    expect(interpolationFraction(10, 10, 10)).toBe(0);
  });
});

describe('sectionSpans', () => {
  test('covers the song in played time, with unmarked lead-in bars first', () => {
    // 1 lead-in bar, Intro of 1 bar, Verse of 2 bars; bar 3 is twice as long (half tempo).
    const tl = buildTimeline([bar(0, 120), bar(1, 120, 'Intro'), bar(2, 120, 'Verse'), bar(3, 60)]);
    const spans = sectionSpans(tl);
    expect(spans.map((s) => [s.sectionIndex, s.firstBar, s.lastBar])).toEqual([
      [-1, 0, 0],
      [0, 1, 1],
      [1, 2, 3],
    ]);
    expect(spans.map((s) => [s.start, s.end])).toEqual([
      [0, 0.2],
      [0.2, 0.4],
      [0.4, 1],
    ]);
  });

  test('a song without markers is one unmarked span; an empty one has none', () => {
    expect(sectionSpans(buildTimeline([bar(0, 120), bar(1, 120)])).map((s) => s.sectionIndex)).toEqual([-1]);
    expect(sectionSpans(buildTimeline([]))).toEqual([]);
  });
});
