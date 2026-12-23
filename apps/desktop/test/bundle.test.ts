import { describe, expect, test } from 'bun:test';
import { deflateRawSync } from 'node:zlib';
import { readdirSync, readFileSync } from 'node:fs';
import {
  openBundle,
  buildBundle,
  bundleFileName,
  importName,
  LIMITS,
  readBundle,
  songFileName,
  type BundleContent,
  nameFromBundle,
} from '../src/library/bundle.ts';
import { crc32, readZip, writeZip } from '../src/library/zip.ts';
import { addClip, clipFromImport, emptyClips } from '../src/backing/clips.ts';
import { addTake, emptyTakes, keepTakes, setOffset, takeBytes, type Take } from '../src/recording/takes.ts';
import { encodeWav } from '../src/recording/wav.ts';
import { PRODUCT_NAME } from '../../../product-name.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const SONG = readFileSync(new URL('../../../packages/fixtures/valid/riff-drop-c-sharp.json', import.meta.url));

const take = (id: string, startMs = 0): Take => ({
  id,
  name: `Take ${id}`,
  file: `${id}.wav`,
  createdAt: '2026-12-09T12:00:00.000Z',
  startMs,
  offsetMs: 0,
  durationMs: 1000,
});

function content(): BundleContent {
  let takes = addTake(emptyTakes(), 'guitar', take('T1', 500));
  takes = addTake(takes, 'guitar', take('T2', 2000), false);
  takes = setOffset(takes, 'guitar', 'T1', 12);
  const wav = encodeWav({ sampleRate: 48000, channels: [new Float32Array(480).fill(0.25)] });
  return {
    song: { fileName: 'song.json', bytes: new Uint8Array(SONG), title: 'Riff', artist: 'Me', tags: ['drop'] },
    takes,
    audio: new Map([
      ['T1.wav', wav],
      ['T2.wav', wav.slice()],
    ]),
  };
}

/** Little-endian fields: [bytes, value] pairs, or raw byte arrays. */
function le(...fields: ([2 | 4, number] | Uint8Array)[]): number[] {
  const out: number[] = [];
  for (const f of fields) {
    if (f instanceof Uint8Array) out.push(...f);
    else for (let i = 0; i < f[0]; i++) out.push((f[1] >>> (8 * i)) & 0xff);
  }
  return out;
}

/** A zip with arbitrary entries, stored or deflated, for hostile-input tests. */
function zip(entries: Record<string, Uint8Array | string>, deflate = false): Uint8Array {
  const list = Object.entries(entries).map(([name, d]) => ({ name, data: typeof d === 'string' ? enc(d) : d }));
  if (!deflate) return writeZip(list);
  const out: number[] = [];
  const cd: number[] = [];
  for (const { name, data } of list) {
    const comp = new Uint8Array(deflateRawSync(data));
    const n = enc(name);
    const head: ([2 | 4, number] | Uint8Array)[] = [
      [2, 20],
      [2, 0x800],
      [2, 8],
      [4, 0],
      [4, crc32(data)],
      [4, comp.length],
      [4, data.length],
      [2, n.length],
    ];
    const offset = out.length;
    out.push(...le([4, 0x04034b50], ...head, [2, 0], n, comp));
    cd.push(...le([4, 0x02014b50], [2, 20], ...head, [2, 0], [2, 0], [2, 0], [2, 0], [4, 0], [4, offset], n));
  }
  const start = out.length;
  out.push(...cd, ...le([4, 0x06054b50], [2, 0], [2, 0], [2, list.length], [2, list.length], [4, cd.length], [4, start], [2, 0]));
  return new Uint8Array(out);
}

const manifest = (extra: object = {}) => JSON.stringify({ format: 'fretline.bundle', version: 1, song: { title: 'X' }, ...extra });

describe('zip', () => {
  test('crc32 matches the reference value', () => {
    expect(crc32(enc('123456789'))).toBe(0xcbf43926);
  });

  test('round-trips stored entries and reads deflated ones', async () => {
    const z = writeZip([
      { name: 'a.txt', data: enc('hello') },
      { name: 'dir/ü.bin', data: new Uint8Array([0, 1, 2]) },
    ]);
    const es = await readZip(z);
    expect(es.map((e) => e.name)).toEqual(['a.txt', 'dir/ü.bin']);
    expect(new TextDecoder().decode(await es[0]!.read(100))).toBe('hello');
    const d = await readZip(zip({ 'b.txt': 'abc'.repeat(1000) }, true));
    expect(new TextDecoder().decode(await d[0]!.read(10_000))).toBe('abc'.repeat(1000));
  });

  test('refuses a deflated entry that inflates past the limit', async () => {
    const d = await readZip(zip({ 'big.bin': new Uint8Array(100_000) }, true));
    await expect(d[0]!.read(1000)).rejects.toThrow('too large');
  });

  test('detects corruption', async () => {
    const z = writeZip([{ name: 'a.txt', data: enc('hello') }]);
    z[30 + 5] = z[30 + 5]! ^ 0xff; // first data byte
    await expect((await readZip(z))[0]!.read(100)).rejects.toThrow('damaged');
    await expect(readZip(enc('not a zip at all, definitely not'))).rejects.toThrow('not a zip');
  });
});

describe('song bundles', () => {
  test('opens from a source and reads each take on its own', async () => {
    const z = buildBundle(content());
    const reads: number[] = [];
    const src = {
      size: z.length,
      read: async (a: number, b: number) => {
        reads.push(b - a);
        return z.subarray(a, b);
      },
    };
    const b = await openBundle(src);
    expect(b.files.sort()).toEqual(['T1.wav', 'T2.wav']);
    expect(b.song.title).toBe('Riff');
    const before = reads.length;
    expect((await b.readAudio('T2.wav')).length).toBe(content().audio.get('T2.wav')!.length);
    expect(reads.length).toBeGreaterThan(before);
    // The whole file is never read in one go.
    expect(Math.max(...reads.slice(before))).toBeLessThan(z.length / 2);
    await expect(b.readAudio('nope.wav')).rejects.toThrow('missing');
  });

  test('every fixture comes out of a bundle byte for byte', async () => {
    const dir = new URL('../../../packages/fixtures/', import.meta.url);
    const files = [...readdirSync(new URL('valid/', dir)).map((f) => `valid/${f}`), 'import/three-section-song.gp'];
    for (const f of files) {
      const bytes = new Uint8Array(readFileSync(new URL(f, dir)));
      const fileName = f.endsWith('.gp') ? 'source.gp' : 'song.json';
      const back = await readBundle(buildBundle({ song: { fileName, bytes, title: f }, takes: null, audio: new Map() }));
      expect(back.song.fileName).toBe(fileName);
      expect(back.song.bytes).toEqual(bytes);
    }
  });

  test('round-trip a song with takes, offsets and active take', async () => {
    const c = content();
    const back = await readBundle(buildBundle(c));
    expect(back.song.fileName).toBe('song.json');
    expect(back.song.bytes).toEqual(c.song.bytes);
    expect(back.song).toMatchObject({ title: 'Riff', artist: 'Me', tags: ['drop'] });
    expect(back.takes).toEqual(c.takes);
    expect(back.takes!.tracks.guitar!.active).toBe('T1');
    expect(back.takes!.tracks.guitar!.takes[0]!.offsetMs).toBe(12);
    expect([...back.audio.keys()].sort()).toEqual(['T1.wav', 'T2.wav']);
    expect(back.audio.get('T1.wav')).toEqual(c.audio.get('T1.wav')!);
  });

  test('without takes, and for imported formats', async () => {
    const c = { ...content(), takes: null, audio: new Map() };
    c.song = { ...c.song, fileName: 'source.GP5', bytes: enc('gpdata') };
    const z = buildBundle(c);
    expect((await readZip(z)).map((e) => e.name)).toEqual(['bundle.json', 'source.gp5']);
    const back = await readBundle(z);
    expect(back.takes).toBeNull();
    expect(back.song.fileName).toBe('source.gp5');
    expect(importName(back.song)).toBe('Riff.gp5');
  });

  test('refuses to build without a take’s audio', () => {
    const c = content();
    c.audio.delete('T2.wav');
    expect(() => buildBundle(c)).toThrow('T2.wav');
  });

  test('rejects paths that leave the folder (zip slip)', async () => {
    for (const evil of ['../evil.wav', 'recordings/../../x', '/etc/passwd', 'C:/Windows/x', 'recordings\\..\\x', './song.json']) {
      const z = zip({ 'bundle.json': manifest(), 'song.json': SONG, [evil]: 'x' });
      await expect(readBundle(z)).rejects.toThrow('unsafe file path');
    }
  });

  test('rejects non-bundles and newer bundles', async () => {
    await expect(readBundle(zip({ 'song.json': SONG }))).rejects.toThrow('bundle.json is missing');
    await expect(readBundle(zip({ 'bundle.json': '{"format":"other"}', 'song.json': SONG }))).rejects.toThrow(`not a ${PRODUCT_NAME}`);
    await expect(readBundle(zip({ 'bundle.json': manifest({ version: 2 }), 'song.json': SONG }))).rejects.toThrow(`newer ${PRODUCT_NAME}`);
    await expect(readBundle(zip({ 'bundle.json': manifest() }))).rejects.toThrow('no song file');
    await expect(readBundle(zip({ 'bundle.json': manifest(), 'song.json': SONG, 'source.gp5': 'x' }))).rejects.toThrow('more than one');
  });

  test('rejects missing or non-WAV take audio, ignores files takes.json does not name', async () => {
    const takes = JSON.stringify(addTake(emptyTakes(), 'g', take('A')));
    const wav = encodeWav({ sampleRate: 48000, channels: [new Float32Array(10)] });
    const base = { 'bundle.json': manifest(), 'song.json': SONG, 'recordings/takes.json': takes };
    await expect(readBundle(zip(base))).rejects.toThrow('A.wav');
    await expect(readBundle(zip({ ...base, 'recordings/A.wav': 'not audio' }))).rejects.toThrow('not a WAV');
    const ok = await readBundle(zip({ ...base, 'recordings/A.wav': wav, 'recordings/extra.wav': wav, 'notes.txt': 'hi' }, true));
    expect([...ok.audio.keys()]).toEqual(['A.wav']);
  });

  test('caps the song size', async () => {
    const big = new Uint8Array(LIMITS.song + 1);
    await expect(readBundle(zip({ 'bundle.json': manifest(), 'song.json': big }, true))).rejects.toThrow('too large');
  });

  test('file names', () => {
    expect(bundleFileName('AC/DC: Riff?')).toBe('AC_DC_ Riff_.fretline');
    expect(bundleFileName(' .. ')).toBe('Untitled.fretline');
    expect(songFileName('source.MXL')).toBe('source.mxl');
    expect(songFileName('song.json')).toBe('song.json');
    expect(() => songFileName('x.mp3')).toThrow();
  });
});

describe('the name of an imported song', () => {
  const song = (title: string, artist?: string) => ({ fileName: 'song.json', bytes: new Uint8Array(), title, artist });

  test('a bundle that names a Song JSON song differently from its file wins', () => {
    expect(nameFromBundle(song('New name'), { format: 'json', title: 'Old name', artist: 'Me' })).toEqual({
      title: 'New name',
      artist: 'Me',
    });
  });

  test('the same name, or none in the bundle, leaves the file as it is', () => {
    expect(nameFromBundle(song('Riff'), { format: 'json', title: ' Riff ' })).toBeNull();
    expect(nameFromBundle(song('Untitled song'), { format: 'json', title: 'Riff' })).toBeNull();
  });

  test('other formats take the bundle’s title and artist', () => {
    expect(nameFromBundle(song('Riff', 'Me'), { format: 'gp', title: 'Riff' })).toEqual({ title: 'Riff', artist: 'Me' });
    expect(nameFromBundle(song('Riff'), { format: 'gp', title: 'Riff' })).toBeNull();
  });
});

describe('choosing takes', () => {
  const T = (id: string): Take => ({ ...take(id), file: `${id}.wav` });
  test('keepTakes keeps only the chosen takes and drops the active one with them', () => {
    let f = addTake(emptyTakes(), 'a', T('A1'));
    f = addTake(f, 'a', T('A2'), false);
    f = addTake(f, 'b', T('B1'));
    expect(f.tracks.a!.active).toBe('A1');
    const k = keepTakes(f, new Set(['A2', 'B1']));
    expect(k.tracks.a).toEqual({ active: null, takes: [expect.objectContaining({ id: 'A2' })] });
    expect(k.tracks.b!.active).toBe('B1');
    expect(Object.keys(keepTakes(f, new Set()).tracks)).toEqual([]);
    expect(f.tracks.a!.takes.length).toBe(2); // the input is untouched
  });

  test('takeBytes matches an encoded take', () => {
    const t = { ...T('X'), durationMs: 2000 };
    const wav = encodeWav({ sampleRate: 48000, channels: [new Float32Array(96000)] });
    expect(takeBytes(t)).toBe(wav.length);
  });
});

describe('backing tracks in bundles', () => {
  const imported = (id: string) => ({
    id,
    file: `${id}.mp3`,
    peaks: `${id}.peaks`,
    codec: 'mp3',
    sampleRate: 44100,
    channels: 2,
    frames: 44100,
    durationMs: 1000,
    bytes: 3000,
    partial: false,
  });

  function withBacking(): BundleContent {
    let clips = addClip(emptyClips(), { ...clipFromImport(imported('01A'), 'Drums.mp3'), offsetMs: 120 });
    clips = addClip(clips, clipFromImport(imported('01B'), 'Bass.mp3'));
    const files = new Map<string, Uint8Array>([
      ['01A.mp3', new Uint8Array(3000).fill(7)],
      ['01A.peaks', enc('FLPK-a')],
      ['01B.mp3', new Uint8Array(200_000).map((_, i) => i & 0xff)],
      // 01B's peaks are left out: they are drawn again on import.
    ]);
    return { ...content(), backing: { clips, files } };
  }

  test('round-trips clips and their files, dropping a missing peaks name', async () => {
    const c = withBacking();
    const back = await readBundle(buildBundle(c));
    expect(back.backing!.clips.clips.map((x) => [x.name, x.offsetMs, x.peaks])).toEqual([
      ['Drums', 120, '01A.peaks'],
      ['Bass', 0, ''],
    ]);
    expect([...back.backing!.files.keys()].sort()).toEqual(['01A.mp3', '01A.peaks', '01B.mp3']);
    expect(back.backing!.files.get('01B.mp3')).toEqual(c.backing!.files.get('01B.mp3')!);
    expect(back.audio.size).toBe(2);
  });

  test('refuses to build without a clip’s audio', () => {
    const c = withBacking();
    c.backing!.files.delete('01B.mp3');
    expect(() => buildBundle(c)).toThrow('01B.mp3');
  });

  test('drops clips whose audio is not in the bundle and ignores unnamed files', async () => {
    const clips = addClip(emptyClips(), clipFromImport(imported('01A'), 'A.mp3'));
    const two = addClip(clips, clipFromImport(imported('01Z'), 'Z.mp3'));
    const z = zip({
      'bundle.json': manifest(),
      'song.json': SONG,
      'backing/clips.json': JSON.stringify(two),
      'backing/01A.mp3': 'audio',
      'backing/stray.mp3': 'x',
    });
    const b = await openBundle(z);
    expect(b.backing!.clips.map((x) => x.id)).toEqual(['01A']);
    expect(b.backingFiles).toEqual(['01A.mp3']);
    await expect(b.stream('backing', 'stray.mp3', async () => {})).rejects.toThrow('missing');
  });

  test('streams a deflated file in pieces and checks it', async () => {
    let seed = 1;
    const big = new Uint8Array(300_000).map(() => (seed = (seed * 1103515245 + 12345) >>> 0) >>> 24);
    const clips = addClip(emptyClips(), clipFromImport(imported('01A'), 'A.mp3'));
    const z = zip(
      { 'bundle.json': manifest(), 'song.json': SONG, 'backing/clips.json': JSON.stringify(clips), 'backing/01A.mp3': big },
      true,
    );
    const b = await openBundle(z);
    const parts: Uint8Array[] = [];
    await b.stream('backing', '01A.mp3', async (p) => void parts.push(p.slice()));
    expect(parts.length).toBeGreaterThan(1);
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) out.set(p, (at += p.length) - p.length);
    expect(out).toEqual(big);
    // A flipped byte in the middle of the (incompressible, so large) audio fails the read.
    const bad = z.slice();
    const i = Math.floor(bad.length / 2);
    bad[i] = bad[i]! ^ 0xff;
    await expect((await openBundle(bad)).stream('backing', '01A.mp3', async () => {})).rejects.toThrow();
  });
});
