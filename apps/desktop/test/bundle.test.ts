import { describe, expect, test } from 'bun:test';
import { deflateRawSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import {
  openBundle,
  buildBundle,
  bundleFileName,
  importName,
  LIMITS,
  readBundle,
  songFileName,
  type BundleContent,
} from '../src/library/bundle.ts';
import { crc32, readZip, writeZip } from '../src/library/zip.ts';
import { addTake, emptyTakes, keepTakes, setOffset, takeBytes, type Take } from '../src/recording/takes.ts';
import { encodeWav } from '../src/recording/wav.ts';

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
    await expect(readBundle(zip({ 'bundle.json': '{"format":"other"}', 'song.json': SONG }))).rejects.toThrow('not a Fretline');
    await expect(readBundle(zip({ 'bundle.json': manifest({ version: 2 }), 'song.json': SONG }))).rejects.toThrow('newer Fretline');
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
