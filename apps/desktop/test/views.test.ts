import { describe, expect, test } from 'bun:test';
import { followScrollLeft } from '../src/views/follow.ts';
import { buildTimeline, type RawBar } from '../src/player/timeline.ts';
import { fretRange, fretX, stringY } from '../src/views/fretboardGeometry.ts';
import { fretAtPoint } from '../src/views/fretboardDraw.ts';
import { beatsAt, rangeAt } from '../src/views/fretboardState.ts';
import { beatIndexAt, buildNoteTrack, byPitch, drumRow, firstBeatFrom, type RawPlayedBar } from '../src/views/noteTrack.ts';
import {
  GLYPH_DEAD,
  NOTE_STRIDE,
  buildLineInstances,
  buildNoteInstances,
  laneOf,
  project,
  windowMs,
} from '../src/views/highwayGeometry.ts';
import { STRING_COLORS, TAB_COLOR_CONTRAST, onStringColor, stringColor, tabStringColor } from '../src/views/stringColors.ts';
import { THEMES, contrastRatio, partWashes } from '../src/theme/theme.ts';

// 4/4 at 120 BPM: a bar is 2000 ms; 960 ticks per quarter, 3840 per bar.
const bar = (i: number, section: string | null = null): RawBar => ({
  masterBarIndex: i % 2,
  startTick: i * 3840,
  endTick: (i + 1) * 3840,
  tempo: 120,
  tempoChanges: [],
  section,
  timeSignature: [4, 4],
});
// Two written bars played A B A B: repeats expand.
const tl = buildTimeline([bar(0, 'Intro'), bar(1), bar(2, 'Riff'), bar(3)]);
const played: RawPlayedBar[] = tl.bars.map((pb) => ({
  startTick: pb.startTick,
  beats:
    pb.masterBarIndex === 0
      ? [{ tick: 0, durTicks: 960, notes: [{ string: 1, fret: 3, dead: false, tie: false }] }] // alphaTab string 1 = lowest
      : [
          {
            tick: 960,
            durTicks: 960,
            notes: [
              { string: 6, fret: 0, dead: false, tie: false },
              { string: 4, fret: 14, dead: false, tie: true },
            ],
          },
        ],
}));
const track = buildNoteTrack(0, 6, played, tl);

describe('buildNoteTrack', () => {
  test('expands repeats into played order with times in ms', () => {
    expect(track.beats.map((b) => b.ms)).toEqual([0, 2500, 4000, 6500]);
    expect(track.beats[0]!.durMs).toBe(500);
  });
  test('flips alphaTab string numbers (1 = lowest) to tab numbers (1 = highest)', () => {
    expect(track.beats[0]!.notes).toEqual([{ string: 6, fret: 3, dead: false, tie: false }]);
    expect(track.beats[1]!.notes.map((n) => n.string)).toEqual([1, 3]);
  });
  test('merges voices at the same instant and drops notes off the tuning', () => {
    const two: RawPlayedBar[] = [
      {
        startTick: 0,
        beats: [
          { tick: 0, durTicks: 960, notes: [{ string: 3, fret: 5, dead: false, tie: false }] },
          {
            tick: 0,
            durTicks: 1920,
            notes: [
              { string: 1, fret: 2, dead: false, tie: false },
              { string: 9, fret: 1, dead: false, tie: false },
            ],
          },
        ],
      },
    ];
    const t = buildNoteTrack(2, 6, two, tl);
    expect(t.beats).toHaveLength(1);
    expect(t.beats[0]!.notes.map((n) => [n.string, n.fret])).toEqual([
      [4, 5],
      [6, 2],
    ]);
    expect(t.beats[0]!.durMs).toBe(1000);
  });
});

describe('beat lookup', () => {
  test('beatIndexAt', () => {
    expect(beatIndexAt(track, -5)).toBe(-1);
    expect(beatIndexAt(track, 0)).toBe(0);
    expect(beatIndexAt(track, 2499)).toBe(0);
    expect(beatIndexAt(track, 2500)).toBe(1);
    expect(beatIndexAt(track, 99999)).toBe(3);
    expect(firstBeatFrom(track, 2501)).toBe(2);
    expect(firstBeatFrom(track, 99999)).toBe(4);
  });
  test('beatsAt: current while sounding, next is the following beat', () => {
    expect(beatsAt(track, 100)).toEqual({ cur: 0, next: 1 });
    // Past the first note's length: nothing current, the next note waits.
    expect(beatsAt(track, 1000)).toEqual({ cur: -1, next: 1 });
    expect(beatsAt(track, 2600)).toEqual({ cur: 1, next: 2 });
    expect(beatsAt(track, 6600)).toEqual({ cur: 3, next: -1 });
    expect(beatsAt(track, 7500)).toEqual({ cur: -1, next: -1 });
  });
});

describe('fret range', () => {
  test('pads by 2 and keeps a minimum span', () => {
    const r = fretRange(track, 0, 4);
    expect(r).toEqual({ lo: 0, hi: 16 });
    const one = buildNoteTrack(
      0,
      6,
      [{ startTick: 0, beats: [{ tick: 0, durTicks: 960, notes: [{ string: 1, fret: 9, dead: false, tie: false }] }] }],
      tl,
    );
    expect(fretRange(one, 0, 1)).toEqual({ lo: 7, hi: 12 });
  });
  test('empty range falls back to the first 12 frets; dead notes do not count', () => {
    expect(fretRange(track, 0, 0)).toEqual({ lo: 0, hi: 12 });
  });
  test('range is per section and cached', () => {
    const cache = new Map();
    const intro = rangeAt(track, tl, 100, cache);
    expect(intro).toEqual({ lo: 0, hi: 16 }); // intro bars play only the fret-3 note and fret 0/14 from the second bar
    expect(cache.size).toBe(1);
    rangeAt(track, tl, 5000, cache);
    expect(cache.size).toBe(2);
  });
  test('fretX and stringY', () => {
    const r = { lo: 0, hi: 4 };
    expect(fretX(0, r)).toBeCloseTo(0.5 / 6);
    expect(fretX(4, r)).toBeCloseTo(4.5 / 6);
    const r2 = { lo: 5, hi: 9 };
    expect(fretX(5, r2)).toBeCloseTo(0.5 / 5);
    expect(stringY(1, 6, false)).toBeCloseTo(0.5 / 6);
    expect(stringY(6, 6, true)).toBeCloseTo(0.5 / 6);
  });
});

describe('string colours', () => {
  test('one per string, clamped', () => {
    expect(stringColor(1)).toBe(STRING_COLORS[0]);
    expect(stringColor(9)).toBe(STRING_COLORS[6]);
  });
  test('text on a string colour reads at 4.5:1 or better', () => {
    for (let s = 1; s <= 7; s++) expect(contrastRatio(stringColor(s), onStringColor(s))).toBeGreaterThanOrEqual(4.5);
  });
});

describe('highway geometry', () => {
  test('window scales with speed within bounds', () => {
    expect(windowMs(1)).toBe(3000);
    expect(windowMs(0.5)).toBe(1500);
    expect(windowMs(0.1)).toBe(750);
    expect(windowMs(4)).toBe(6000);
  });
  test('projection: strike line at 0, horizon at 1, notes shrink with depth, monotonic', () => {
    expect(project(0)).toEqual({ y: 0, scale: 1 });
    expect(project(1).y).toBeCloseTo(1);
    expect(project(1).scale).toBeLessThan(project(0.5).scale);
    let prev = -1;
    for (let d = 0; d <= 1; d += 0.1) {
      const y = project(d).y;
      expect(y).toBeGreaterThan(prev);
      prev = y;
    }
    // Perspective compresses the distance: the half-way time sits above half the screen height.
    expect(project(0.5).y).toBeGreaterThan(0.5);
  });
  test('note instances: lowest string on the left, dead notes use the × glyph', () => {
    const t = buildNoteTrack(
      0,
      6,
      [
        {
          startTick: 0,
          beats: [
            {
              tick: 0,
              durTicks: 960,
              notes: [
                { string: 1, fret: 5, dead: false, tie: false },
                { string: 6, fret: 0, dead: true, tie: true },
              ],
            },
          ],
        },
      ],
      tl,
    );
    const a = buildNoteInstances(t);
    expect(a.length).toBe(2 * NOTE_STRIDE);
    // string 6 in alphaTab numbering is the high string: lane 5 (right), fret 0; string 1 is low: lane 0.
    // Notes are sorted high string first: the tab-string-1 note is alphaTab string 6.
    const byLane = [a.slice(0, NOTE_STRIDE), a.slice(NOTE_STRIDE)].sort((x, y) => x[2]! - y[2]!);
    // alphaTab string 1 = lowest = tab string 6 → lane 0, fret 5.
    expect([byLane[0]![2], byLane[0]![3], byLane[0]![4]]).toEqual([0, 5, 6]);
    // alphaTab string 6 = highest = tab string 1 → lane 5, dead, tied.
    expect([byLane[1]![2], byLane[1]![3], byLane[1]![4], byLane[1]![5]]).toEqual([5, GLYPH_DEAD, 1, 1]);
    expect(laneOf(1, 6)).toBe(5);
    expect(laneOf(6, 6)).toBe(0);
  });
  test('line instances: a bar line then beat lines per bar', () => {
    const lines = buildLineInstances(tl);
    expect(lines.length / 2).toBe(tl.bars.length * 4);
    expect([lines[0], lines[1]]).toEqual([0, 1]);
    expect([lines[2], lines[3]]).toEqual([500, 0]);
  });
});

describe('string colours in the tab', () => {
  for (const theme of ['dark', 'light'] as const) {
    test(`${theme} theme: text and main buttons read at 4.5:1 (WCAG AA)`, () => {
      const t = THEMES[theme];
      for (const bg of [t.page, t.frame, t.key]) {
        expect(contrastRatio(t.ink, bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(t.dim, bg)).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(t.onInk, t.ink)).toBeGreaterThanOrEqual(4.5);
    });
    test(`${theme} theme: every string reads at ${TAB_COLOR_CONTRAST}:1 against the score background`, () => {
      for (let s = 1; s <= 7; s++)
        expect(contrastRatio(tabStringColor(s, theme), THEMES[theme].page)).toBeGreaterThanOrEqual(TAB_COLOR_CONTRAST);
    });
    test(`${theme} theme: the seven colours stay distinct`, () => {
      const all = Array.from({ length: 7 }, (_, i) => tabStringColor(i + 1, theme));
      expect(new Set(all).size).toBe(7);
    });
  }
  test('colours that already read are left alone', () => {
    expect(tabStringColor(3, 'dark').toLowerCase()).toBe(stringColor(3).toLowerCase());
  });
  test('the others are moved only as far as they have to be', () => {
    // On the dark theme's washes no other string can stay as it is.
    for (const theme of ['dark', 'light'] as const)
      for (const s of [1, 2, 4, 5, 6, 7]) {
        const color = tabStringColor(s, theme);
        const least = Math.min(...partWashes(theme).map((wash) => contrastRatio(color, wash)));
        expect(color.toLowerCase()).not.toBe(stringColor(s).toLowerCase());
        expect(least).toBeGreaterThanOrEqual(TAB_COLOR_CONTRAST);
        expect(least).toBeLessThan(TAB_COLOR_CONTRAST + 0.25);
      }
  });
});

describe('horizontal follow', () => {
  test('continuous follow keeps the cursor at 30 %', () => {
    expect(followScrollLeft(1000, 0, 1000, false)).toBe(700);
    expect(followScrollLeft(100, 0, 1000, false)).toBe(0);
  });
  test('reduced motion flips a page when the cursor nears the right edge', () => {
    // Cursor well inside the page: no scroll at all.
    expect(followScrollLeft(500, 0, 1000, true)).toBeNull();
    expect(followScrollLeft(890, 0, 1000, true)).toBeNull();
    // Past 90 %: the next page starts with the cursor at 10 %.
    expect(followScrollLeft(950, 0, 1000, true)).toBe(850);
    // After a seek backwards, off the left edge: flip back.
    expect(followScrollLeft(200, 1000, 1000, true)).toBe(100);
    // Never a negative scroll.
    expect(followScrollLeft(20, 500, 1000, true)).toBe(0);
  });
});

describe('fretAtPoint', () => {
  // 6 strings, open + frets 1–12 = 13 slots over 520 px from x=28; plot 100 px tall from y=8.
  const at = (x: number, y: number, flip = false) => fretAtPoint(556, 128, { lo: 0, hi: 12 }, 6, flip, x, y);
  test('slot left of the nut is fret 0; rows map to strings, high string on top', () => {
    expect(at(30, 10)).toEqual({ string: 1, fret: 0 });
    expect(at(28 + 40 * 5 + 20, 8 + 100 - 2)).toEqual({ string: 6, fret: 5 });
    expect(at(28 + 40 * 5 + 20, 10, true)).toEqual({ string: 6, fret: 5 });
  });
  test('outside the neck is no hit', () => {
    expect(at(10, 50)).toBeNull();
    expect(at(300, 127)).toBeNull();
  });
});

test('marks in the lanes of Tracks: by pitch from the highest to the lowest, drums in three rows', () => {
  expect(
    byPitch([
      { ms: 0, pitch: 40 },
      { ms: 500, pitch: 52 },
      { ms: 1000, pitch: 43 },
    ]),
  ).toEqual([
    { ms: 0, at: 1 },
    { ms: 500, at: 0 },
    { ms: 1000, at: 0.75 },
  ]);
  // One pitch all the way is in the middle.
  expect(byPitch([{ ms: 0, pitch: 40 }])).toEqual([{ ms: 0, at: 0.5 }]);
  // Hi-hat, snare, kick.
  expect([42, 38, 36].map(drumRow)).toEqual([0, 0.5, 1]);
});
