import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { ACTION_ICONS, groupOf, partWords, rankPalette, type PaletteItem } from '../src/palette/palette.ts';
import { ACTION_LABELS, OLD_LABELS, OLD_WORDS } from '../src/shortcuts/names.ts';
import { ACTIONS, type Action } from '../src/shortcuts/shortcuts.ts';

const items: PaletteItem[] = [
  { kind: 'section', color: 'var(--part-none)', id: 0, label: 'Riff ×4', also: 'bar 1' },
  { kind: 'section', color: 'var(--part-none)', id: 1, label: 'Chorus', also: 'bar 9' },
  { kind: 'song', id: 's1', label: 'Low Tide Chug' },
  { kind: 'song', id: 's2', label: 'Seven Locks' },
  { kind: 'action', id: 'metronome', label: 'Click', hint: 'M', also: 'metronome' },
  { kind: 'action', id: 'loopToggle', label: 'Toggle loop', hint: 'L' },
];
const ids = (q: string, of = items) => rankPalette(q, of).map((i) => i.id);

describe('search ranking', () => {
  test('an empty query lists the parts, then the songs, then what there is to do', () => {
    expect(ids('')).toEqual([0, 1, 's1', 's2', 'metronome', 'loopToggle']);
    expect(rankPalette('', items).map(groupOf)).toEqual(['In this song', 'In this song', 'Songs', 'Songs', 'Do', 'Do']);
  });
  test('many songs don’t push the rest off an empty list, but all are found', () => {
    const many = Array.from({ length: 30 }, (_, i): PaletteItem => ({ kind: 'song', id: `n${i}`, label: `Song ${i}` }));
    expect(ids('', [...many, ...items]).at(-1)).toBe('loopToggle');
    expect(ids('song 29', [...many, ...items])[0]).toBe('n29');
  });
  test('direct substring beats a scattered match', () => {
    expect(rankPalette('loop', items)[0]).toMatchObject({ kind: 'section' });
    expect(ids('chorus')).toEqual([1]);
  });
  test('scattered letters don’t count when the word is there as typed', () => {
    const song: PaletteItem = { kind: 'song', id: 'far', label: 'Move Every Tired Rusty Old Nail Or Metal Edge' };
    expect(ids('metronome', [song, ...items])).toEqual(['metronome']);
  });
  test('fuzzy subsequence finds songs; misses are dropped', () => {
    expect(ids('svnlk')).toEqual(['s2']);
    expect(ids('zzz')).toEqual([]);
  });
  test('an action is found by its old name too', () => {
    const named = Object.entries(OLD_LABELS).map(([id, also]): PaletteItem => ({
      kind: 'action',
      id: id as Action,
      label: ACTION_LABELS[id as Action]!,
      also,
    }));
    for (const n of named) expect(ids(n.also!.split(',')[0]!, named)[0]).toBe(n.id);
  });
  test('limit caps the list', () => {
    expect(rankPalette('', items, 2)).toHaveLength(2);
  });
  test('every action that is listed has a drawing', () => {
    const listed = (Object.keys(ACTION_LABELS) as Action[]).filter((a) => a !== 'palette');
    expect(listed.filter((a) => !ACTION_ICONS[a])).toEqual([]);
  });
});

test('every old name in the table of names (docs/38) finds the new one', () => {
  const doc = readFileSync(new URL('../../../docs/38-design.md', import.meta.url), 'utf8');
  const table = doc.split('| Name | Instead of |')[1]!.split(/\r?\n\r?\n/)[0]!;
  const rows = [...table.matchAll(/^\| ([^|]+) \| ([^|]+) \|/gm)].filter((m) => !m[1]!.startsWith('-'));
  expect(rows.length).toBeGreaterThan(9);
  const all: PaletteItem[] = [
    { kind: 'section', id: 0, color: 'red', label: 'Verse 2', also: partWords('Verse 2', 8) },
    ...ACTIONS.map((a): PaletteItem => ({ kind: 'action', id: a, label: (ACTION_LABELS[a] ?? '').split(': ')[0]!, also: OLD_LABELS[a] })),
    ...Object.entries(OLD_WORDS).map(([label, also]): PaletteItem => ({ kind: 'do', id: label, icon: 'info', label, also, run: () => {} })),
  ];
  for (const [, name, old] of rows)
    for (const was of old!.replace(/, except.*/, '').split(', '))
      expect(
        rankPalette(was, all).map((i) => i.label.toLowerCase()),
        was,
      ).toContainEqual(expect.stringContaining(name!.trim().toLowerCase()));
  for (const word of ['track setup', 'auto-align', 'make shared', 'transcribe', 'invite'])
    expect(rankPalette(word, all).length, word).toBe(1);
});
