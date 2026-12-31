// When the audio input fails (docs/16#when-the-input-fails): fault messages, finding a renamed
// device, dropouts filled with silence, and takes recovered from their spool after a crash.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { plugin } from 'bun';
import { compileModule } from 'svelte/compiler';
import type { InputDevice, InputFault, OpenedInput, SpoolEntry } from '../src/recording/backend.ts';
import { describeFault, inputWarnings, normalizeDeviceName, parseRecorderError, resolveDevice, toFault } from '../src/recording/faults.ts';
import { fillGaps, findGaps } from '../src/recording/gaps.ts';
import { parseSpoolMeta, unpackSpool, type SpoolMeta } from '../src/recording/spool.ts';
import { addTake, emptyTakes, parseTakes, serializeTakes } from '../src/recording/takes.ts';
import { AnchorEstimator } from '../src/recording/timing.ts';
import { decodeWav } from '../src/recording/wav.ts';

plugin({
  name: 'svelte-rune-modules',
  setup(build) {
    build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
      const js = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
      return { contents: compileModule(js, { filename: path, generate: 'client' }).js.code, loader: 'js' };
    });
  },
});

let RecordSession: typeof import('../src/recording/session.svelte.ts').RecordSession;
const g = globalThis as { window?: unknown; Element?: unknown };
const hadWindow = 'window' in g;
const hadElement = 'Element' in g;
beforeAll(async () => {
  g.window ??= globalThis;
  g.Element ??= class Element {};
  ({ RecordSession } = await import('../src/recording/session.svelte.ts'));
});
afterAll(() => {
  if (!hadWindow) delete g.window;
  if (!hadElement) delete g.Element;
});

const dev = (id: string, name: string, isDefault = false): InputDevice => ({ id, name, isDefault, channels: 2, sampleRate: 48_000 });

describe('fault messages', () => {
  test('open errors carry their kind', () => {
    expect(parseRecorderError('busy: device in use')).toEqual({ kind: 'busy', message: 'device in use' });
    expect(parseRecorderError(new Error('deviceLost: that input device is not connected')).kind).toBe('deviceLost');
    expect(parseRecorderError('Error: something')).toEqual({ kind: 'other', message: 'Error: something' });
    expect(parseRecorderError('nonsense: x').kind).toBe('other');
  });

  test('events from either backend become faults', () => {
    expect(toFault({ kind: 'stalled', message: 'no audio', atMs: 5 })).toEqual({ kind: 'stalled', message: 'no audio', atMs: 5 });
    expect(toFault({ kind: 'weird', message: 'x' }).kind).toBe('other');
    expect(toFault('plain text')).toEqual({ kind: 'other', message: 'plain text', atMs: 0 });
  });

  test('every kind says what to do', () => {
    expect(describeFault('deviceLost', '', 'Zoom G2X Four')).toContain('“Zoom G2X Four” was disconnected');
    expect(describeFault('busy', '', null)).toContain('exclusive control');
    expect(describeFault('permission', '', null)).toContain('Let desktop apps access your microphone');
    expect(describeFault('stalled', '', null)).toContain('Bluetooth');
    expect(describeFault('other', 'raw text', null)).toBe('raw text');
  });

  test('a Bluetooth call-mode mic and a missing channel are flagged', () => {
    const bt: OpenedInput = { id: 'x', name: 'Headset (WH-1000XM4 Hands-Free AG Audio)', sampleRate: 16_000, channels: 1, channel: 0 };
    expect(inputWarnings(bt, 'mix')[0]).toContain('Bluetooth headset');
    const mono: OpenedInput = { id: 'y', name: 'Zoom G2X Four', sampleRate: 48_000, channels: 1, channel: 0 };
    expect(inputWarnings(mono, 2)).toEqual(['This input has one channel, so that one is recorded.']);
    expect(inputWarnings(mono, 1)).toEqual([]);
    expect(inputWarnings({ ...mono, channels: 2, channel: 1 }, 2)).toEqual([]);
    expect(inputWarnings(null, 'mix')).toEqual([]);
  });
});

describe('finding the saved input again', () => {
  test('Windows numbering is ignored', () => {
    expect(normalizeDeviceName('Microphone (2- Zoom G2X Four)')).toBe(normalizeDeviceName('Microphone (Zoom G2X Four)'));
    expect(normalizeDeviceName('Zoom G2X Four (2)')).toBe('zoom g2x four');
    expect(normalizeDeviceName('3- Focusrite USB')).toBe('focusrite usb');
  });

  test('by id, then by name, never by an ambiguous name', () => {
    const list = [dev('a', 'Microphone (Realtek Audio)', true), dev('b', 'Microphone (3- Zoom G2X Four)')];
    expect(resolveDevice({ id: null, name: null }, list)).toEqual({ id: null, how: 'default' });
    expect(resolveDevice({ id: 'b', name: 'whatever' }, list)).toEqual({ id: 'b', how: 'id' });
    expect(resolveDevice({ id: 'old', name: 'Microphone (2- Zoom G2X Four)' }, list)).toEqual({ id: 'b', how: 'name' });
    expect(resolveDevice({ id: 'old', name: 'Zoom' }, list)).toEqual({ id: null, how: 'missing' });
    const twins = [dev('a', 'USB Audio'), dev('b', 'USB Audio (2)')];
    expect(resolveDevice({ id: 'old', name: 'USB Audio' }, twins).how).toBe('missing');
  });
});

describe('dropouts', () => {
  const RATE = 48_000;
  /** Stamps every 480 frames (10 ms) with up to ±0.3 ms of jitter, and `lostMs` missing after buffer `at`. */
  function stamps(n: number, at = -1, lostMs = 0): [number, number][] {
    const out: [number, number][] = [];
    for (let i = 0; i < n; i++) out.push([i * 480, 1000 + i * 10 + (i > at && at >= 0 ? lostMs : 0) + Math.sin(i * 7) * 0.3]);
    return out;
  }

  test('a clean recording has none', () => {
    expect(findGaps(stamps(200), RATE)).toEqual([]);
  });

  test('a late callback is not a dropout', () => {
    const s = stamps(200);
    s[100]![1] += 8; // one buffer delivered late, the next ones on time
    expect(findGaps(s, RATE)).toEqual([]);
  });

  test('lost audio is found and put back as silence', () => {
    const s = stamps(200, 99, 40);
    const gaps = findGaps(s, RATE);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]!.at).toBe(100 * 480);
    expect(Math.abs(gaps[0]!.frames - 40 * 48)).toBeLessThan(30);
    const samples = new Float32Array(200 * 480).fill(0.5);
    const filled = fillGaps(samples, s, gaps);
    expect(filled.samples.length).toBe(samples.length + gaps[0]!.frames);
    expect(filled.samples[100 * 480 - 1]).toBe(0.5);
    expect(filled.samples[100 * 480]).toBe(0);
    expect(filled.samples[100 * 480 + gaps[0]!.frames]).toBe(0.5);
    // After filling, the stamps line up again: no gap left.
    expect(findGaps(filled.stamps, RATE)).toEqual([]);
  });

  test('two dropouts', () => {
    const s = stamps(300);
    for (let i = 100; i < 300; i++) s[i]![1] += 20;
    for (let i = 200; i < 300; i++) s[i]![1] += 15;
    const gaps = findGaps(s, RATE);
    expect(gaps.map((x) => x.at)).toEqual([100 * 480, 200 * 480]);
    expect(Math.round(gaps[0]!.frames / 48)).toBe(20);
    expect(Math.round(gaps[1]!.frames / 48)).toBe(15);
  });
});

describe('spool files', () => {
  test('meta is validated', () => {
    const ok: SpoolMeta = {
      v: 1,
      songId: 's',
      key: '#0',
      takeId: 'T',
      createdAt: 'x',
      offsetMs: -12,
      keepFromMs: 0,
      mapping: { clockOffset: 1, ctxAnchor: 2, outputMap: 3 },
    };
    expect(parseSpoolMeta(JSON.stringify(ok))).toEqual(ok);
    expect(parseSpoolMeta(JSON.stringify({ ...ok, mapping: { clockOffset: 1 } }))?.mapping).toBeUndefined();
    expect(parseSpoolMeta(JSON.stringify({ ...ok, v: 2 }))).toBeNull();
    expect(parseSpoolMeta('{')).toBeNull();
    expect(parseSpoolMeta(null)).toBeNull();
  });

  test('unpacks what spool.rs packs', () => {
    expect(
      unpackSpool(
        pack(
          44_100,
          [
            [0, 10],
            [480, 20],
          ],
          [0.5, -0.25],
        ),
      ).stamps,
    ).toEqual([
      [0, 10],
      [480, 20],
    ]);
    const u = unpackSpool(pack(44_100, [], [1]));
    expect(u.sampleRate).toBe(44_100);
    expect(Array.from(u.samples)).toEqual([1]);
    expect(unpackSpool(new ArrayBuffer(3)).samples.length).toBe(0);
  });
});

function pack(rate: number, stamps: [number, number][], samples: number[]): ArrayBuffer {
  const buf = new ArrayBuffer(12 + stamps.length * 16 + samples.length * 4);
  const v = new DataView(buf);
  v.setUint32(0, stamps.length, true);
  v.setFloat64(4, rate, true);
  stamps.forEach(([a, b], i) => {
    v.setFloat64(12 + i * 16, a, true);
    v.setFloat64(20 + i * 16, b, true);
  });
  samples.forEach((x, i) => v.setFloat32(12 + stamps.length * 16 + i * 4, x, true));
  return buf;
}

/** A fake desktop backend: files in a map, spools in a map, one open input. */
function setup(opts: { devices?: InputDevice[]; failOpen?: string } = {}) {
  const files = new Map<string, Uint8Array>();
  const spools = new Map<string, { meta: string | null; buf: ArrayBuffer }>();
  const opened: (string | null)[] = [];
  let faultFn: ((f: InputFault) => void) | null = null;
  let devices = opts.devices ?? [dev('in:1', 'Zoom G2X Four', true)];
  let failOpen = opts.failOpen;
  const backend = {
    inputs: async () => devices,
    open: async (device: string | null) => {
      opened.push(device);
      if (failOpen) throw new Error(failOpen);
      const d = devices.find((x) => x.id === device) ?? devices.find((x) => x.isDefault)!;
      return { id: d.id, name: d.name, sampleRate: 48_000, channels: 2 };
    },
    close: async () => {},
    clockNow: async () => 0,
    begin: async () => 0,
    end: async () => {
      const frames = 48_000 * 2;
      const stamps: [number, number][] = [];
      for (let f = 0; f < frames; f += 480) stamps.push([f, f / 48]);
      return {
        info: { frames, sampleRate: 48_000, overruns: 0, stamps, beganAtMs: 0 },
        samples: new Float32Array(frames).fill(0.2).buffer,
      };
    },
    onLevel: async () => () => {},
    onError: async (fn: (f: InputFault) => void) => {
      faultFn = fn;
      return () => (faultFn = null);
    },
    read: async (song: string, file: string) => files.get(`${song}/${file}`) ?? null,
    write: async (song: string, file: string, bytes: Uint8Array) => void files.set(`${song}/${file}`, bytes),
    delete: async (song: string, file: string) => void files.delete(`${song}/${file}`),
    spoolMeta: async (id: string, meta: string) => {
      const s = spools.get(id);
      spools.set(id, { meta, buf: s?.buf ?? new ArrayBuffer(0) });
    },
    spools: async (): Promise<SpoolEntry[]> => [...spools].map(([id, s]) => ({ id, meta: s.meta, bytes: s.buf.byteLength, ageSecs: 5 })),
    spoolRead: async (id: string) => spools.get(id)!.buf,
    spoolDiscard: async (id: string) => void spools.delete(id),
  };
  const settings = {
    recording: {
      device: null as string | null,
      deviceName: null as string | null,
      channel: 'mix',
      offsets: {} as Record<string, number>,
      calibrations: {} as Record<string, unknown>,
    },
  };
  const app = {
    current: { id: 'song', source: 'imported' },
    mixer: [{ index: 0, isPercussion: false, mine: true }],
    speed: 1,
    playing: false,
    editing: false,
    settings,
    entries: [
      { id: 'song', title: 'Song' },
      { id: 'other', title: 'Other song' },
    ],
    songData: null,
    refreshMixer() {},
    updateSettings(fn: (s: typeof settings) => void) {
      fn(settings);
    },
    stop() {},
    suspendLoop() {},
    setSpeed() {},
    notify() {},
  };
  const rec = new RecordSession(app as never, backend as never);
  return {
    rec,
    app,
    backend,
    files,
    spools,
    opened,
    settings,
    fault: (f: InputFault) => faultFn?.(f),
    setDevices: (d: InputDevice[]) => (devices = d),
    setFailOpen: (m: string | undefined) => (failOpen = m),
  };
}

/** 2 s of spooled audio at 48 kHz, recorded on `songId` from song time 0. */
function spool(songId: string, takeId: string, mapping = true): { meta: string; buf: ArrayBuffer } {
  const stamps: [number, number][] = [];
  for (let f = 0; f < 96_000; f += 480) stamps.push([f, 500 + f / 48]);
  const meta: SpoolMeta = {
    v: 1,
    songId,
    key: '#0',
    takeId,
    createdAt: '2026-12-22T10:00:00.000Z',
    offsetMs: -10,
    keepFromMs: 0,
    device: 'Zoom G2X Four',
    // Recorder ms 500 is song ms 0.
    ...(mapping ? { mapping: { clockOffset: 0, ctxAnchor: 0, outputMap: 500 } } : {}),
  };
  return {
    meta: JSON.stringify(meta),
    buf: pack(
      48_000,
      stamps,
      Array.from({ length: 96_000 }, () => 0.25),
    ),
  };
}

describe('recovering takes', () => {
  test('a spool from a crash becomes a take of its song, not made active', async () => {
    const t = setup();
    const before = addTake(emptyTakes(), '#0', {
      id: 'A',
      name: 'Take 1',
      file: 'A.wav',
      createdAt: 'x',
      startMs: 0,
      offsetMs: 0,
      durationMs: 10,
    });
    t.files.set('other/takes.json', new TextEncoder().encode(serializeTakes(before)));
    t.spools.set('T2', spool('other', 'T2'));
    const msg = await t.rec.recoverSpools();
    expect(msg).toContain('Take 2 (recovered) in “Other song”');
    const saved = parseTakes(new TextDecoder().decode(t.files.get('other/takes.json'))).tracks['#0']!;
    expect(saved.active).toBe('A');
    expect(saved.takes.map((x) => x.id)).toEqual(['A', 'T2']);
    const take = saved.takes[1]!;
    expect(take.offsetMs).toBe(-10);
    expect(Math.abs(take.startMs)).toBeLessThan(1);
    expect(Math.abs(take.durationMs - 2000)).toBeLessThan(2);
    expect(decodeWav(t.files.get('other/T2.wav')!).channels[0]![100]).toBeCloseTo(0.25, 3);
    expect(t.spools.size).toBe(0);
  });

  test('a take that was saved after all is not added twice', async () => {
    const t = setup();
    const saved = addTake(emptyTakes(), '#0', {
      id: 'T3',
      name: 'Take 1',
      file: 'T3.wav',
      createdAt: 'x',
      startMs: 0,
      offsetMs: 0,
      durationMs: 10,
    });
    t.files.set('song/takes.json', new TextEncoder().encode(serializeTakes(saved)));
    t.spools.set('T3', spool('song', 'T3'));
    expect(await t.rec.recoverSpools()).toBeNull();
    expect(t.spools.size).toBe(0);
    expect(parseTakes(new TextDecoder().decode(t.files.get('song/takes.json'))).tracks['#0']!.takes).toHaveLength(1);
  });

  test('nor when the song is loaded again while its takes are read', async () => {
    const t = setup();
    const saved = { id: 'T1', name: 'Take 1', file: 'T1.wav', createdAt: '', startMs: 0, offsetMs: 0, durationMs: 2000 };
    t.files.set('song/takes.json', new TextEncoder().encode(serializeTakes(addTake(emptyTakes(), '#0', saved))));
    t.spools.set('T1', spool('song', 'T1'));
    const { read } = t.backend;
    t.backend.read = async (song, file) => {
      const was = await read(song, file);
      if (file === 'takes.json') await Bun.sleep(20);
      return was;
    };
    const reads = [t.rec.songLoaded()];
    const recovering = t.rec.recoverSpools();
    await Bun.sleep(5);
    reads.push(t.rec.songLoaded());
    expect(await recovering).toBeNull();
    await Promise.all(reads);
    const list = parseTakes(new TextDecoder().decode(t.files.get('song/takes.json'))).tracks['#0']!.takes;
    expect(list.map((x) => x.name)).toEqual(['Take 1']);
    expect(t.files.has('song/T1.wav')).toBe(false);
    expect(t.spools.size).toBe(0);
  });

  test('a spool without placement waits a minute, then goes', async () => {
    const t = setup();
    t.spools.set('T4', spool('song', 'T4', false));
    expect(await t.rec.recoverSpools()).toBeNull();
    expect(t.spools.size).toBe(1);
  });

  test('a song that cannot be read keeps its spool for later', async () => {
    const t = setup();
    t.spools.set('T5', spool('gone', 'T5'));
    const read = t.rec['backend'].read;
    t.rec['backend'].read = async (song: string, file: string) => {
      if (song === 'gone') throw new Error('the song is not in the library');
      return read(song, file);
    };
    expect(await t.rec.recoverSpools()).toBeNull();
    expect(t.spools.size).toBe(1);
  });

  test('takes that could not be read are not replaced by an empty list', async () => {
    const t = setup();
    const old = { id: 'A', name: 'Take 1', file: 'A.wav', createdAt: '2026-01-01T00:00:00Z', startMs: 0, offsetMs: 0, durationMs: 1000 };
    t.files.set('song/takes.json', new TextEncoder().encode(serializeTakes(addTake(emptyTakes(), 'track-0', old))));
    const read = t.rec['backend'].read;
    let broken = true;
    t.rec['backend'].read = async (song: string, file: string) => {
      if (broken && file === 'takes.json') throw new Error('the file is in use');
      return read(song, file);
    };
    await t.rec.songLoaded();
    const names = () =>
      Object.values(parseTakes(new TextDecoder().decode(t.files.get('song/takes.json')!)).tracks).flatMap((x) =>
        x.takes.map((y) => y.name),
      );
    expect(await t.rec.addTakeFrom(0, new Float32Array(480).fill(0.1), 0, 'New')).toBeNull();
    expect(names()).toEqual(['Take 1']);
    expect(t.rec.message).toContain('not saved');
    // Readable again: the new take joins the old one.
    broken = false;
    expect(await t.rec.addTakeFrom(0, new Float32Array(480).fill(0.1), 0, 'New')).not.toBeNull();
    expect(names().sort()).toEqual(['New', 'Take 1']);
  });
});

describe('the input fails', () => {
  test('the saved device is found by name after its id changed, and keeps its offset', async () => {
    const t = setup({ devices: [dev('in:new', 'Microphone (3- Zoom G2X Four)'), dev('in:rt', 'Realtek', true)] });
    t.settings.recording.device = 'in:old';
    t.settings.recording.deviceName = 'Microphone (2- Zoom G2X Four)';
    t.settings.recording.offsets = { 'in:old': -14 };
    const cal = { offsetMs: -14, spreadMs: 0.2, used: 10, total: 10, at: '2026-12-20T10:00:00.000Z' };
    t.settings.recording.calibrations = { 'in:old': cal };
    await t.rec.setOpen(true);
    expect(t.opened).toEqual(['in:new']);
    expect(t.settings.recording.device).toBe('in:new');
    expect(t.settings.recording.offsets['in:new']).toBe(-14);
    expect(t.settings.recording.calibrations['in:new']).toEqual(cal);
    expect(t.rec.input?.name).toBe('Microphone (3- Zoom G2X Four)');
    await t.rec.setOpen(false);
  });

  test('a missing saved device opens the default and says so', async () => {
    const t = setup({ devices: [dev('in:rt', 'Realtek', true)] });
    t.settings.recording.device = 'in:g2x';
    t.settings.recording.deviceName = 'Zoom G2X Four';
    await t.rec.setOpen(true);
    expect(t.opened).toEqual([null]);
    expect(t.rec.message).toContain('“Zoom G2X Four” isn’t connected');
    expect(t.rec.reconnecting).toBe(true);
    await t.rec.setOpen(false);
    expect(t.rec.reconnecting).toBe(false);
  });

  test('unplugged while idle: explains, then reconnects when it is back', async () => {
    const t = setup();
    await t.rec.setOpen(true);
    t.setFailOpen('deviceLost: that input device is not connected');
    t.fault({ kind: 'deviceLost', message: 'gone', atMs: 0 });
    expect(t.rec.inputError).toContain('was disconnected');
    expect(t.rec.reconnecting).toBe(true);
    await Bun.sleep(1700);
    expect(t.rec.input).toBeNull();
    t.setFailOpen(undefined);
    await Bun.sleep(2400);
    expect(t.rec.input?.name).toBe('Zoom G2X Four');
    expect(t.rec.reconnecting).toBe(false);
    expect(t.rec.message).toBe('Reconnected to Zoom G2X Four.');
    await t.rec.setOpen(false);
  }, 10_000);

  test('another app taking the device: the open error says so', async () => {
    const t = setup({ failOpen: 'busy: AUDCLNT_E_DEVICE_IN_USE' });
    await t.rec.setOpen(true);
    expect(t.rec.input).toBeNull();
    expect(t.rec.inputError).toContain('exclusive');
    await t.rec.setOpen(false);
  });

  test('unplugged while recording: the take up to there is saved and the spool dropped', async () => {
    const t = setup();
    await t.rec.setOpen(true);
    const anchor = new AnchorEstimator(1);
    for (let i = 0; i < 30; i++) anchor.add(i * 50, 500 + i * 50);
    const run = {
      songId: 'song',
      track: 0,
      key: '#0',
      clock: { offset: 0, rttMs: 0 },
      anchor,
      outputSamples: [],
      hostMinusCtx: [0],
      playFromMs: 0,
      stopAtMs: Infinity,
      keepToMs: Infinity,
      restore: { speed: 1 },
      punch: null,
      unsub: [],
      device: 'Zoom G2X Four',
      takeId: 'TR',
      metaAt: 0,
      lost: null,
    };
    t.spools.set('TR', spool('song', 'TR'));
    (t.rec as unknown as { run: unknown }).run = run;
    t.rec.status = 'recording';
    let ended = 0;
    t.rec.onEnded = () => ended++;
    t.fault({ kind: 'deviceLost', message: 'gone', atMs: 0 });
    await Bun.sleep(50);
    expect(t.rec.status as string).toBe('idle');
    expect(ended).toBe(1);
    expect(t.rec.message).toContain('“Zoom G2X Four” was disconnected, so the recording stopped there.');
    expect(t.rec.message).toContain('Take 1 saved');
    const saved = parseTakes(new TextDecoder().decode(t.files.get('song/takes.json'))).tracks['#0']!;
    expect(saved.takes[0]!.id).toBe('TR');
    expect(t.spools.size).toBe(0);
    await t.rec.setOpen(false);
  });
});
