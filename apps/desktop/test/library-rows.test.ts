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
  test('playedLabel', async () => {
    const { playedLabel } = await import('../src/library/library.ts');
    const now = new Date(2026, 11, 4, 18, 0).getTime();
    const ago = (d: number, h = 0) => new Date(2026, 11, 4 - d, 18 - h).getTime();
    expect(playedLabel(ago(0, 17), now)).toBe('today');
    expect(playedLabel(ago(1), now)).toBe('yesterday');
    // 4 December 2026 is a Friday.
    expect(playedLabel(ago(4), now)).toBe('Monday');
    expect(playedLabel(ago(6), now)).toBe('Saturday');
    expect(playedLabel(ago(7), now)).toBe('last week');
    expect(playedLabel(ago(20), now)).toBe('2 weeks ago');
    expect(playedLabel(ago(40), now)).toBe('October');
    expect(playedLabel(ago(330), now)).toBe('January 2026');
    expect(playedLabel(ago(400), now)).toBe('October 2025');
    expect(playedLabel(now + 5000, now)).toBe('today');
  });

  test('lastEventTime skips a torn last line', async () => {
    const { lastEventTime } = await import('../src/practice/stats.ts');
    const log = '{"e":"session_start","t":"2026-12-04T10:00:00.000Z"}\n{"e":"pass","t":"2026-12-04T10:05:00.000Z"}\n{"e":"pa';
    expect(lastEventTime(log)).toBe(Date.parse('2026-12-04T10:05:00.000Z'));
    expect(lastEventTime('')).toBe(0);
  });
});

describe('sort and settings', () => {
  test('sortEntries', async () => {
    const { sortEntries } = await import('../src/library/library.ts');
    const a = song('a', { title: 'beta 10', addedAt: 3, difficulty: 4 });
    const b = song('b', { title: 'Alpha', addedAt: 2 });
    const c = song('c', { title: 'beta 9', addedAt: 1, difficulty: 2 });
    const demo = song('builtin:x', { title: 'Aardvark', addedAt: 0, source: 'builtin' });
    const ids = (l: SongEntry[]) => l.map((e) => e.id);
    const list = [demo, c, b, a];
    expect(ids(sortEntries(list, 'newest'))).toEqual(['a', 'b', 'c', 'builtin:x']);
    expect(ids(sortEntries(list, 'title'))).toEqual(['builtin:x', 'b', 'c', 'a']);
    expect(ids(sortEntries(list, 'difficulty'))).toEqual(['c', 'a', 'b', 'builtin:x']);
    expect(ids(sortEntries(list, 'practiced', { c: 500, b: 100 }))).toEqual(['c', 'b', 'a', 'builtin:x']);
    expect(list[0]!.id).toBe('builtin:x');
  });

  test('sortEntries the other way round, and by what the shapes say: what isn’t known stays last', async () => {
    const { latestEntries, sortEntries } = await import('../src/library/library.ts');
    const list = ['a', 'b', 'c', 'd', 'e'].map((id, i) => song(id, { addedAt: i, difficulty: id === 'd' ? undefined : i + 1 }));
    const ids = (l: SongEntry[]) => l.map((e) => e.id).join('');
    const shapes: Record<string, { key: string | null; tempo: number }> = {
      a: { key: 'Bb', tempo: 90 },
      b: { key: 'Am', tempo: 140 },
      c: { key: 'A', tempo: 90 },
      d: { key: null, tempo: 60 },
    };
    const shape = (id: string) => shapes[id] ?? null;
    expect(ids(sortEntries(list, 'tempo', {}, { shape }))).toBe('dcabe');
    expect(ids(sortEntries(list, 'tempo', {}, { shape, reverse: true }))).toBe('bcade');
    expect(ids(sortEntries(list, 'key', {}, { shape }))).toBe('cbaed');
    expect(ids(sortEntries(list, 'key', {}, { shape, reverse: true }))).toBe('abced');
    expect(ids(sortEntries(list, 'difficulty', {}, { reverse: true }))).toBe('ecbad');
    expect(ids(sortEntries(list, 'practiced', { a: 5, b: 9 }, { reverse: true }))).toBe('abedc');
    expect(ids(sortEntries(list, 'newest', {}, { reverse: true }))).toBe('abcde');
    // A song just added is among the latest, played or not.
    expect(ids(latestEntries(list, { a: 3.5 }))).toBe('eadcb');
  });

  test('library settings merge', async () => {
    const { mergeSettings, TEST_SONGS_DEFAULT } = await import('../src/settings/settings.ts');
    // On in dev and VITE_TEST_SONGS=1 builds (Bun's import.meta.env is the process environment).
    expect(mergeSettings(undefined).library).toEqual({
      sort: 'practiced',
      reverse: false,
      homeSort: 'practiced',
      showExamples: true,
      showTestSongs: TEST_SONGS_DEFAULT,
    });
    expect(
      mergeSettings({ library: { sort: 'title', reverse: true, homeSort: 'key', showExamples: false, showTestSongs: true } }).library,
    ).toEqual({
      sort: 'title',
      reverse: true,
      homeSort: 'key',
      showExamples: false,
      showTestSongs: true,
    });
    expect(mergeSettings({ library: { sort: 'size', reverse: 1, homeSort: 'size', showExamples: 'no' } }).library).toEqual({
      sort: 'practiced',
      reverse: false,
      homeSort: 'practiced',
      showExamples: true,
      showTestSongs: TEST_SONGS_DEFAULT,
    });
  });
});
