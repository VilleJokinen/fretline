import { describe, expect, test } from 'bun:test';
import { isNewSong, markOpened, parseQuery, searchLibrary, tagCounts, toggleTagInQuery, type SongEntry } from '../src/library/library.ts';

const song = (id: string, over: Partial<SongEntry> = {}): SongEntry => ({
  id,
  title: id,
  tags: [],
  author: 'user',
  format: 'json',
  source: 'imported',
  addedAt: 100,
  ...over,
});

describe('tag filters', () => {
  const list = [
    song('Low Tide', { tags: ['riff', 'Drop C#'] }),
    song('Speed Drill', { tags: ['exercise', 'riff'] }),
    song('Ballad', { tags: ['slow'] }),
  ];

  test('parseQuery splits #tags from text', () => {
    expect(parseQuery('  #riff tide #Slow ')).toEqual({ tags: ['riff', 'slow'], text: 'tide' });
    expect(parseQuery('#')).toEqual({ tags: [], text: '#' });
  });

  test('#tag words match tags exactly and combine with text', () => {
    expect(searchLibrary(list, '#riff').map((e) => e.id)).toEqual(['Low Tide', 'Speed Drill']);
    expect(searchLibrary(list, '#RIFF drill').map((e) => e.id)).toEqual(['Speed Drill']);
    expect(searchLibrary(list, '#riff #exercise').map((e) => e.id)).toEqual(['Speed Drill']);
    expect(searchLibrary(list, '#rif')).toEqual([]);
  });

  test('tagCounts orders by use, merges case', () => {
    const counts = tagCounts([...list, song('x', { tags: ['RIFF', 'riff'] })]);
    expect(counts[0]).toEqual({ tag: 'riff', count: 3 });
    expect(counts.map((c) => c.tag)).toEqual(['riff', 'Drop C#', 'exercise', 'slow']);
    expect(counts).toHaveLength(4);
  });

  test('toggleTagInQuery adds and removes', () => {
    expect(toggleTagInQuery('tide', 'riff')).toBe('tide #riff');
    expect(toggleTagInQuery('tide #Riff', 'riff')).toBe('tide');
    expect(toggleTagInQuery('', 'slow')).toBe('#slow');
  });
});

describe('new badge', () => {
  const claude = song('c1', { author: 'claude', addedAt: 200 });
  const old = song('c0', { author: 'claude', addedAt: 50 });
  const mine = song('u1', { addedAt: 200 });

  test('only Claude songs added after tracking started, until opened', () => {
    const state = { since: 100, opened: [] };
    expect(isNewSong(claude, state)).toBe(true);
    expect(isNewSong(old, state)).toBe(false);
    expect(isNewSong(mine, state)).toBe(false);
    expect(isNewSong({ ...claude, source: 'builtin' }, state)).toBe(false);
    const after = markOpened(state, 'c1', [claude, old, mine]);
    expect(isNewSong(claude, after)).toBe(false);
  });

  test('markOpened drops ids of removed songs', () => {
    const state = { since: 100, opened: ['gone', 'c1'] };
    const c2 = song('c2', { author: 'claude', addedAt: 300 });
    expect(markOpened(state, 'c2', [claude, c2]).opened).toEqual(['c1', 'c2']);
  });
});

describe('last practiced', () => {
  test('practicedLabel', async () => {
    const { practicedLabel } = await import('../src/library/library.ts');
    const now = new Date(2026, 11, 4, 18, 0).getTime();
    const ago = (d: number, h = 0) => new Date(2026, 11, 4 - d, 18 - h).getTime();
    expect(practicedLabel(ago(0, 17), now)).toBe('today');
    expect(practicedLabel(ago(1), now)).toBe('yesterday');
    expect(practicedLabel(ago(5), now)).toBe('5d ago');
    expect(practicedLabel(ago(20), now)).toBe('2w ago');
    expect(practicedLabel(ago(400), now)).toMatch(/2025/);
    expect(practicedLabel(now + 5000, now)).toBe('today');
  });

  test('lastEventTime skips a torn last line', async () => {
    const { lastEventTime } = await import('../src/practice/stats.ts');
    const log = '{"e":"session_start","t":"2026-12-04T10:00:00.000Z"}\n{"e":"pass","t":"2026-12-04T10:05:00.000Z"}\n{"e":"pa';
    expect(lastEventTime(log)).toBe(Date.parse('2026-12-04T10:05:00.000Z'));
    expect(lastEventTime('')).toBe(0);
  });
});
