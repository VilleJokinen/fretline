/**
 * Writes test/fixtures/upgrade/<tag>.json: what each released version saved, made by running that
 * version's own code. Run by hand when a release is added (it needs the tags and `git`):
 *
 *   git fetch --tags && bun apps/desktop/test/upgrade/generate.ts v0.14.0
 *
 * A fixture that is already there must not be rewritten: it is what people have on their disks.
 * The browser build's records are in `library`, `localStorage`, `recordings` and `backing`
 * (IndexedDB keys `<song>/<file>`); the desktop app keeps the same texts in files (docs/09).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeIndexedDB } from './fake-idb.ts';

const ROOT = join(import.meta.dir, '../../../..');
const OUT = join(import.meta.dir, '../fixtures/upgrade');

/** The tag's sources in a temporary folder, with the packages they import. */
function checkout(tag: string): string {
  const dir = mkdtempSync(join(tmpdir(), `upgrade-${tag}-`));
  const tar = execFileSync('git', ['archive', tag, 'packages', 'apps/desktop/src', 'package.json', 'tsconfig.base.json'], {
    cwd: ROOT,
    maxBuffer: 1 << 28,
  });
  execFileSync('tar', ['-x', '-C', dir], { input: tar });
  mkdirSync(join(dir, 'node_modules/@fretline'), { recursive: true });
  mkdirSync(join(dir, 'node_modules/@coderline'), { recursive: true });
  symlinkSync(join(dir, 'packages/song-core'), join(dir, 'node_modules/@fretline/song-core'));
  symlinkSync(realpathSync(join(ROOT, 'packages/song-core/node_modules/zod')), join(dir, 'node_modules/zod'));
  symlinkSync(realpathSync(join(ROOT, 'node_modules/@coderline/alphatab')), join(dir, 'node_modules/@coderline/alphatab'));
  // The bundled examples are read with Vite's import.meta.glob, and aren't stored anyway.
  writeFileSync(join(dir, 'apps/desktop/src/library/builtins.ts'), 'export const BUILTIN_FILES = {};\n');
  return dir;
}

/** A localStorage that records what the old code puts in it. */
function fakeStorage(data: Record<string, string>) {
  return {
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => void (data[k] = v),
    removeItem: (k: string) => void delete data[k],
    key: (i: number) => Object.keys(data)[i] ?? null,
    get length() {
      return Object.keys(data).length;
    },
  };
}

/** Every setting turned away from its default, so a lost one shows. Old versions drop what they don't know. */
const SETTINGS = {
  theme: 'light',
  audio: {
    soundFont: 'user-strat.sf2',
    latencyOffsetMs: 37,
    masterVolume: 0.4,
    metronomeVolume: 1.5,
    reverb: 0.3,
    compressor: true,
    mutedGuitar: true,
    experimentalEngine: true,
    ampSim: false,
  },
  practice: {
    countIn: true,
    loopCountIn: 'firstPass',
    metronome: true,
    returnToStart: false,
    grading: false,
    dailyMinutes: 25,
    trainer: { startPercent: 55, targetPercent: 120, step: 7, advance: 'everyN', n: 4, onBad: 'stepBack', onTarget: 'push' },
  },
  display: {
    zoom: 1.3,
    defaultView: 'horizontal',
    reducedMotion: true,
    showLibrary: false,
    showMixer: false,
    tabEditor: false,
    editorHearNotes: false,
    editorHint: false,
    practiceHint: false,
    fretboard: true,
    fretboardFlip: true,
    transcription: true,
    harmonize: true,
    tabStringColors: true,
  },
  library: { sort: 'title', showExamples: false, showTestSongs: true },
  shortcuts: { play: 'KeyP', loop: 'Shift+KeyL' },
  profile: { id: 'k3v9x0q2m8r1t5ab', name: 'Ville', color: '#e8a33d' },
  sharing: { server: 'https://sync.example.test', createToken: 'share-code-1' },
  claude: { defaultTuning: 'Drop C#', reviewSharedEdits: false },
  updates: { checkAtStartup: false, skipVersion: '0.9.9' },
  recording: {
    device: 'wasapi:{g2x}',
    deviceName: 'Line 6 G2X',
    channel: 'right',
    offsets: { 'wasapi:{g2x}': -12.5 },
    calibrations: { 'wasapi:{g2x}': { offsetMs: -12.5, spreadMs: 1, used: 8, total: 10, at: '2026-12-10T10:00:00.000Z' } },
    exportFolder: 'D:\\Music\\Exports',
    exportFormat: 'flac',
    transcribeSensitivity: 'strict',
    transcribeGuide: false,
  },
};

const VIEW = {
  zoom: 1.5,
  view: 'horizontal',
  speed: 0.75,
  loop: { firstBar: 1, lastBar: 3, enabled: true },
  mute: [1],
  solo: [0],
  volume: { 0: 0.5, 1: 1.2 },
  pan: { 1: -0.5 },
  reverbSend: { 0: 0.25 },
  reverb: 0.4,
  myTracks: [0],
  myPartMuted: true,
  shown: [0],
  programs: { 0: 30 },
  goalBpm: 140,
};

const ATEX = '\\title "Imported riff" \\tempo 100 . 3.3.4 5.3 7.3 5.3 |';
const enc = new TextEncoder();
const dec = new TextDecoder();
/** A tiny 16-bit WAV: what matters is that the bytes come back. */
const WAV = () => {
  const b = new Uint8Array(44 + 8);
  const v = new DataView(b.buffer);
  b.set(enc.encode('RIFF'), 0);
  v.setUint32(4, b.length - 8, true);
  b.set(enc.encode('WAVEfmt '), 8);
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 48000, true);
  v.setUint32(28, 96000, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  b.set(enc.encode('data'), 36);
  v.setUint32(40, 8, true);
  b.set([1, 0, 2, 0, 3, 0, 4, 0], 44);
  return b;
};

async function generate(tag: string) {
  const dir = checkout(tag);
  const load = async (path: string) => import(join(dir, path));
  const has = (path: string) => existsSync(join(dir, path));
  const data: Record<string, string> = {};
  const storage = fakeStorage(data);
  const idb = fakeIndexedDB();
  Object.assign(globalThis, { indexedDB: idb.indexedDB, localStorage: storage });

  const core = await load('packages/song-core/src/index.ts');
  const settings = await load('apps/desktop/src/settings/settings.ts');
  const library = await load('apps/desktop/src/library/library.ts');
  const stats = await load('apps/desktop/src/practice/stats.ts');
  const store = new settings.LocalStore('fretline.', storage);

  // The library: a Song JSON song renamed and edited, one only renamed, and an import.
  const song = JSON.parse(await Bun.file(join(dir, 'packages/fixtures/valid/minimal.json')).text());
  const browser = new library.BrowserLibrary();
  const add = async (name: string, text: string) => (await browser.add(name, enc.encode(text))).id as string;
  const edited = await add('edited.json', JSON.stringify({ ...song, meta: { ...song.meta, title: 'Edited riff' } }, null, 2) + '\n');
  const renamed = await add('renamed.json', JSON.stringify({ ...song, meta: { ...song.meta, title: 'Old name' } }, null, 2) + '\n');
  const imported = await add('riff.atex', ATEX);
  const stored = JSON.parse((await browser.read(edited)).data instanceof Uint8Array ? dec.decode((await browser.read(edited)).data) : '{}');
  stored.tempo = 133;
  await browser.saveSong(edited, JSON.stringify(stored), stored.meta.revision ?? 1, false);
  await browser.rename(renamed, 'New name', 'My band');
  await browser.rename(imported, 'Imported riff (mine)', 'Me');

  // Settings, view state and the app's small keys, as that version writes them.
  const merged = settings.mergeSettings(SETTINGS);
  store.set('settings', merged);
  store.set(`view.${edited}`, settings.mergeViewState(VIEW));
  store.set('lastSong', edited);
  store.set('welcomeDone', true);
  store.set('libraryNew', { since: 1_700_000_000_000, opened: [edited] });

  // Practice: a few sessions, the older ones compacted, and a line torn by a crash.
  const statsBackend = new stats.BrowserStats(storage);
  const writer = new stats.StatsWriter(statsBackend, 600, 300);
  for (let day = 1; day <= 4; day++) {
    const t = (min: number) => `2026-12-0${day}T10:0${min}:00.000Z`;
    const range = { section: 'riff', fromBar: 1, toBar: 2 };
    writer.write(edited, [
      { t: t(0), e: 'session_start', rev: 1 },
      { t: t(1), e: 'pass', range, speed: 0.8, bpm: 96, ms: 5000, grade: 'good' },
      { t: t(2), e: 'pass', range, speed: 0.9, bpm: 108, ms: 5000, grade: 'bad' },
      { t: t(3), e: 'session_end', playedMs: 60_000 },
    ]);
  }
  await writer.flush();
  await statsBackend.append(edited, '{"t":"2026-12-05T10:00:00.000Z","e":"sess');

  // Takes of the edited song (the browser build records from v0.8.0; the desktop app before).
  const takes = await load('apps/desktop/src/recording/takes.ts');
  const take = (id: string, name: string) => ({
    id,
    name,
    file: `${id}.wav`,
    createdAt: '2026-12-10T12:00:00Z',
    startMs: -12,
    offsetMs: 0,
    durationMs: 4000,
    device: 'G2X',
  });
  let file = takes.emptyTakes();
  file = takes.addTake(file, song.tracks[0].id, take('01TAKE0000000000000000000A', 'Take 1'));
  file = takes.addTake(file, song.tracks[0].id, take('01TAKE0000000000000000000B', 'Solo'));
  file = takes.setActive(file, song.tracks[0].id, '01TAKE0000000000000000000A');
  file = takes.setOffset(file, song.tracks[0].id, '01TAKE0000000000000000000A', 23.5);
  const takesText: string = takes.serializeTakes(file);
  const recordings: Record<string, string> = { [`${edited}/takes.json`]: takesText };
  for (const t of file.tracks[song.tracks[0].id].takes) recordings[`${edited}/${t.file}`] = Buffer.from(WAV()).toString('base64');

  // Backing tracks (from v0.13.0).
  const backing: Record<string, string> = {};
  if (has('apps/desktop/src/backing/clips.ts')) {
    const clips = await load('apps/desktop/src/backing/clips.ts');
    let c = clips.addClip(
      clips.emptyClips(),
      clips.clipFromImport(
        {
          id: '01CLIP0000000000000000000A',
          file: '01CLIP0000000000000000000A.wav',
          peaks: '01CLIP0000000000000000000A.peaks',
          codec: 'pcm',
          sampleRate: 48000,
          channels: 1,
          frames: 4,
          durationMs: 4000,
          bytes: 52,
          partial: false,
        },
        'Drum loop.wav',
        new Date('2026-12-18T10:00:00Z'),
      ),
    );
    c = clips.updateClip(c, '01CLIP0000000000000000000A', {
      offsetMs: 250,
      gainDb: -6,
      pan: 0.5,
      repeat: true,
      volume: 0.8,
      firstBeatMs: 100,
      fileBpm: 96,
    });
    backing[`${edited}/clips.json`] = clips.serializeClips(c);
    backing[`${edited}/01CLIP0000000000000000000A.wav`] = Buffer.from(WAV()).toString('base64');
  }

  // A shared song (from v0.10.0): the record and the offline copy, as that version keeps them.
  if (has('apps/desktop/src/shared/client.ts')) {
    const id = 'shared-0123456789abcdef-AbC_-123xyZ0';
    store.set('shared', [
      {
        id,
        server: 'https://sync.example.test',
        room: '0'.repeat(64),
        song: 'AbC_-123xyZ0',
        key: 'k'.repeat(43),
        title: 'Friday jam',
        role: 'owner',
        addedAt: 1_765_000_000_000,
      },
    ]);
    const valid = core.validate(JSON.stringify({ ...song, meta: { ...song.meta, title: 'Friday jam' } })).song;
    store.set(`shared.cache.${id}`, JSON.stringify(core.compact(valid)));
  }

  // Shared as a .fretline file (from v0.7.0): the renamed song, as that version builds it.
  let bundle: string | undefined;
  if (has('apps/desktop/src/library/bundle.ts')) {
    const b = await load('apps/desktop/src/library/bundle.ts');
    const read = await browser.read(renamed);
    const bytes = b.buildBundle(
      {
        song: { fileName: read.entry.fileName ?? 'song.json', bytes: read.data, title: read.entry.title, artist: read.entry.artist },
        takes: null,
        audio: new Map(),
      },
      new Date('2026-12-15T10:00:00Z'),
    );
    bundle = Buffer.from(bytes).toString('base64');
  }

  const records = [...idb.stores.get('fretline/files')!.values()] as Record<string, unknown>[];
  const fixture = {
    tag,
    ids: { edited, renamed, imported },
    library: records.map((r) => ({
      ...r,
      bytes: dec.decode(r.bytes as Uint8Array),
      ...(r.history
        ? { history: (r.history as { revision: number; bytes: Uint8Array }[]).map((h) => ({ ...h, bytes: dec.decode(h.bytes) })) }
        : {}),
    })),
    localStorage: data,
    recordings,
    ...(Object.keys(backing).length ? { backing } : {}),
    ...(bundle ? { bundle } : {}),
  };
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, `${tag}.json`), JSON.stringify(fixture, null, 1) + '\n');
  rmSync(dir, { recursive: true, force: true });
  console.log(tag, records.length, 'songs', Object.keys(data).length, 'keys');
}

const tags = process.argv.slice(2);
if (!tags.length) throw new Error('name the tags to generate, e.g. v0.6.0');
for (const tag of tags) await generate(tag);
