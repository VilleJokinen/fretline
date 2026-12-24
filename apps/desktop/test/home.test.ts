import { describe, expect, test } from 'bun:test';
import type { PracticeFocus, PracticeStats, SongSummary } from '@fretline/song-core';
import { keyText, keyWords, shapeOf, shapeOfTimeline } from '../src/components/home/shape.ts';
import { buildTimeline } from '../src/player/timeline.ts';
import { atStart, furthest, partInText } from '../src/practice/furthest.ts';

describe('a song’s shape in a list', () => {
  const summary = (parts: [string, number, number?][]): SongSummary => ({
    parts: parts.map(([name, share, repeats = 1]) => ({ name, share, repeats })),
    key: null,
    tempo: 120,
    meter: [4, 4],
    bars: 8,
    lengthMs: 1000,
  });

  test('parts are named and coloured as on the map; bars before the first part have neither', () => {
    const s = shapeOf(summary([['', 0.1], ['Verse', 0.2], ['Riff', 0.3, 4], ['Verse', 0.4]])); // prettier-ignore
    expect(s.map((p) => p.name)).toEqual(['', 'Verse 1', 'Riff ×4', 'Verse 2']);
    expect(s.map((p) => p.color)).toEqual(['var(--part-none)', 'var(--part-blue)', 'var(--part-pink)', 'var(--part-blue)']);
    expect(s.map((p) => p.bars)).toEqual([0.1, 0.2, 0.3, 0.4]);
  });

  test('the open song gives the same shape as its summary', () => {
    const bar = (i: number, section: string | null) => ({
      masterBarIndex: i,
      startTick: i * 3840,
      endTick: (i + 1) * 3840,
      tempo: 120,
      tempoChanges: [],
      section,
      timeSignature: [4, 4] as [number, number],
    });
    const tl = buildTimeline([null, 'Verse', null, 'Riff', 'Riff', 'Verse', null, null].map((s, i) => bar(i, s)));
    const from = shapeOf(summary([['', 1 / 8], ['Verse', 2 / 8], ['Riff', 2 / 8, 2], ['Verse', 3 / 8]])); // prettier-ignore
    expect(shapeOfTimeline(tl)).toEqual(from);
  });

  test('keys with their signs, short and in words', () => {
    expect(['C#m', 'Bb', 'E', 'F# dorian'].map(keyText)).toEqual(['C♯m', 'B♭', 'E', 'F♯ dorian']);
    expect(['C#m', 'Bb', 'E', 'F# dorian'].map(keyWords)).toEqual(['C♯ minor', 'B♭ major', 'E major', 'F♯ dorian']);
  });
});

describe('what is furthest off', () => {
  const stats = (parts: Record<string, number | null>, focus: PracticeFocus | null = null) =>
    ({
      sections: Object.entries(parts).map(([section, maxCleanBpm]) => ({ section, maxCleanBpm })),
      focus,
    }) as PracticeStats & { focus: PracticeFocus | null };

  test('the slowest clean part against the full speed, or against the goal', () => {
    expect(furthest(stats({ verse: 100, solo: 53 }), null, 118)).toEqual({
      off: { part: 'solo', cleanBpm: 53, targetBpm: 118, bars: null },
      done: false,
    });
    const goal = {
      targetBpm: 100,
      source: 'user' as const,
      cleanBpm: 53,
      progress: 0.53,
      sections: [{ section: 'solo', cleanBpm: 53, progress: 0.53 }],
    };
    expect(furthest(stats({ solo: 53 }), goal, 118).off?.targetBpm).toBe(100);
  });

  test('the bars that go wrong most, also of a part without a clean run', () => {
    const focus = { part: 'bridge', firstBar: 2, lastBar: 3, cleanBpm: null };
    expect(furthest(stats({ solo: 53, bridge: null }, focus), null, 118).off).toEqual({
      part: 'bridge',
      cleanBpm: null,
      targetBpm: 118,
      bars: [2, 3],
    });
    // Clean at full speed already: it isn't what is off.
    expect(furthest(stats({ solo: 53, bridge: 118 }, { ...focus, cleanBpm: 118 }), null, 118).off?.part).toBe('solo');
  });

  test('nothing practised, nothing clean yet, or all of it there', () => {
    expect(furthest(stats({}), null, 118)).toEqual({ off: null, done: false });
    expect(furthest(stats({ verse: null }), null, 118)).toEqual({ off: null, done: false });
    expect(furthest(stats({ verse: 118, solo: 120 }), null, 118)).toEqual({ off: null, done: true });
  });

  test('a part inside a sentence', () => {
    expect(['Solo', 'Pre-Chorus', 'Verse 2', 'Guitar solo'].map(partInText)).toEqual([
      'the solo',
      'the pre-chorus',
      'Verse 2',
      'Guitar solo',
    ]);
    expect(atStart(partInText('Solo'))).toBe('The solo');
  });
});
