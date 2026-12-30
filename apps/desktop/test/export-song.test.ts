/**
 * Exporting songs from the app (library/exportSong.ts, docs/03#exported-formats): every kind of
 * song, in every format offered, with the network cut off and no account. What each format keeps is
 * tested in packages/song-core/test/export-score.test.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { plugin } from 'bun';
import { compileModule } from 'svelte/compiler';
import { readFileSync } from 'node:fs';
import * as alphaTab from '@coderline/alphatab';
import { expand, validate } from '@fretline/song-core';
import { scoreToSong } from '@fretline/song-core/import-score';
import { buildSongExport, exportOptions, type ExportKind } from '../src/library/exportSong.ts';
import type { SongEntry } from '../src/library/library.ts';

plugin({
  name: 'svelte-rune-modules',
  setup(build) {
    build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
      const js = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
      return { contents: compileModule(js, { filename: path, generate: 'client' }).js.code, loader: 'js' };
    });
  },
});

let App: typeof import('../src/app.svelte.ts').App;
const g = globalThis as { window?: unknown; Element?: unknown };
const had = { window: 'window' in g, Element: 'Element' in g };
const realFetch = globalThis.fetch;
let requests = 0;
beforeAll(async () => {
  g.window ??= globalThis;
  g.Element ??= class Element {};
  ({ App } = await import('../src/app.svelte.ts'));
  globalThis.fetch = (() => {
    requests++;
    return Promise.reject(new TypeError('Failed to fetch'));
  }) as unknown as typeof fetch;
});
beforeEach(() => void (requests = 0));
afterAll(() => {
  globalThis.fetch = realFetch;
  if (!had.window) delete g.window;
  if (!had.Element) delete g.Element;
});

const fixture = (p: string) => new Uint8Array(readFileSync(new URL(`../../../packages/fixtures/${p}`, import.meta.url)));
const text = (b: Uint8Array) => new TextDecoder().decode(b);
const enc = (s: string) => new TextEncoder().encode(s);
const entry = (over: Partial<SongEntry>): SongEntry => ({
  id: 'S1',
  title: 'My Song',
  artist: 'Me',
  tags: [],
  author: 'user',
  format: 'json',
  source: 'imported',
  addedAt: 1,
  ...over,
});

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1"><work><work-title>Old</work-title></work>
<part-list><score-part id="P1"><part-name>Guitar</part-name></score-part></part-list>
<part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time>
<clef><sign>TAB</sign><line>5</line></clef><staff-details><staff-lines>6</staff-lines>
${['E2', 'A2', 'D3', 'G3', 'B3', 'E4'].map((p, i) => `<staff-tuning line="${i + 1}"><tuning-step>${p[0]}</tuning-step><tuning-octave>${p[1]}</tuning-octave></staff-tuning>`).join('')}</staff-details></attributes>
<note><pitch><step>E</step><octave>2</octave></pitch><duration>4</duration><type>whole</type>
<notations><technical><string>6</string><fret>0</fret></technical></notations></note></measure></part></score-partwise>`;

const read = (bytes: Uint8Array) => scoreToSong(alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes)).song;
/** What a Song JSON file plays, however compactly it is written. */
const played = (json: string) => {
  const { meta, tracks, ...song } = validate(json).song!;
  const { bars } = expand({ meta, tracks, ...song });
  // Where a beat is written in the file changes with how compactly it is written.
  return { meta, tracks, bars: JSON.parse(JSON.stringify(bars, (k, v) => (k === 'src' ? undefined : v))) };
};
const fretsOf = (s: ReturnType<typeof read>) =>
  s.sections.flatMap((x) =>
    x.bars.flatMap((b) => Object.values(b.tracks ?? {}).flatMap((t) => (t.beats ?? []).flatMap((q) => (q.notes ?? []).map((n) => n.f)))),
  );

describe('the formats a song is offered in', () => {
  const kinds = (e: Partial<SongEntry>) => exportOptions(entry(e)).map((o) => `${o.kind}${o.ext}`);
  test('own songs, imported tabs, and Guitar Pro files that already are one', () => {
    expect(kinds({})).toEqual(['gp.gp', 'midi.mid', 'atex.atex', 'original.json']);
    expect(kinds({ format: 'musicxml', fileName: 'source.mxl' })).toEqual(['gp.gp', 'midi.mid', 'original.mxl']);
    expect(kinds({ format: 'gp', fileName: 'source.gp5' })).toEqual(['gp.gp', 'midi.mid', 'original.gp5']);
    expect(kinds({ format: 'gp', fileName: 'source.gp' })).toEqual(['original.gp', 'midi.mid']);
  });

  test('each says what it loses, and only the original loses nothing', () => {
    for (const format of ['json', 'gp', 'musicxml', 'atex'] as const)
      for (const o of exportOptions(entry({ format }))) expect(!o.loses).toBe(o.kind === 'original');
  });
});

describe('files', () => {
  test('imported files: the original unchanged, Guitar Pro and MIDI with the library’s title', async () => {
    const gp = fixture('import/three-section-song.gp');
    const cases = [
      { e: entry({ format: 'gp', fileName: 'source.gp' }), data: gp, kinds: ['original', 'midi'] },
      { e: entry({ format: 'musicxml', fileName: 'source.musicxml' }), data: enc(XML), kinds: ['gp', 'midi', 'original'] },
      {
        e: entry({ format: 'atex', fileName: 'source.atex' }),
        data: fixture('golden/seven-string.atex'),
        kinds: ['gp', 'midi', 'original'],
      },
    ];
    for (const { e, data, kinds } of cases) {
      expect(exportOptions(e).map((o) => o.kind as string)).toEqual(kinds);
      expect((await buildSongExport(e, data, 'original')).bytes).toEqual(data);
      const midi = await buildSongExport(e, data, 'midi');
      expect(midi.fileName).toBe('My Song.mid');
      expect(text(midi.bytes.subarray(0, 4))).toBe('MThd');
      if (!kinds.includes('gp')) continue;
      const back = read((await buildSongExport(e, data, 'gp')).bytes);
      expect(back.meta).toMatchObject({ title: 'My Song', artist: 'Me' });
      expect(fretsOf(back).length).toBeGreaterThan(0);
      expect(fretsOf(back)).toEqual(fretsOf(read(data)));
    }
  });

  test('a shared song leaves out the ids that only mean something in its room', async () => {
    const song = validate(text(fixture('valid/riff-drop-c-sharp.json'))).song!;
    const ids = structuredClone(song);
    ids.sections.forEach((s, i) => s.bars.forEach((b, j) => ((b as { id?: string }).id = `bar${i}x${j}`)));
    const out = await buildSongExport(entry({ source: 'shared' }), JSON.stringify(ids), 'original');
    expect(text(out.bytes)).not.toContain('bar0x0');
    expect(played(text(out.bytes))).toEqual(played(JSON.stringify(song)));
  });

  test('a song with an error still comes out as its own file, and says so for the rest', async () => {
    const broken = enc('{"format":"fretline.song"');
    expect((await buildSongExport(entry({}), broken, 'original')).bytes).toEqual(broken);
    await expect(buildSongExport(entry({}), broken, 'gp')).rejects.toThrow('Export it as Song JSON instead');
  });
});

describe('from the app, with no server, account or plan', () => {
  const SONG = text(fixture('valid/riff-drop-c-sharp.json'));
  /** The app's real export code on a bare object, with a plan that has lapsed and nobody signed in. */
  function setup(over: Record<string, unknown> = {}) {
    const saved: { name: string; bytes: Uint8Array }[] = [];
    const messages: string[] = [];
    const files = new Map([
      ['own', SONG],
      ['demo', SONG],
    ]);
    const cache = new Map([['room', SONG]]);
    const host: Record<string, unknown> = {
      library: {
        read: async (id: string) => (files.has(id) ? { entry: entry({ id }), data: files.get(id)! } : null),
        saveExport: async (name: string, bytes: Uint8Array) => {
          saved.push({ name, bytes });
          return name;
        },
      },
      settings: { recording: { exportFolder: null } },
      account: { signedIn: false, token: null },
      pro: { owned: false },
      proGating: true,
      recorderBackend: null,
      readForShare: async () => {},
      current: null,
      exportBusy: false,
      share: null,
      drafts: { viewing: () => false },
      shared: { asked: () => {}, byId: (id: string) => ({ id }), live: () => null, cached: async (id: string) => cache.get(id) ?? null },
      notify: (m: string) => void messages.push(m),
      ...over,
    };
    const P = App.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
    for (const k of ['openExport', 'openShare', 'exportSong', 'readShared']) host[k] = (...a: unknown[]) => P[k]!.apply(host, a);
    const run = async (e: SongEntry, kind: ExportKind) => {
      (host.openExport as (e: SongEntry) => void)(e);
      await (host.exportSong as (k: ExportKind) => Promise<void>)(kind);
    };
    return { host, run, saved, messages };
  }

  const songs = [
    entry({ id: 'own' }),
    entry({ id: 'demo', source: 'builtin' }),
    entry({ id: 'room', source: 'shared' }), // the last copy of a shared song, whatever its room says now
  ];
  for (const e of songs)
    test(`${e.source}: every format`, async () => {
      const a = setup();
      for (const o of exportOptions(e)) await a.run(e, o.kind);
      expect(a.saved.map((s) => s.name)).toEqual(['My Song.gp', 'My Song.mid', 'My Song.atex', 'My Song.json']);
      expect(a.messages.every((m) => m.startsWith('Exported My Song: '))).toBe(true);
      expect(read(a.saved[0]!.bytes).tracks[0]!.tuning).toEqual(validate(SONG).song!.tracks[0]!.tuning!);
      expect(played(text(a.saved[3]!.bytes))).toEqual(played(SONG));
      expect(requests).toBe(0);
    });

  test('the open song is saved first, so the file has the last edit', async () => {
    let flushed = 0;
    const a = setup({ current: entry({ id: 'own' }), flushSave: async () => void flushed++ });
    await a.run(entry({ id: 'own' }), 'original');
    expect(flushed).toBe(1);
  });

  test('a shared song never opened here is refused, not exported empty', async () => {
    const a = setup();
    await a.run(entry({ id: 'unseen', source: 'shared' }), 'gp');
    expect(a.saved).toEqual([]);
    expect(a.messages).toEqual(["Couldn't export My Song: it was never opened on this device. Open it once while online first."]);
  });
});
