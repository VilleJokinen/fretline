import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { entryFromMeta, formatOf, fuzzyScore, IMPORT_EXTENSIONS, prepare, searchLibrary, type SongEntry } from '../src/library/library.ts';

const FIXTURES = join(import.meta.dir, '../../../packages/fixtures');
const read = (p: string) => readFileSync(join(FIXTURES, p), 'utf8');

describe('formatOf', () => {
  test.each([
    ['song.json', 'json'],
    ['SONG.JSON', 'json'],
    ['riff.atex', 'atex'],
    ['riff.tex', 'atex'],
    ['score.musicxml', 'musicxml'],
    ['score.xml', 'musicxml'],
    ['score.mxl', 'musicxml'],
    ['a.gp', 'gp'],
    ['a.gp3', 'gp'],
    ['a.gp4', 'gp'],
    ['a.gp5', 'gp'],
    ['a.gpx', 'gp'],
    ['my.song.v2.gp5', 'gp'],
  ])('%s → %s', (name, format) => {
    expect(formatOf(name)).toBe(format as any);
  });

  test.each(['notes.txt', 'archive.zip', 'noext', 'secret.gpg', 'package.gpkg', 'image.gpj'])('%s is not a song', (name) => {
    expect(formatOf(name)).toBeNull();
  });

  test('every advertised import extension is recognised', () => {
    for (const ext of IMPORT_EXTENSIONS) expect(formatOf(`x${ext}`)).not.toBeNull();
  });
});

describe('prepare', () => {
  test('valid song JSON becomes alphaTex plus the parsed song', () => {
    const r = prepare('json', read('valid/minimal.json'));
    expect(r.kind).toBe('tex');
    if (r.kind !== 'tex') return;
    expect(r.tex.length).toBeGreaterThan(0);
    expect(r.song?.meta.title).toBeTruthy();
  });

  test('bytes are decoded for JSON', () => {
    const r = prepare('json', new TextEncoder().encode(read('valid/minimal.json')));
    expect(r.kind).toBe('tex');
  });

  test('invalid song JSON reports diagnostics instead of throwing', () => {
    const song = JSON.parse(read('invalid/E010-bar-too-long.json'));
    delete song.$expect;
    const r = prepare('json', JSON.stringify(song));
    expect(r.kind).toBe('invalid');
    if (r.kind === 'invalid') expect(r.diagnostics.some((d) => d.code === 'E010')).toBe(true);
  });

  test('preparing the same song again gives an equal copy, never a shared object', () => {
    const text = read('valid/minimal.json');
    const a = prepare('json', text);
    const b = prepare('json', text);
    expect(b).toEqual(a);
    if (a.kind !== 'tex' || b.kind !== 'tex') throw new Error('expected tex');
    expect(b.song).not.toBe(a.song);
    a.song!.meta.title = 'changed by a caller';
    const c = prepare('json', text);
    expect(c.kind === 'tex' && c.song?.meta.title).not.toBe('changed by a caller');
    // Another song still gets its own result.
    const other = JSON.parse(text);
    other.meta.title = 'Other';
    const d = prepare('json', JSON.stringify(other));
    expect(d.kind === 'tex' && d.song?.meta.title).toBe('Other');
  });

  test('unparseable JSON is invalid, not a crash', () => {
    expect(prepare('json', '{ nope').kind).toBe('invalid');
  });

  test('alphaTex passes through', () => {
    expect(prepare('atex', '\\title "x" .')).toEqual({ kind: 'tex', tex: '\\title "x" .', diagnostics: [] });
  });

  test('binary formats stay bytes; strings are encoded', () => {
    const bytes = new Uint8Array([1, 2, 3]);
    expect(prepare('gp', bytes)).toEqual({ kind: 'bytes', bytes });
    const r = prepare('musicxml', '<score/>');
    expect(r.kind).toBe('bytes');
    if (r.kind === 'bytes') expect(new TextDecoder().decode(r.bytes)).toBe('<score/>');
  });
});

describe('entryFromMeta', () => {
  test('copies well-typed fields', () => {
    const e = entryFromMeta('x', { title: 'T', artist: 'A', tags: ['a', 1, 'b'], author: 'claude', difficulty: 3 }, 'json', 'imported', 5);
    expect(e).toEqual({
      id: 'x',
      title: 'T',
      artist: 'A',
      tags: ['a', 'b'],
      author: 'claude',
      format: 'json',
      source: 'imported',
      addedAt: 5,
      difficulty: 3,
    });
  });

  test('falls back on missing or wrong-typed fields', () => {
    const e = entryFromMeta('id1', { title: '', artist: 4, tags: 'x', author: 'robot', difficulty: '3' }, 'json', 'builtin', 0);
    expect(e).toMatchObject({ title: 'Untitled song', artist: undefined, tags: [], author: 'user', difficulty: undefined });
    expect(entryFromMeta('id2', {}, 'gp', 'imported', 0).author).toBe('import');
  });
});

describe('search', () => {
  const entry = (title: string, artist?: string, tags: string[] = []): SongEntry => ({
    id: title,
    title,
    artist,
    tags,
    author: 'user',
    format: 'json',
    source: 'builtin',
    addedAt: 0,
  });

  test('fuzzyScore: substring beats subsequence, earlier beats later, miss is -1', () => {
    expect(fuzzyScore('', 'anything')).toBe(0);
    expect(fuzzyScore('riff', 'Drop C riff')).toBeGreaterThan(fuzzyScore('rff', 'Drop C riff'));
    expect(fuzzyScore('drop', 'drop c')).toBeGreaterThan(fuzzyScore('drop', 'c drop'));
    expect(fuzzyScore('xyz', 'Drop C riff')).toBe(-1);
    expect(fuzzyScore('RIFF', 'riff')).toBeGreaterThan(0);
  });

  test('fuzzyScore ignores spaces in subsequence matching', () => {
    expect(fuzzyScore('dr rf', 'drop c riff')).toBeGreaterThan(0);
  });

  test('searchLibrary filters and ranks over title, artist and tags', () => {
    const lib = [entry('Seven Eight'), entry('Backing Track', 'Claude', ['jam']), entry('Speed Exercise', undefined, ['exercise'])];
    expect(searchLibrary(lib, '  ')).toBe(lib);
    expect(searchLibrary(lib, 'claude').map((e) => e.title)).toEqual(['Backing Track']);
    expect(searchLibrary(lib, 'exercise').map((e) => e.title)).toEqual(['Speed Exercise']);
    expect(searchLibrary(lib, 'e').map((e) => e.title)[0]).toBe('Seven Eight');
    expect(searchLibrary(lib, 'qqq')).toEqual([]);
  });
});

describe('test songs', () => {
  test('the six technique sheets are test songs; demos, imports and shared songs are not', async () => {
    const { isTestSong } = await import('../src/library/library.ts');
    const { readdirSync, readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const dir = join(import.meta.dir, '../../../packages/fixtures/valid');
    const entries = readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        const meta = JSON.parse(readFileSync(join(dir, f), 'utf8')).meta;
        return { id: `builtin:${f}`, title: meta.title, difficulty: meta.difficulty, source: 'builtin' } as SongEntry;
      });
    const tests = entries.filter((e) => isTestSong(e)).map((e) => e.title);
    expect(tests.sort()).toEqual([
      'All Techniques',
      'Drums: All Pieces',
      'Minimal',
      'Seven Strings',
      'Tempo and Time Signature Changes',
      'Tuplets and Dots',
    ]);
    const e = entries.find((x) => x.title === 'Minimal')!;
    expect(isTestSong({ ...e, source: 'imported' })).toBe(false);
    expect(isTestSong({ ...e, source: 'shared' })).toBe(false);
  });
});
