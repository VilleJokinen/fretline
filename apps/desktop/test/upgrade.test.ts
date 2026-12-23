/**
 * Updating loses nothing: what each release since v0.6.0 saved (test/fixtures/upgrade, made by that
 * release's own code) opened with today's code. The desktop app keeps the same texts in files, so
 * what holds for settings, view state, stats, takes and backing clips here holds there too.
 */
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { aggregateStats, parseStatsLog, parseStatsSummary, validate } from '@fretline/song-core';
import { fakeIndexedDB } from './upgrade/fake-idb.ts';
import { fixtures, records, type Fixture } from './upgrade/load.ts';

// builtins.ts uses Vite's import.meta.glob. A mock holds for the whole test run, so this is the one
// browser-library.test.ts sets: whichever file runs first, both see the same example.
const MINIMAL = readFileSync(join(import.meta.dir, '../../../packages/fixtures/valid/minimal.json'), 'utf8');
mock.module('../src/library/builtins.ts', () => ({
  BUILTIN_FILES: { '../../../../packages/fixtures/valid/minimal.json': MINIMAL },
}));
const { BrowserLibrary } = await import('../src/library/library.ts');
const { LocalStore, mergeSettings, mergeViewState, parseInputChannel } = await import('../src/settings/settings.ts');
const { BrowserStats, StatsWriter } = await import('../src/practice/stats.ts');
const { parseTakes } = await import('../src/recording/takes.ts');
const { parseClips } = await import('../src/backing/clips.ts');
const { readBundle } = await import('../src/library/bundle.ts');

const dec = new TextDecoder();
const text = (data: string | Uint8Array) => (typeof data === 'string' ? data : dec.decode(data));

let stores: Map<string, Map<string, unknown>>;
let local: Record<string, string>;
const storage = () =>
  ({
    getItem: (k: string) => local[k] ?? null,
    setItem: (k: string, v: string) => void (local[k] = v),
    removeItem: (k: string) => void delete local[k],
    key: (i: number) => Object.keys(local)[i] ?? null,
    get length() {
      return Object.keys(local).length;
    },
  }) as Storage;

/** A browser as `f.tag` left it. */
function install(f: Fixture): void {
  const idb = fakeIndexedDB();
  stores = idb.stores;
  stores.set('fretline/files', new Map(records(f).map((r) => [r.id, r])));
  globalThis.indexedDB = idb.indexedDB;
  local = { ...f.localStorage };
}

/** Everything stored, to see that reading wrote nothing. */
const snapshot = () => structuredClone({ local, files: [...stores.get('fretline/files')!] });

beforeEach(() => {
  local = {};
});

describe.each(fixtures().map((f) => [f.tag, f] as const))('data saved by %s', (_tag, f) => {
  const { edited, renamed, imported } = f.ids;
  const saved = (key: string) => JSON.parse(f.localStorage[`fretline.${key}`]!) as Record<string, unknown>;

  test('the library has every song, under the names the user gave them', async () => {
    install(f);
    const library = new BrowserLibrary();
    const list = await library.list();
    // The bundled examples are left out: they are not stored.
    expect(Object.fromEntries(list.filter((e) => e.source === 'imported').map((e) => [e.id, e.title]))).toEqual({
      [edited]: 'Edited riff',
      [renamed]: 'New name',
      [imported]: 'Imported riff (mine)',
    });
    for (const id of [edited, renamed]) {
      const { data } = (await library.read(id))!;
      expect(validate(text(data)).ok).toBe(true);
    }
    expect(text((await library.read(imported))!.data)).toBe(f.library.find((r) => r.id === imported)!.bytes);
    // The editor's version from before the edit.
    const history = await library.history(edited);
    expect(history.map((r) => r.revision)).toEqual([2, 1]);
    expect(validate(await library.readRevision(edited, 1)).song!.tempo).toBe(100);
    expect(validate(text((await library.read(edited))!.data)).song!.tempo).toBe(133);
  });

  test('settings and view state keep every value', () => {
    install(f);
    const store = new LocalStore('fretline.', storage());
    const settings = saved('settings') as { recording?: { channel?: unknown; transcribeModel?: unknown } };
    // The second transcription model was taken out for its licence (docs/25); there is nothing to choose.
    delete settings.recording?.transcribeModel;
    // 'left' and 'right' were inputs 1 and 2 before inputs were numbered.
    if (settings.recording) settings.recording.channel = parseInputChannel(settings.recording.channel);
    expect(mergeSettings(store.get('settings'))).toMatchObject(settings);
    expect(mergeViewState(store.get(`view.${edited}`)) as object).toEqual(saved(`view.${edited}`));
    expect(store.get('lastSong')).toBe(edited);
  });

  test('practice stats count every session, compacted and not', async () => {
    install(f);
    const { log, summary } = await new StatsWriter(new BrowserStats(storage())).read(edited);
    const stats = aggregateStats(parseStatsLog(log), { summary: parseStatsSummary(summary) });
    expect(stats.totals).toEqual({ sessions: 4, playedMinutes: 4, lastPracticed: '2026-12-04' });
    expect(stats.sections).toMatchObject([{ section: 'riff', passes: 8, goodRate: 0.5, maxAttemptedBpm: 108 }]);
    expect(await new BrowserStats(storage()).lastPracticed()).toEqual({ [edited]: Date.parse('2026-12-04T10:03:00.000Z') });
  });

  test('compacting an old log that stops halfway counts nothing twice, and can be run again', async () => {
    install(f);
    const real = storage();
    const read = async () => {
      const { log, summary } = await new StatsWriter(new BrowserStats(storage())).read(edited);
      return aggregateStats(parseStatsLog(log), { summary: parseStatsSummary(summary) }).totals;
    };
    const totals = await read();
    // The summary is written, then the tab closes before the log is cut.
    let writes = 0;
    const dies = {
      ...real,
      getItem: real.getItem,
      setItem: (k: string, v: string) => {
        if (++writes > 1) throw new Error('closed');
        real.setItem(k, v);
      },
    } as Storage;
    const before = local[`fretline.stats.${edited}.summary`];
    const stats = new BrowserStats(dies);
    const { planCompaction } = await import('@fretline/song-core');
    const plan = planCompaction(await stats.read(edited), parseStatsSummary(before), 1)!;
    await expect(stats.compact(edited, JSON.stringify(plan.summary), plan.dropBytes)).rejects.toThrow('closed');
    expect(local[`fretline.stats.${edited}.summary`]).not.toBe(before);
    expect(await read()).toEqual(totals);
    const again = planCompaction(await new BrowserStats(storage()).read(edited), plan.summary, 1);
    if (again) await new BrowserStats(storage()).compact(edited, JSON.stringify(again.summary), again.dropBytes);
    expect(await read()).toEqual(totals);
  });

  test('takes and backing tracks read back whole', () => {
    const takes = f.recordings[`${edited}/takes.json`]!;
    expect(parseTakes(takes) as object).toEqual(JSON.parse(takes));
    const clips = f.backing?.[`${edited}/clips.json`];
    if (clips) expect(parseClips(clips) as object).toEqual(JSON.parse(clips));
  });

  test('a shared song is still listed, with its offline copy', () => {
    if (!f.localStorage['fretline.shared']) return;
    install(f);
    const store = new LocalStore('fretline.', storage());
    const list = store.get('shared') as { id: string; key: string }[];
    expect(list.map((s) => [typeof s.id, typeof s.key])).toEqual([['string', 'string']]);
    expect(validate(store.get(`shared.cache.${list[0]!.id}`) as string).ok).toBe(true);
  });

  test('a .fretline shared by that release still reads, with the name the sharer saw', async () => {
    if (!f.bundle) return;
    const { song } = await readBundle(Buffer.from(f.bundle, 'base64'));
    expect(song.title).toBe('New name');
    expect(validate(text(song.bytes)).ok).toBe(true);
  });

  test('opening twice changes nothing more', async () => {
    install(f);
    const before = snapshot();
    const open = async () => {
      const library = new BrowserLibrary();
      const out = [];
      for (const e of await library.list()) out.push([e, (await library.read(e.id))!.data, await library.history(e.id)]);
      await new StatsWriter(new BrowserStats(storage())).read(edited);
      return structuredClone(out);
    };
    const first = await open();
    expect(await open()).toEqual(first);
    expect(snapshot()).toEqual(before);
  });
});

test('a song from a later version is refused on open, and renaming it keeps what this version doesn’t know', async () => {
  const idb = fakeIndexedDB();
  idb.stores.set('fretline/files', new Map());
  globalThis.indexedDB = idb.indexedDB;
  const library = new BrowserLibrary();
  const later = { format: 'fretline.song', version: 2, meta: { title: 'Later' }, somethingNew: { kept: true } };
  const { id } = await library.add('later.json', new TextEncoder().encode(JSON.stringify(later)));
  const read = async () => text((await library.read(id))!.data);
  expect(validate(await read()).diagnostics[0]!.message).toContain('newer');
  expect(await read()).toBe(JSON.stringify(later));
  await library.rename(id, 'Renamed');
  expect(JSON.parse(await read())).toMatchObject({ version: 2, somethingNew: { kept: true }, meta: { title: 'Renamed' } });
});
