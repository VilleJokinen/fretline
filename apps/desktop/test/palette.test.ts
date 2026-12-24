import { describe, expect, test } from 'bun:test';
import { rankPalette, type PaletteItem } from '../src/palette/palette.ts';

const items: PaletteItem[] = [
  { kind: 'action', id: 'metronome', label: 'Click', hint: 'M', also: 'metronome' },
  { kind: 'action', id: 'loopToggle', label: 'Toggle loop', hint: 'L' },
  { kind: 'song', id: 's1', label: 'Open Low Tide Chug' },
  { kind: 'song', id: 's2', label: 'Open Seven Locks' },
  { kind: 'section', id: 0, label: 'Loop Riff ×4', hint: 'bar 1' },
  { kind: 'section', id: 1, label: 'Loop Chorus', hint: 'bar 9' },
];

describe('command palette ranking', () => {
  test('empty query lists sections, then actions, then songs, in their own order', () => {
    expect(rankPalette('', items).map((i) => i.id)).toEqual([0, 1, 'metronome', 'loopToggle', 's1', 's2']);
  });
  test('direct substring beats a scattered match', () => {
    expect(rankPalette('loop', items)[0]!.label).toMatch(/loop/i);
    expect(rankPalette('chorus', items).map((i) => i.id)).toEqual([1]);
  });
  test('fuzzy subsequence finds songs; misses are dropped', () => {
    expect(rankPalette('svnlk', items).map((i) => i.id)).toEqual(['s2']);
    expect(rankPalette('zzz', items)).toEqual([]);
  });
  test('an action is found by its old name too', () => {
    const focus: PaletteItem = { kind: 'action', id: 'practiceMode', label: 'Focus', hint: 'F11', also: 'practice mode' };
    expect(rankPalette('practice', [...items, focus]).map((i) => i.id)).toEqual(['practiceMode']);
  });
  test('limit caps the list', () => {
    expect(rankPalette('', items, 2)).toHaveLength(2);
  });
});
