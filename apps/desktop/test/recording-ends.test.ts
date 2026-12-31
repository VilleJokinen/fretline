// The ways a take can end (docs/16#ending-a-take): what was played is kept, and where nothing was, the message says so.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { plugin } from 'bun';
import { compileModule } from 'svelte/compiler';
import { buildTimeline } from '../src/player/timeline.ts';
import type { InputFault } from '../src/recording/backend.ts';
import { unpackSpool } from '../src/recording/spool.ts';
import { isProblem } from '../src/recording/messages.ts';
import { parseSpoolMeta } from '../src/recording/spool.ts';
import { addTake, emptyTakes, parseTakes, serializeTakes } from '../src/recording/takes.ts';
import { decodeWav, encodeWav } from '../src/recording/wav.ts';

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

const RATE = 48_000;
/** Eight bars of 2 s at 120 BPM: a tick is 25/48 ms. */
const BAR_MS = 2000;
const BAR_TICKS = 3840;
const timeline = buildTimeline(
  Array.from({ length: 8 }, (_, i) => ({
    masterBarIndex: i,
    startTick: i * BAR_TICKS,
    endTick: (i + 1) * BAR_TICKS,
    tempo: 120,
    tempoChanges: [],
    section: null,
    timeSignature: [4, 4] as [number, number],
  })),
);

function pack(stamps: [number, number][], samples: Float32Array): ArrayBuffer {
  const buf = new ArrayBuffer(12 + stamps.length * 16 + samples.byteLength);
  const v = new DataView(buf);
  v.setUint32(0, stamps.length, true);
  v.setFloat64(4, RATE, true);
  stamps.forEach(([a, b], i) => (v.setFloat64(12 + i * 16, a, true), v.setFloat64(20 + i * 16, b, true)));
  new Uint8Array(buf).set(new Uint8Array(samples.buffer), 12 + stamps.length * 16);
  return buf;
}

const FULL = 'No space left on device (os error 28)';

/** A player, a recorder and an app that only do what a take needs. The song's time is the tests' to move. */
function setup(o: { spools?: boolean; countIn?: boolean } = {}) {
  const files = new Map<string, Uint8Array>();
  const metas = new Map<string, string>();
  /** What the desktop app has on disk of a take that isn't saved: like spool.rs `pack`. */
  const spooled = new Map<string, ArrayBuffer>();
  let spooling: string | undefined;
  const said: string[] = [];
  const ended: boolean[] = [];
  let faultFn: ((f: InputFault) => void) | null = null;
  let levelFn: ((l: { peak: number; rms: number }) => void) | null = null;
  let capturing = false;
  /** How long the recorder has been capturing: all of it is handed over at the end. */
  let capturedMs = 0;
  let failWrite: Error | null = null;
  /** How much of the take the recovery copy got (ms), before the disk was full. */
  let copyMs = Infinity;
  let onWrite = async (_file: string) => {};
  let onRead = async (_file: string) => {};
  let end = (got: { info: { stamps: unknown }; samples: ArrayBuffer }) => got;
  const opened: number[] = [];
  let onBegin = async () => {};

  const positions = new Set<(e: { tick: number; isSeek: boolean }) => void>();
  const states = new Set<(e: { playing: boolean }) => void>();
  const ctx = {
    currentTime: 0,
    outputLatency: 0,
    baseLatency: 0,
    state: 'running',
    resumed: 0,
    async resume() {
      ctx.resumed++;
    },
  };
  const player = {
    countingIn: false,
    tickPosition: 0,
    audioContext: ctx,
    outputLatencyMs: 0,
    pauses: 0,
    countInMs: o.countIn === false ? 0 : 60,
    onPosition: { on: (fn: never) => (positions.add(fn), () => positions.delete(fn)) },
    onState: { on: (fn: never) => (states.add(fn), () => states.delete(fn)) },
    pause() {
      player.pauses++;
      if (!app.dead) state(false);
    },
  };
  function state(playing: boolean) {
    if (app.playing === playing) return;
    app.playing = playing;
    for (const f of [...states]) f({ playing });
  }
  const app = {
    current: { id: 'song', source: 'imported' } as { id: string; source: string },
    score: {},
    timeline,
    player,
    mixer: [{ index: 0, name: 'Guitar', isPercussion: false, mine: true }],
    clock: { now: () => (player.tickPosition / BAR_TICKS) * BAR_MS },
    speed: 0.5,
    playing: false,
    editing: false,
    loop: null as { enabled: boolean; firstBar: number; lastBar: number } | null,
    settings: {
      practice: { countIn: o.countIn ?? true },
      recording: { device: null, deviceName: null, channel: 'mix', offsets: {}, calibrations: {} },
    },
    entries: [{ id: 'song', title: 'Song' }],
    songData: null,
    seeks: [] as number[],
    requirePro: () => true,
    refreshMixer() {},
    suspendLoop() {},
    setSpeed: (v: number) => (app.speed = v),
    notify: (m: string) => said.push(m),
    plays: 0,
    /** The player never answers: it doesn't play, or doesn't say that it stopped. */
    dead: false,
    playTake() {
      app.plays++;
      if (app.dead) return;
      player.countingIn = app.settings.practice.countIn;
      state(true);
    },
    stop() {
      state(false);
      player.tickPosition = 0;
    },
    seekTick(tick: number) {
      app.seeks.push(tick);
      player.tickPosition = tick;
    },
    seekBar: (i: number) => app.seekTick(i * BAR_TICKS),
    updateSettings: (fn: (s: never) => void) => fn(app.settings as never),
  };
  const backend = {
    inputs: async () => [{ id: 'in', name: 'Zoom', isDefault: true, channels: 2, sampleRate: RATE }],
    open: async () => {
      opened.push(performance.now());
      return { id: 'in', name: 'Zoom', sampleRate: RATE, channels: 2 };
    },
    close: async () => void (capturing = false),
    clockNow: async () => performance.now(),
    begin: async (id?: string) => {
      capturing = true;
      spooling = id;
      capturedMs = 0;
      await onBegin();
      return performance.now();
    },
    end: async () => {
      if (!capturing) throw new Error('not recording');
      capturing = false;
      const frames = Math.round((capturedMs / 1000) * RATE);
      const now = performance.now();
      const stamps: [number, number][] = [];
      for (let f = 0; f < frames; f += 480) stamps.push([f, now - capturedMs + f / 48]);
      const copied = Math.min(frames, copyMs * 48);
      if (o.spools && spooling) {
        const theirs = stamps.filter(([f]) => f < copied);
        spooled.set(spooling, pack(theirs, new Float32Array(copied).fill(0.2)));
      }
      return end({
        info: {
          frames,
          sampleRate: RATE,
          overruns: 0,
          stamps,
          beganAtMs: now - capturedMs,
          ...(o.spools && { spooled: copied === frames }),
        },
        samples: new Float32Array(frames).fill(0.2).buffer,
      } as never);
    },
    onLevel: async (fn: (l: { peak: number; rms: number }) => void) => ((levelFn = fn), () => (levelFn = null)),
    onError: async (fn: (f: InputFault) => void) => ((faultFn = fn), () => (faultFn = null)),
    read: async (song: string, file: string) => {
      const was = files.get(`${song}/${file}`) ?? null;
      await onRead(file);
      return was;
    },
    write: async (song: string, file: string, bytes: Uint8Array) => {
      if (failWrite) throw failWrite;
      await onWrite(file);
      files.set(`${song}/${file}`, bytes);
    },
    delete: async (song: string, file: string) => void files.delete(`${song}/${file}`),
    ...(o.spools && {
      spoolMeta: async (id: string, meta: string) => {
        if (copyMs !== Infinity) throw new Error(FULL);
        metas.set(id, meta);
      },
      spools: async () =>
        [...spooled].map(([id, b]) => ({ id, meta: metas.get(id) ?? null, bytes: unpackSpool(b).samples.byteLength, ageSecs: 5 })),
      spoolRead: async (id: string) => spooled.get(id)!,
      spoolDiscard: async (id: string) => void (metas.delete(id), spooled.delete(id)),
    }),
  };
  const rec = new RecordSession(app as never, backend as never);
  rec.songId = 'song';
  rec.onEnded = (kept) => ended.push(kept);
  /** The song plays on for `ms`, with a position every 50 ms; the audio clock and the recorder go with it. */
  function play(ms: number, every = 50) {
    player.countingIn = false;
    // Seen from now, the take began this much earlier.
    for (let t = every; t <= ms; t += every) {
      player.tickPosition += (every / BAR_MS) * BAR_TICKS;
      ctx.currentTime = performance.now() / 1000 - (ms - t) / 1000;
      const real = performance.now;
      const at = real.call(performance) - (ms - t);
      performance.now = () => at;
      for (const f of [...positions]) f({ tick: player.tickPosition, isSeek: false });
      performance.now = real;
    }
    capturedMs += ms;
  }
  const takes = (song = 'song') => {
    const f = files.get(`${song}/takes.json`);
    return f ? (parseTakes(new TextDecoder().decode(f)).tracks['#0']?.takes ?? []) : [];
  };
  return {
    rec,
    backend,
    app,
    player,
    files,
    metas,
    spooled,
    said,
    ended,
    play,
    takes,
    /** The bar before the song: recorded, but the song stands still. */
    countIn: (ms = BAR_MS) => (capturedMs += ms),
    /** The user went elsewhere. */
    seek(tick: number) {
      player.tickPosition = tick;
      for (const f of [...positions]) f({ tick, isSeek: true });
    },
    audio: (file: string, song = 'song') => decodeWav(files.get(`${song}/${file}`)!).channels[0]!,
    fault: (f: InputFault) => faultFn?.(f),
    level: (peak: number) => levelFn?.({ peak, rms: peak / 3 }),
    fail: (e: Error | null) => (failWrite = e),
    /** The desktop's disk is full from here on: the recovery copy has only `ms` of the take. Null: there is room again. */
    diskFull(ms: number | null) {
      copyMs = ms ?? Infinity;
      failWrite = ms === null ? null : new Error(FULL);
    },
    whileBeginning: (fn: () => Promise<void>) => (onBegin = fn),
    capturing: () => capturing,
    ctx,
    opened,
    whileWriting: (fn: (file: string) => Promise<void>) => (onWrite = fn),
    whileReading: (fn: (file: string) => Promise<void>) => (onRead = fn),
    atEnd: (fn: typeof end) => (end = fn),
    /** Recorded, whether the song moves or not. */
    hear: (ms: number) => (capturedMs += ms),
    async start() {
      await rec.setOpen(true);
      await rec.start();
      expect([rec.status as string, rec.message]).toEqual(['recording', null]);
    },
  };
}
type Setup = ReturnType<typeof setup>;

const NOTHING = 'Stopped before the first bar, so there is no take.';
const idle = async (t: Setup) => {
  for (let i = 0; i < 100 && t.rec.status !== 'idle'; i++) await Bun.sleep(5);
  expect(t.rec.status as string).toBe('idle');
};
/** One take, about this long, with the sound in it. */
function oneTake(t: Setup, ms: number, song = 'song') {
  const all = t.takes(song);
  expect(all).toHaveLength(1);
  expect(Math.abs(all[0]!.durationMs - ms)).toBeLessThan(80);
  const samples = t.audio(all[0]!.file, song);
  expect(Math.abs(samples.length / 48 - all[0]!.durationMs)).toBeLessThan(2);
  expect(samples[samples.length >> 1]).toBeCloseTo(0.2, 3);
  return all[0]!;
}

describe('ending a take', () => {
  test('Stop in the count-in: nothing was played, and that is no failure', async () => {
    for (const spools of [true, false]) {
      const t = setup({ spools });
      await t.start();
      t.countIn(1200);
      await t.rec.finish();
      expect(t.rec.message).toBe(NOTHING);
      expect(isProblem(t.rec.message!)).toBe(false);
      expect(t.ended).toEqual([false]);
      expect(t.app.playing).toBe(false);
      expect([t.takes().length, t.rec.unsaved, t.metas.size, t.capturing()]).toEqual([0, null, 0, false]);
      expect(t.app.speed).toBe(0.5);
      // And again right after it.
      await t.start();
      t.countIn();
      t.play(3000);
      await t.rec.finish();
      oneTake(t, 3000);
      expect(t.ended).toEqual([false, true]);
    }
  });

  test('without a count-in, before the song moved', async () => {
    const t = setup({ countIn: false });
    await t.start();
    await t.rec.finish();
    expect(t.rec.message).toBe('Stopped before the song began, so there is no take.');
    expect(t.app.playing).toBe(false);
  });

  test('just after the count-in: a few notes are a take too', async () => {
    for (const [ms, every] of [
      [50, 50],
      [120, 40],
      [400, 50],
    ] as const) {
      const t = setup();
      await t.start();
      t.countIn();
      t.play(ms, every);
      await t.rec.finish();
      expect(t.rec.message).toStartWith('Take 1 saved');
      oneTake(t, ms);
    }
  });

  test('Back to the start keeps the take and goes to where it began', async () => {
    const t = setup();
    t.app.seekBar(3);
    await t.start();
    t.countIn();
    t.play(2500);
    await t.rec.finish(true);
    // A second of the count-in is kept before it, for moving the take.
    const take = oneTake(t, 3500);
    expect(Math.abs(take.startMs - (3 * BAR_MS - 1000))).toBeLessThan(40);
    expect(t.player.tickPosition).toBe(3 * BAR_TICKS);
    // In the count-in too, with nothing to keep.
    await t.start();
    t.countIn(500);
    await t.rec.finish(true);
    expect(t.rec.message).toBe(NOTHING);
    expect(t.player.tickPosition).toBe(3 * BAR_TICKS);
  });

  test('while it starts or is saved, neither Stop nor Back to the start does anything', async () => {
    const t = setup();
    await t.rec.setOpen(true);
    const starting = t.rec.start();
    expect(t.rec.status as string).toBe('starting');
    await t.rec.finish(true);
    await t.rec.finish();
    await starting;
    expect(t.rec.status as string).toBe('recording');
    t.countIn();
    t.play(1000);
    const saving = t.rec.finish();
    expect(t.rec.status as string).toBe('saving');
    await t.rec.finish(true);
    await saving;
    oneTake(t, 1000);
    expect(t.ended).toEqual([true]);
  });

  test('a jump ends it with what was played before the jump', async () => {
    const t = setup();
    await t.start();
    t.countIn();
    t.play(3000);
    t.seek(6 * BAR_TICKS);
    await idle(t);
    oneTake(t, 3000);
  });

  test('another place picked during the count-in: the take is what is played from there', async () => {
    for (const bar of [1, 6]) {
      const t = setup();
      t.app.seekBar(4);
      await t.start();
      t.countIn();
      t.player.tickPosition = bar * BAR_TICKS;
      // Its length counts from there too.
      expect(t.rec.takeMs).toBe(0);
      t.play(2000);
      expect(Math.abs(t.rec.takeMs - 2000)).toBeLessThan(80);
      await t.rec.finish(true);
      const take = oneTake(t, 3000);
      expect(Math.abs(take.startMs - (bar * BAR_MS - 1000))).toBeLessThan(80);
      expect(Math.abs(t.player.tickPosition - bar * BAR_TICKS)).toBeLessThan(120);
    }
  });

  test('another song: the take is stored in the one it was recorded on', async () => {
    const t = setup();
    await t.start();
    t.countIn();
    t.play(3000);
    // What App.open does before it opens another one.
    await t.rec.endTake();
    oneTake(t, 3000);
    // And if a song ever comes without that, nothing is lost either.
    const u = setup();
    await u.start();
    u.countIn();
    u.play(3000);
    u.app.current = { id: 'other', source: 'imported' };
    u.app.speed = 0.8;
    await u.rec.songLoaded();
    oneTake(u, 3000);
    expect(u.takes('other')).toHaveLength(0);
    expect(u.rec.songId).toBe('other');
    // The other song's speed is its own.
    expect(u.app.speed).toBe(0.8);
  });

  test('endTake waits for a take that is starting or being saved', async () => {
    const t = setup();
    await t.rec.setOpen(true);
    void t.rec.start();
    await t.rec.endTake();
    expect(t.rec.status as string).toBe('idle');
    expect(t.rec.message).toBe(NOTHING);
    await t.start();
    t.countIn();
    t.play(1000);
    void t.rec.finish();
    await t.rec.endTake();
    oneTake(t, 1000);
  });

  test('the input lost: in the take, in the count-in, and while it starts', async () => {
    const gone: InputFault = { kind: 'deviceLost', message: '', atMs: 0 };
    const t = setup();
    await t.start();
    t.countIn();
    t.play(3000);
    t.fault(gone);
    await idle(t);
    expect(t.rec.message).toStartWith('“Zoom” was disconnected, so the recording stopped there. Take 1 saved');
    oneTake(t, 3000);
    await t.rec.setOpen(false);

    const u = setup();
    await u.start();
    u.countIn(800);
    u.fault(gone);
    await idle(u);
    expect(u.rec.message).toBe(
      '“Zoom” was disconnected, so the recording stopped there. That was before the first bar, so there is no take.',
    );
    expect(isProblem(u.rec.message!)).toBe(true);
    await u.rec.setOpen(false);

    const v = setup();
    await v.rec.setOpen(true);
    v.whileBeginning(async () => v.fault(gone));
    await v.rec.start();
    expect([v.rec.status as string, v.capturing(), v.app.playing]).toEqual(['idle', false, false]);
    expect(v.rec.message).toContain("Couldn't start recording: “Zoom” was disconnected");
    // It is looked for again.
    expect(v.rec.reconnecting).toBe(true);
    await v.rec.setOpen(false);
  });

  test('Edit or another song while it starts: it does not begin there', async () => {
    const t = setup();
    await t.rec.setOpen(true);
    t.whileBeginning(async () => void (t.app.editing = true));
    await t.rec.start();
    expect([t.rec.status as string, t.capturing(), t.app.playing]).toEqual(['idle', false, false]);
    expect(t.rec.message).toContain('Leave Edit mode to record.');
  });

  test('saving fails: a browser keeps it in memory, the desktop app what it is recovered with', async () => {
    const full = Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    const t = setup();
    await t.start();
    t.countIn();
    t.play(3000);
    t.fail(full);
    await t.rec.finish();
    expect(t.rec.message).toBe('The take was not saved: the browser’s storage is full.');
    expect(Math.abs(t.rec.unsaved!.samples.length / 48 - 3000)).toBeLessThan(80);
    expect(t.ended).toEqual([false]);
    // No other take can take its place.
    await t.rec.start();
    expect(t.rec.status as string).toBe('idle');
    t.fail(null);
    await t.rec.saveUnsaved();
    oneTake(t, 3000);
    expect(t.rec.unsaved).toBeNull();

    // A short one as well: its placement is written although there were few positions.
    const u = setup({ spools: true });
    await u.start();
    u.countIn();
    u.play(150);
    u.fail(new Error('disk full'));
    await u.rec.finish();
    expect(u.rec.message).toContain('adds it back as a recovered take');
    expect([...u.metas.values()].map((m) => !!parseSpoolMeta(m)?.mapping)).toEqual([true]);
  });

  test('sounds that are not in yet: recording would never begin', async () => {
    const t = setup();
    Object.assign(t.app, { soundFontReady: false });
    await t.rec.setOpen(true);
    await t.rec.start();
    expect([t.rec.status as string, t.capturing()]).toEqual(['idle', false]);
    expect(t.rec.message).toBe('The sounds are still loading. Record again in a moment.');
  });
});

/** Bars 4 and 5 of the take that plays are being recorded again, from bar 3 on. */
async function punched(o: { spools?: boolean } = {}) {
  const t = setup(o);
  const base = { id: 'B', name: 'Take 1', file: 'B.wav', createdAt: '', startMs: 0, offsetMs: 0, durationMs: 8 * BAR_MS };
  t.files.set('song/takes.json', new TextEncoder().encode(serializeTakes(addTake(emptyTakes(), '#0', base))));
  t.files.set('song/B.wav', encodeWav({ sampleRate: RATE, channels: [new Float32Array(8 * BAR_MS * 48).fill(0.5)] }));
  await t.rec.songLoaded();
  t.app.loop = { enabled: false, firstBar: 3, lastBar: 4 };
  t.app.seekBar(6);
  t.rec.punch = true;
  await t.start();
  t.countIn();
  return t;
}

describe('punch-in', () => {
  test('in the bar before it, nothing of the punch was played', async () => {
    const t = await punched();
    t.play(1500);
    await t.rec.finish();
    expect(t.rec.message).toBe('Nothing was played in bars 4–5, so there is no take.');
    expect(t.takes()).toHaveLength(1);
    expect(t.ended).toEqual([false]);
  });

  test('Back to the start in the middle: the take is there, and playback began one bar before the range', async () => {
    const t = await punched();
    t.play(BAR_MS + 3000);
    await t.rec.finish(true);
    expect(t.rec.message).toBe('Take 2 saved: Take 1 with bars 4–5 replaced.');
    expect(t.player.tickPosition).toBe(2 * BAR_TICKS);
    const take = t.takes()[1]!;
    expect(take.durationMs).toBe(8 * BAR_MS);
    const audio = t.audio(take.file);
    const at = (ms: number) => audio[Math.round(ms * 48)];
    expect(at(5000)).toBeCloseTo(0.5, 3);
    expect(at(7000)).toBeCloseTo(0.2, 3);
    expect(at(12_000)).toBeCloseTo(0.5, 3);
  });
});

describe('the song stands still while a take is recorded', () => {
  const quick = (t: Setup) => (t.rec.watchMs = 5);

  test('a player that never begins is asked once more, then the take ends and says so: what was heard is kept', async () => {
    for (const spools of [true, false]) {
      const t = setup({ spools });
      quick(t);
      t.app.seekBar(2);
      t.app.dead = true;
      await t.start();
      t.hear(6000);
      await Bun.sleep(700);
      await idle(t);
      expect(t.app.plays).toBe(2);
      expect(t.rec.message).toMatch(
        /^The song didn’t start, so the recording was stopped\. Take 1 saved .* check where the take begins\.$/,
      );
      expect(isProblem(t.rec.message!)).toBe(true);
      expect(t.ended).toEqual([true]);
      const [take] = t.takes();
      // Placed from where playback was to begin: it was asked for just now, so most of the 6 s lies before that and is the wait.
      expect(take!.startMs).toBeGreaterThanOrEqual(2999);
      expect(take!.durationMs).toBeGreaterThan(400);
    }
  });

  test('stopped by hand after a long wait: it is a take too, and not "no take"', async () => {
    const t = setup();
    t.app.seekBar(2);
    t.app.dead = true;
    await t.start();
    await Bun.sleep(900);
    t.hear(900);
    await t.rec.finish();
    expect(t.rec.message).toMatch(/^Take 1 saved .* check where the take begins\.$/);
    // From where the song was to begin, with what was heard just before.
    const take = t.takes()[0]!;
    expect(take.startMs + take.durationMs).toBeGreaterThan(4000 + 700);
    expect(take.durationMs).toBeGreaterThan(800);
  });

  test('the sound is asleep in the count-in: it is woken, and the take goes on', async () => {
    const t = setup();
    quick(t);
    await t.start();
    t.ctx.state = 'suspended';
    await Bun.sleep(30);
    expect(t.ctx.resumed).toBeGreaterThan(0);
    t.ctx.state = 'running';
    t.countIn();
    t.play(2000);
    await t.rec.finish();
    expect(t.app.plays).toBe(1);
    expect(t.rec.message).toStartWith('Take 1 saved (2.0 s)');
  });

  test('it stops moving in the middle: the take ends there and is kept', async () => {
    const t = setup();
    quick(t);
    await t.start();
    t.countIn();
    t.play(2000);
    await Bun.sleep(150);
    await idle(t);
    expect(t.app.plays).toBe(1);
    expect(t.rec.message).toStartWith('The song stood still, so the recording stopped there. Take 1 saved');
  });

  test('stopped in the second count-in: what was heard since the song should have begun is a take', async () => {
    for (const spools of [true, false]) {
      const t = setup({ spools });
      t.rec.watchMs = 60;
      t.app.dead = true;
      const { playTake } = t.app;
      // Asked once more, the player does play.
      t.app.playTake = () => {
        if (t.app.plays) t.app.dead = false;
        playTake();
      };
      await t.start();
      const began = performance.now();
      while (t.app.plays < 2) await Bun.sleep(5);
      expect([t.app.playing, t.player.countingIn]).toEqual([true, true]);
      t.hear(performance.now() - began);
      await t.rec.finish();
      expect(t.rec.message).toMatch(/^Take 1 saved .* check where the take begins\.$/);
      expect([t.rec.unsaved, t.ended]).toEqual([null, [true]]);
      // From the end of the first count-in, 60 ms.
      const take = oneTake(t, performance.now() - began - 60);
      expect(take.startMs).toBeLessThan(20);
    }
  });

  test('a punch-in that never began keeps all of it, beside the take that plays', async () => {
    const t = setup();
    await t.start();
    t.countIn();
    t.play(12_000);
    await t.rec.finish();
    const before = t.takes()[0]!;
    t.app.loop = { enabled: true, firstBar: 3, lastBar: 3 };
    t.rec.punch = true;
    t.app.dead = true;
    await t.rec.start();
    await Bun.sleep(700);
    t.hear(700);
    await t.rec.finish();
    expect(t.takes()).toHaveLength(2);
    expect(t.takes()[1]!.punch).toBeUndefined();
    expect(t.rec.activeOf(0)?.id).toBe(before.id);
  });

  test('a player that doesn’t stop playing: the take isn’t started, and it says so', async () => {
    const t = setup();
    await t.rec.setOpen(true);
    t.app.playTake();
    t.app.dead = true;
    await t.rec.start();
    expect([t.rec.status as string, t.rec.message]).toEqual([
      'idle',
      'The song didn’t stop in time, so the take wasn’t started. Press Record again.',
    ]);
    expect(isProblem(t.rec.message!)).toBe(true);
    expect(t.capturing()).toBe(false);
  });
});

describe('two things at once', () => {
  test('the sound stops at once, also when the recorder is slow to hand over the take', async () => {
    const t = setup();
    await t.start();
    t.countIn();
    t.play(1500);
    const done = t.rec.finish();
    await Promise.resolve();
    expect(t.app.playing).toBe(false);
    expect(t.rec.status as string).toBe('saving');
    await done;
  });

  test('a rename while the next take is stored stays', async () => {
    const t = setup();
    await t.start();
    t.countIn();
    t.play(1500);
    await t.rec.finish();
    const first = t.takes()[0]!;
    await t.rec.start();
    t.countIn();
    t.play(1500);
    t.whileWriting(async (file) => {
      if (!file.endsWith('.wav')) return;
      t.whileWriting(async () => {});
      await t.rec.rename(0, first.id, 'Solo');
    });
    await t.rec.finish();
    // The new one is numbered by what there is then.
    expect(t.takes().map((x) => x.name)).toEqual(['Solo', 'Take 1']);
    expect(t.rec.takesOf(0).map((x) => x.name)).toEqual(['Solo', 'Take 1']);
  });

  describe('the list can’t be stored, and another change to it waits behind the new take', () => {
    /** Take 1 is there; the second one's list fails, while `behind` is done. `fails`: which writes of the list fail. */
    async function twoTakes(behind: (t: Setup, first: string) => Promise<void>, fails = [1]) {
      const t = setup();
      await t.start();
      t.countIn();
      t.play(1500);
      await t.rec.finish();
      const first = t.takes()[0]!.id;
      await t.rec.start();
      t.countIn();
      t.play(1500);
      let lists = 0;
      let other: Promise<void> | null = null;
      t.whileWriting(async (file) => {
        if (file !== 'takes.json') return;
        const n = ++lists;
        other ??= behind(t, first);
        await Bun.sleep(5);
        if (fails.includes(n)) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
      });
      await t.rec.finish();
      await other;
      t.whileWriting(async () => {});
      expect(t.rec.message).toBe('The take was not saved: the browser’s storage is full.');
      expect(t.rec.unsaved).not.toBeNull();
      // Whatever happened: no list names audio that isn't there.
      expect(t.takes().filter((x) => !t.files.has(`song/${x.file}`))).toEqual([]);
      return { t, first };
    }

    test('a rename: it stays, the new take is in no list, and Save again stores it', async () => {
      const { t, first } = await twoTakes((x, id) => x.rec.rename(0, id, 'Solo'));
      expect(t.takes().map((x) => x.name)).toEqual(['Solo']);
      expect(t.rec.takesOf(0).map((x) => x.name)).toEqual(['Solo']);
      expect(t.rec.activeOf(0)?.id).toBe(first);
      expect([...t.files.keys()].sort()).toEqual([`song/${first}.wav`, 'song/takes.json']);
      await t.rec.saveUnsaved();
      expect(t.takes().map((x) => x.name)).toEqual(['Solo', 'Take 1']);
      expect(t.takes().every((x) => t.files.has(`song/${x.file}`))).toBe(true);
    });

    test('the song is loaded again too: the new take doesn’t come back into the list', async () => {
      const { t, first } = await twoTakes(async (x, id) => {
        await Promise.all([x.rec.rename(0, id, 'Solo'), x.rec.songLoaded()]);
      });
      expect(t.rec.takesOf(0).map((x) => x.id)).toEqual([first]);
      expect(t.takes().map((x) => x.id)).toEqual([first]);
    });

    test('the list can’t be put right either: the audio it names stays', async () => {
      const { t } = await twoTakes((x, id) => x.rec.rename(0, id, 'Solo'), [1, 3]);
      expect(t.takes()).toHaveLength(2);
    });

    test('that list is loaded again, and then Save again: the take is in it once, with the name it was given', async () => {
      for (const rename of [false, true]) {
        const { t, first } = await twoTakes((x, id) => x.rec.rename(0, id, 'Solo'), [1, 3]);
        await t.rec.songLoaded();
        const id = t.rec.unsaved!.take.id;
        expect(t.rec.takesOf(0).map((x) => x.id)).toEqual([first, id]);
        if (rename) await t.rec.rename(0, id, 'Verse');
        await t.rec.choose(0, first);
        // Not even a try that fails takes away what is stored.
        t.whileWriting(async (file) => {
          if (file === 'takes.json') throw new Error('full');
        });
        await t.rec.saveUnsaved();
        expect([t.takes().length, t.files.has(`song/${id}.wav`), !!t.rec.unsaved]).toEqual([2, true, true]);
        t.whileWriting(async () => {});
        await t.rec.saveUnsaved();
        const name = rename ? 'Verse' : 'Take 2';
        for (const list of [t.takes(), t.rec.takesOf(0)])
          expect(list.map((x) => [x.id, x.name])).toEqual([
            [first, 'Solo'],
            [id, name],
          ]);
        expect(t.rec.message).toBe(`${name} saved.`);
        expect([t.rec.unsaved, t.rec.activeOf(0)?.id]).toEqual([null, id]);
        // Deleting it leaves the other one.
        await t.rec.remove(0, id);
        expect(t.takes().map((x) => x.id)).toEqual([first]);
      }
    });

    test('nothing waits behind it: neither half is left', async () => {
      const { t, first } = await twoTakes(async () => {});
      expect(t.takes().map((x) => x.id)).toEqual([first]);
      expect([...t.files.keys()].sort()).toEqual([`song/${first}.wav`, 'song/takes.json']);
    });
  });

  test('changes are written in the order they were made, also when the first one is slow', async () => {
    const t = setup();
    await t.start();
    t.countIn();
    t.play(1500);
    await t.rec.finish();
    const { id } = t.takes()[0]!;
    t.whileWriting(async () => {
      t.whileWriting(async () => {});
      await Bun.sleep(30);
    });
    await Promise.all([t.rec.rename(0, id, 'A'), t.rec.rename(0, id, 'B')]);
    expect(t.takes()[0]!.name).toBe('B');
  });

  test('the takes are read again while one is renamed: the new name stays', async () => {
    const t = setup();
    await t.start();
    t.countIn();
    t.play(1500);
    await t.rec.finish();
    const { id } = t.takes()[0]!;
    t.whileReading(() => Bun.sleep(20));
    const read = t.rec.songLoaded();
    await t.rec.rename(0, id, 'A');
    await read;
    expect(t.takes()[0]!.name).toBe('A');
    expect(t.rec.takesOf(0)[0]!.name).toBe('A');
  });

  test('the song is loaded again twice while a take is renamed: the new name stays, and so do the others', async () => {
    const t = setup();
    const take = (id: string) => ({ id, name: id, file: `${id}.wav`, createdAt: '', startMs: 0, offsetMs: 0, durationMs: 1000 });
    const list = ['A', 'B'].reduce((f, id) => addTake(f, '#0', take(id)), emptyTakes());
    t.files.set('song/takes.json', new TextEncoder().encode(serializeTakes(list)));
    await t.rec.songLoaded();
    t.whileReading((file) => Bun.sleep(file === 'takes.json' ? 20 : 0));
    // The song was changed outside the app, and again.
    const reads = [t.rec.songLoaded()];
    const renamed = t.rec.rename(0, 'A', 'Solo');
    await Bun.sleep(5);
    reads.push(t.rec.songLoaded());
    await Promise.all([...reads, renamed]);
    expect(t.takes().map((x) => x.name)).toEqual(['Solo', 'B']);
    expect(t.rec.takesOf(0).map((x) => x.name)).toEqual(['Solo', 'B']);
    // What is stored next still has it.
    await t.rec.rename(0, 'B', 'Verse');
    expect(t.takes().map((x) => x.name)).toEqual(['Solo', 'Verse']);
  });

  test('the first reading of the takes is overtaken by a second one: a new take doesn’t take the place of the list', async () => {
    const t = setup();
    const old = { id: 'A', name: 'Take 1', file: 'A.wav', createdAt: '', startMs: 0, offsetMs: 0, durationMs: 1000 };
    t.files.set('song/takes.json', new TextEncoder().encode(serializeTakes(addTake(emptyTakes(), '#0', old))));
    t.whileReading((file) => Bun.sleep(file === 'takes.json' ? 20 : 0));
    const reads = [t.rec.songLoaded()];
    const added = t.rec.addTakeFrom(0, new Float32Array(480), 0, 'Clip');
    await Bun.sleep(5);
    reads.push(t.rec.songLoaded());
    await Promise.all([...reads, added]);
    expect(t.takes().map((x) => x.name)).toEqual(['Take 1', 'Clip']);
    expect(t.rec.takesOf(0).map((x) => x.name)).toEqual(['Take 1', 'Clip']);
  });

  test('speed is back before the next take can begin, also while the input closes', async () => {
    const t = setup();
    await t.start();
    expect(t.app.speed).toBe(1);
    void t.rec.setOpen(false);
    t.countIn();
    t.play(1500);
    let at: number | null = null;
    t.rec.onEnded = () => (at = t.app.speed);
    await t.rec.finish();
    expect(at as number | null).toBe(0.5);
  });

  test('making a take of the sound fails: a browser keeps what was heard', async () => {
    const t = setup();
    await t.start();
    t.countIn(500);
    t.play(1500);
    t.atEnd((got) => ({ ...got, info: { ...got.info, stamps: null } }));
    await t.rec.finish();
    expect(t.rec.message).toStartWith('The take was not saved');
    expect(t.rec.unsaved!.samples.length / 48).toBeCloseTo(2000, 0);
    expect(t.rec.unsaved!.full).toBe(false);
    t.atEnd((got) => got);
    await t.rec.saveUnsaved();
    expect(t.takes()).toHaveLength(1);
  });

  test('a take kept as it was heard is placed with the count-in before the bar it began at', async () => {
    // Where the song begins, bar 1 or bar 4, and how much the input gave: all of it, or it fell silent in the count-in.
    const kept = async (bar: number, heard: 'all' | number) => {
      const t = setup();
      t.app.seekBar(bar);
      await t.start();
      t.countIn();
      t.play(1500);
      t.atEnd((got) => {
        if (heard === 'all') return { ...got, info: { ...got.info, stamps: null } };
        const frames = heard * 48;
        const stamps = (got.info.stamps as [number, number][]).filter(([f]) => f < frames);
        return { info: { ...got.info, frames, stamps } as never, samples: got.samples.slice(0, frames * 4) };
      });
      await t.rec.finish();
      expect(t.rec.message).toStartWith('The take was not saved');
      return t.rec.unsaved!.take;
    };
    const near = (take: { startMs: number }, ms: number) => expect(Math.abs(take.startMs - ms)).toBeLessThan(80);
    near(await kept(3, 'all'), 3 * BAR_MS - BAR_MS);
    near(await kept(0, 'all'), -BAR_MS);
    const short = await kept(3, 500);
    near(short, 3 * BAR_MS - BAR_MS);
    expect(short.durationMs).toBe(500);
    // All of it was before the song: there it could not be seen in Tracks.
    near(await kept(0, 500), 0);
  });

  test('the input comes back: what became of the take can still be read, and a take that began meanwhile isn’t cut', async () => {
    const t = setup();
    await t.start();
    t.countIn();
    t.play(1500);
    t.fault({ kind: 'deviceLost', message: '', atMs: 0 });
    await idle(t);
    const said = t.rec.message!;
    expect(said).toContain('Take 1 saved');
    await Bun.sleep(1100);
    expect(t.rec.message).toBe(`${said} Reconnected to Zoom.`);

    t.fault({ kind: 'invalidated', message: '', atMs: 0 });
    const { inputs } = t.backend;
    // The list of inputs takes a moment, and Record is pressed in it.
    let start: Promise<void> | null = null;
    t.backend.inputs = async () => {
      start ??= t.rec.start();
      await Bun.sleep(40);
      return inputs();
    };
    const before = t.opened.length;
    await Bun.sleep(450);
    await start;
    expect(t.rec.status as string).toBe('recording');
    expect(t.opened).toHaveLength(before);
    t.countIn();
    t.play(1500);
    await t.rec.finish();
    expect(t.takes()).toHaveLength(2);
  });

  test('the browser asks for the microphone again as the input comes back: without an answer, Record gives up and says why', async () => {
    const t = setup();
    Object.assign(t.app, { inBrowser: true });
    await t.rec.setOpen(true);
    const { open } = t.backend;
    let answer = () => {};
    t.backend.open = async () => {
      await new Promise<void>((done) => (answer = done));
      return open();
    };
    t.fault({ kind: 'invalidated', message: '', atMs: 0 });
    await Bun.sleep(350);
    void t.rec.start();
    expect(t.rec.status as string).toBe('starting');
    await Bun.sleep(3200);
    expect([t.rec.status as string, t.rec.message]).toEqual(['idle', t.rec.waitsFor]);
    expect([t.capturing(), t.app.plays]).toEqual([false, 0]);
    // Answered while Record waits: the take begins then.
    const again = t.rec.start();
    await Bun.sleep(50);
    expect(t.rec.status as string).toBe('starting');
    answer();
    await again;
    expect(t.rec.status as string).toBe('recording');
    t.countIn();
    t.play(1500);
    await t.rec.finish();
    oneTake(t, 1500);
    await t.rec.setOpen(false);
  }, 8000);
});

describe('the desktop app: the disk is full when the list of takes is written', () => {
  /** A take whose audio is written, and whose list isn't. */
  async function unlisted() {
    const t = setup({ spools: true });
    await t.start();
    t.countIn();
    t.play(3000);
    t.whileWriting(async (file) => {
      if (file === 'takes.json') throw new Error('no space left on the device');
    });
    await t.rec.finish();
    expect(t.rec.message).toContain('The take was not saved: no space left on the device Its audio is kept on disk');
    expect([t.takes().length, t.rec.takesOf(0).length, t.spooled.size]).toEqual([0, 1, 1]);
    return t;
  }
  /** The app is started again: only what is on disk is left. */
  async function restarted(t: Setup) {
    const u = setup({ spools: true });
    for (const [k, v] of t.files) u.files.set(k, v);
    for (const [k, v] of t.metas) u.metas.set(k, v);
    for (const [k, v] of t.spooled) u.spooled.set(k, v);
    await u.rec.songLoaded();
    await u.rec.recoverSpools();
    return u;
  }

  test('Tracks is opened while it is still full: the recovery copy stays, and the take is there after a restart', async () => {
    const t = await unlisted();
    expect(await t.rec.recoverSpools()).toBeNull();
    expect(t.spooled.size).toBe(1);
    const u = await restarted(t);
    expect(u.rec.takesOf(0).map((x) => x.name)).toEqual(['Take 1 (recovered)']);
    expect(u.spooled.size).toBe(0);
    // The second before the first bar is kept too, as with every take.
    expect(Math.abs(oneTake(u, 3000).startMs)).toBeLessThan(40);
  });

  /** The disk was full for the copy as well: it ends after `ms`. */
  function cut(t: Setup, ms: number) {
    const [id, buf] = [...t.spooled][0]!;
    const { stamps, samples } = unpackSpool(buf);
    t.spooled.set(
      id,
      pack(
        stamps.filter(([f]) => f < ms * 48),
        samples.slice(0, ms * 48),
      ),
    );
    return `song/${id}.wav`;
  }
  /** What stays of a punch-in whose list couldn't be written: its audio is the whole take. */
  async function unlistedPunch() {
    const t = await punched({ spools: true });
    t.play(BAR_MS + 3000);
    t.whileWriting(async (file) => {
      if (file === 'takes.json') throw new Error('no space left on the device');
    });
    await t.rec.finish();
    return t;
  }

  test('the copy is shorter than the audio that was saved, or empty: the audio stays, and is listed', async () => {
    // The first two seconds are the count-in.
    for (const ms of [2500, 1500, 0]) {
      const t = await unlisted();
      const file = cut(t, ms);
      const was = t.files.get(file)!;
      const { startMs } = t.rec.takesOf(0)[0]!;
      await t.rec.recoverSpools();
      const u = await restarted(t);
      expect(u.files.get(file) === was).toBe(true);
      expect(Math.abs(oneTake(u, 3000).startMs - startMs)).toBeLessThan(2);
      expect(u.spooled.size).toBe(0);
    }
  });

  test('the audio was cut in the middle of being written: the copy takes its place', async () => {
    for (const keep of [0, 30, 44, 100_000]) {
      const t = await unlisted();
      const file = cut(t, 5000);
      t.files.set(file, t.files.get(file)!.slice(0, keep));
      oneTake(await restarted(t), 3000);
    }
  });

  test('a punch-in: the whole take is listed, where it begins', async () => {
    for (const ms of [2000 + 2500, 60_000]) {
      const t = await unlistedPunch();
      const file = cut(t, ms);
      const was = t.files.get(file)!;
      const u = await restarted(t);
      expect(u.files.get(file) === was).toBe(true);
      const take = u.takes()[1]!;
      expect([u.takes().length, take.startMs, take.durationMs]).toEqual([2, 0, 8 * BAR_MS]);
      expect(u.audio(take.file)[7000 * 48]).toBeCloseTo(0.2, 3);
    }
  });

  test('a punch-in whose copy doesn’t say where the whole take begins, or whose audio was cut: both are kept', async () => {
    for (const old of [true, false]) {
      const t = await unlistedPunch();
      const file = cut(t, 60_000);
      const [id, text] = [...t.metas][0]!;
      if (old) t.metas.set(id, JSON.stringify({ ...JSON.parse(text), whole: undefined }));
      else t.files.set(file, t.files.get(file)!.slice(0, 1_000_000));
      const was = t.files.get(file)!;
      // Once more without room for the list: the second try must find it as the first did.
      t.whileWriting(async (f) => {
        if (f === 'takes.json') throw new Error('no space left on the device');
      });
      await t.rec.songLoaded();
      await t.rec.recoverSpools();
      const u = await restarted(t);
      expect(u.files.get(file) === was).toBe(true);
      const take = u.takes()[1]!;
      expect([u.takes().length, take.id, `song/${take.file}` === file]).toEqual([2, id, false]);
      expect(Math.abs(take.startMs - 3 * BAR_MS)).toBeLessThan(40);
      expect(Math.abs(take.durationMs - 3000)).toBeLessThan(80);
      expect(Math.abs(u.audio(take.file).length / 48 - take.durationMs)).toBeLessThan(2);
    }
  });

  test('a punch-in whose audio was never written: a second try after a full disk places the part where it was played', async () => {
    const t = await unlistedPunch();
    t.files.delete(cut(t, 60_000));
    await t.rec.songLoaded();
    await t.rec.recoverSpools();
    const u = await restarted(t);
    const take = u.takes()[1]!;
    expect(Math.abs(take.startMs - 3 * BAR_MS)).toBeLessThan(40);
    expect(Math.abs(take.durationMs - 3000)).toBeLessThan(80);
  });

  test('there is room again: the list is stored with the take, once, and only then the copy goes', async () => {
    const t = await unlisted();
    let discarded: number | null = null;
    const { spoolDiscard } = t.backend;
    t.backend.spoolDiscard = async (id) => {
      discarded = t.takes().length;
      return spoolDiscard!(id);
    };
    t.whileWriting(async () => {});
    expect(await t.rec.recoverSpools()).toContain('Take 1.');
    expect([discarded as number | null, t.spooled.size]).toEqual([1, 0]);
    oneTake(t, 3000);
    // It plays, as a new take does.
    expect([...t.rec.replaced]).toEqual([]);
    t.app.speed = 1;
    expect([...t.rec.replaced]).toEqual([0]);
    expect((await restarted(t)).rec.takesOf(0).map((x) => x.name)).toEqual(['Take 1']);
  });

  test('another change stores the list: the take is in it, and not twice', async () => {
    const t = await unlisted();
    t.whileWriting(async () => {});
    await t.rec.rename(0, t.rec.takesOf(0)[0]!.id, 'Solo');
    expect(await t.rec.recoverSpools()).toBeNull();
    expect([t.takes().map((x) => x.name), t.spooled.size]).toEqual([['Solo'], 0]);
  });

  test('the song is loaded again meanwhile: the take comes back from its copy', async () => {
    const t = await unlisted();
    await t.rec.songLoaded();
    expect(t.rec.takesOf(0)).toHaveLength(0);
    await t.rec.recoverSpools();
    expect(t.spooled.size).toBe(1);
    t.whileWriting(async () => {});
    await t.rec.recoverSpools();
    oneTake(t, 3000);
    expect([t.rec.takesOf(0).length, t.spooled.size]).toEqual([1, 0]);
  });

  test('the list can’t be read: nothing is thrown away', async () => {
    const t = await unlisted();
    t.whileReading(async () => {
      throw new Error('the file is in use');
    });
    await t.rec.recoverSpools();
    expect(t.spooled.size).toBe(1);
  });

  test('full for weeks: the copy is kept for as long as its song is there', async () => {
    const t = await unlisted();
    const { spools } = t.backend;
    t.backend.spools = async () => (await spools!()).map((s) => ({ ...s, ageSecs: 30 * 24 * 3600 }));
    await t.rec.recoverSpools();
    expect(t.spooled.size).toBe(1);
    t.app.entries = [];
    await t.rec.recoverSpools();
    expect(t.spooled.size).toBe(0);
  });

  test('the take is deleted before it was stored: it waits for Undo, and doesn’t come back after it', async () => {
    const t = await unlisted();
    t.whileWriting(async () => {});
    const toasts: { run: () => void; dismiss: () => void }[] = [];
    t.app.notify = ((_: string, a: never) => toasts.push(a)) as never;
    const { id } = t.rec.takesOf(0)[0]!;
    await t.rec.remove(0, id);
    await t.rec.recoverSpools();
    expect([t.takes().length, t.spooled.size]).toEqual([0, 1]);
    toasts[0]!.run();
    await Bun.sleep(5);
    oneTake(t, 3000);
    await t.rec.remove(0, id);
    toasts[1]!.dismiss();
    await Bun.sleep(5);
    await t.rec.recoverSpools();
    expect([t.takes().length, t.spooled.size, t.files.has(`song/${id}.wav`)]).toEqual([0, 0, false]);
  });

  test('the take is deleted while its copy is being read: it doesn’t come back, and Undo still brings it back', async () => {
    // At each of the places where the recovery waits: for the list, for the copy, for the list to be written.
    for (const wait of [0, 1, 3, 5, 8, 12]) {
      for (const undo of [false, true]) {
        const t = await unlisted();
        t.whileWriting(() => Bun.sleep(3));
        t.whileReading(() => Bun.sleep(3));
        const { spoolRead } = t.backend;
        t.backend.spoolRead = async (x) => (await Bun.sleep(3), spoolRead!(x));
        const toasts: { run: () => void; dismiss: () => void }[] = [];
        t.app.notify = ((_: string, x: never) => toasts.push(x)) as never;
        const { id } = t.rec.takesOf(0)[0]!;
        const recovered = t.rec.recoverSpools();
        await Bun.sleep(wait);
        await Promise.all([t.rec.remove(0, id), recovered]);
        expect([wait, t.takes().length, t.rec.takesOf(0).length, t.files.has(`song/${id}.wav`)]).toEqual([wait, 0, 0, true]);
        if (undo) toasts[0]!.run();
        else toasts[0]!.dismiss();
        await Bun.sleep(20);
        if (undo) oneTake(t, 3000);
        else expect([t.takes().length, t.rec.takesOf(0).length, t.files.has(`song/${id}.wav`), t.spooled.size]).toEqual([0, 0, false, 0]);
      }
    }
  });

  test('the take is deleted, and that can’t be stored: it comes back from its copy', async () => {
    const t = await unlisted();
    const { id } = t.rec.takesOf(0)[0]!;
    await t.rec.remove(0, id).catch(() => {});
    t.whileWriting(async () => {});
    await t.rec.recoverSpools();
    expect(oneTake(t, 3000).id).toBe(id);
  });
});

describe('the browser asks for the microphone, and is answered late', () => {
  /** An input like the browser's: a question for each opening, and one that was closed or opened again since leaves nothing on. */
  function asking() {
    const t = setup();
    Object.assign(t.app, { inBrowser: true });
    const { open, close } = t.backend;
    const x = {
      ...t,
      on: false,
      asks: true,
      /** The questions that wait, oldest first. */
      questions: [] as (() => void)[],
      async answer(i = 0) {
        x.questions.splice(i, 1)[0]!();
        await Bun.sleep(5);
      },
    };
    let turn = 0;
    t.backend.open = async () => {
      await t.backend.close();
      const mine = turn;
      if (x.asks) await new Promise<void>((done) => x.questions.push(done));
      if (mine !== turn) throw new Error('the input was closed meanwhile');
      x.on = true;
      return open();
    };
    t.backend.close = async () => {
      turn++;
      x.on = false;
      return close();
    };
    return x;
  }

  test('in the middle of a take that is recorded behind another page: the take goes on', async () => {
    const t = asking();
    void t.rec.setOpen(true);
    await Bun.sleep(5);
    await t.rec.setOpen(false);
    t.asks = false;
    await t.start();
    await t.rec.setOpen(false);
    t.countIn();
    await t.answer();
    expect([t.rec.input?.name, t.rec.inputError, t.capturing(), t.on]).toEqual(['Zoom', null, true, true]);
    t.play(2000);
    await t.rec.finish();
    oneTake(t, 2000);
    // Left meanwhile, so it closes after the take.
    expect([t.rec.input, t.on]).toEqual([null, false]);
  });

  /** Tracks is open, and its input is lost and asked for again. */
  async function lost() {
    const t = asking();
    t.asks = false;
    await t.rec.setOpen(true);
    t.asks = true;
    t.fault({ kind: 'invalidated', message: '', atMs: 0 });
    await Bun.sleep(350);
    expect(t.questions).toHaveLength(1);
    return t;
  }
  const off = (t: { rec: Setup['rec']; on: boolean }) =>
    expect([t.on, t.rec.input, t.rec.opening, t.rec.reconnecting]).toEqual([false, null, false, false]);
  /** Tracks again: the input opens, its level shows, and it is said when it is lost. */
  async function back(t: Awaited<ReturnType<typeof lost>>) {
    t.asks = false;
    await t.rec.setOpen(true);
    expect([t.on, t.rec.input?.name, t.rec.inputError]).toEqual([true, 'Zoom', null]);
    t.level(0.4);
    expect(t.rec.level.peak).toBe(0.4);
    t.fault({ kind: 'busy', message: '', atMs: 0 });
    expect(t.rec.inputError).not.toBeNull();
    await t.rec.setOpen(false);
    off(t);
  }

  test('after Tracks was left: it stays off, and Tracks opens it again', async () => {
    const t = asking();
    const opened = t.rec.setOpen(true);
    await Bun.sleep(5);
    await t.rec.setOpen(false);
    // Whoever waits for the input doesn't wait for the answer.
    await opened;
    off(t);
    await t.answer();
    off(t);
    await back(t);
    const u = await lost();
    await u.rec.setOpen(false);
    await u.answer();
    off(u);
    await back(u);
  });

  test('after Record gave up and Tracks was left', async () => {
    const t = await lost();
    const start = t.rec.start();
    await t.rec.setOpen(false);
    await start;
    expect([t.rec.status as string, t.rec.message]).toEqual(['idle', t.rec.waitsFor]);
    off(t);
    await t.answer();
    off(t);
    await back(t);
  }, 8000);

  test('while Record waits, with Tracks left: the take is recorded, and the input closes after it', async () => {
    const t = await lost();
    const start = t.rec.start();
    await t.rec.setOpen(false);
    await t.answer();
    await start;
    expect([t.rec.status as string, t.on]).toEqual(['recording', true]);
    t.countIn();
    t.play(1500);
    await t.rec.finish();
    oneTake(t, 1500);
    off(t);
    await back(t);
  });

  test('after Tracks was left and opened again: the input that is open isn’t disturbed', async () => {
    const t = await lost();
    await t.rec.setOpen(false);
    t.asks = false;
    await t.rec.setOpen(true);
    const opened = t.opened.length;
    await t.answer();
    expect([t.on, t.rec.input?.name, t.rec.inputError, t.rec.reconnecting]).toEqual([true, 'Zoom', null, false]);
    await Bun.sleep(600);
    expect(t.opened).toHaveLength(opened);
    await t.rec.setOpen(false);
  });

  test('never, and another input is picked: Record works with that one', async () => {
    const t = asking();
    void t.rec.setOpen(true);
    await Bun.sleep(5);
    t.asks = false;
    await t.rec.setDevice('b');
    expect([t.rec.input?.name, t.rec.opening]).toEqual(['Zoom', false]);
    await t.start();
    expect(t.capturing()).toBe(true);
  });

  test('Tracks is left as the song that played doesn’t stop, or as a take is stored with Save again: the input closes', async () => {
    const t = asking();
    t.asks = false;
    await t.rec.setOpen(true);
    t.app.playTake();
    t.app.dead = true;
    const start = t.rec.start();
    await t.rec.setOpen(false);
    await start;
    expect(t.rec.message).toStartWith('The song didn’t stop in time');
    off(t);

    const u = asking();
    u.asks = false;
    await u.start();
    u.countIn();
    u.play(1500);
    u.fail(new Error('no'));
    await u.rec.finish();
    u.fail(null);
    const saving = u.rec.saveUnsaved();
    expect(u.rec.status as string).toBe('saving');
    await u.rec.setOpen(false);
    await saving;
    oneTake(u, 1500);
    off(u);
    await back(u);
  }, 8000);
});

describe('the desktop app: an input that is slow to open', () => {
  /** The recorder as recorder.rs has it: an opening closes what is open, and one that was overtaken by a later one leaves that alone. */
  function slow(ms: Record<string, number>) {
    const t = setup({ spools: true });
    const { close, begin } = t.backend;
    const x = { ...t, running: null as string | null, from: null as string | null, ms };
    t.backend.inputs = async () => Object.keys(ms).map((id) => ({ id, name: id, isDefault: id === 'Slow', channels: 2, sampleRate: RATE }));
    let turn = 0;
    t.backend.close = async () => {
      turn++;
      x.running = null;
      return close();
    };
    t.backend.open = (async (device: string | null) => {
      const id = device ?? 'Slow';
      await t.backend.close();
      const mine = turn;
      await Bun.sleep(ms[id]!);
      if (mine !== turn) throw new Error('other: the input was closed meanwhile');
      await close();
      x.running = id;
      t.opened.push(performance.now());
      return { id, name: id, sampleRate: RATE, channels: 2 };
    }) as never;
    t.backend.begin = async (id) => {
      if (!x.running) throw new Error('no input is open');
      x.from = x.running;
      return begin(id);
    };
    return x;
  }

  test('another one is picked meanwhile: that one is open, shown and recorded from, and nothing cuts the take', async () => {
    const t = slow({ Slow: 150, Quick: 5 });
    void t.rec.setOpen(true);
    await Bun.sleep(10);
    await t.rec.setDevice('Quick');
    expect([t.running, t.rec.input?.name]).toEqual(['Quick', 'Quick']);
    await t.rec.start();
    expect([t.rec.status as string, t.from]).toEqual(['recording', 'Quick']);
    t.countIn();
    await Bun.sleep(200);
    expect([t.running, t.capturing()]).toEqual(['Quick', true]);
    t.play(2000);
    await t.rec.finish();
    expect(oneTake(t, 2000).device).toBe('Quick');
    await t.rec.setOpen(false);
    expect(t.running).toBeNull();
  });

  test('Record pressed right after another one is picked waits for it', async () => {
    const t = slow({ Slow: 5, Quick: 100 });
    await t.rec.setOpen(true);
    expect(t.rec.input?.name).toBe('Slow');
    void t.rec.setDevice('Quick');
    await t.rec.start();
    expect([t.rec.status as string, t.from, t.rec.input?.name]).toEqual(['recording', 'Quick', 'Quick']);
    // Picked while a take is recorded: after it.
    await t.rec.setDevice('Slow');
    expect([t.running, t.capturing()]).toEqual(['Quick', true]);
    t.countIn();
    t.play(1000);
    await t.rec.finish();
    oneTake(t, 1000);
    await Bun.sleep(400);
    expect([t.running, t.rec.input?.name, t.rec.reconnecting]).toEqual(['Slow', 'Slow', false]);
    await t.rec.setOpen(false);
  });

  test('picked while a take is recorded, and Record right after it: the next take is from the picked one', async () => {
    const t = slow({ Slow: 5, Quick: 60 });
    await t.start();
    t.countIn();
    await t.rec.setDevice('Quick');
    t.play(1000);
    await t.rec.finish();
    await t.rec.start();
    expect([t.rec.status as string, t.from, t.rec.input?.name]).toEqual(['recording', 'Quick', 'Quick']);
    t.countIn();
    await Bun.sleep(400);
    t.play(1000);
    const opened = t.opened.length;
    await t.rec.finish();
    await Bun.sleep(400);
    expect(t.takes().map((x) => x.device)).toEqual(['Slow', 'Quick']);
    // It is open already, so nothing opens it once more.
    expect([t.running, t.rec.reconnecting, t.opened.length]).toEqual(['Quick', false, opened]);
    // One that takes too long: Record says so, and doesn't use the old one.
    t.ms.Slow = 3400;
    await t.start();
    t.countIn();
    await t.rec.setDevice('Slow');
    t.play(1000);
    await t.rec.finish();
    await t.rec.start();
    expect([t.rec.status as string, t.rec.message]).toEqual(['idle', t.rec.waitsFor]);
    await t.rec.setOpen(false);
  }, 10_000);

  test('Tracks is left, and opened again, while it opens', async () => {
    const t = slow({ Slow: 60 });
    void t.rec.setOpen(true);
    await Bun.sleep(10);
    await t.rec.setOpen(false);
    expect([t.running, t.rec.input]).toEqual([null, null]);
    await Bun.sleep(80);
    expect(t.running).toBeNull();
    void t.rec.setOpen(true);
    await Bun.sleep(10);
    void t.rec.setOpen(false);
    await t.rec.setOpen(true);
    expect([t.running, t.rec.input?.name, t.rec.opening]).toEqual(['Slow', 'Slow', false]);
    await Bun.sleep(80);
    expect(t.running).toBe('Slow');
    await t.rec.setOpen(false);
  });

  test('one that never comes back, or only after minutes: the next one opens all the same, and nothing cuts its take', async () => {
    const t = slow({ Slow: 700, Quick: 5 });
    t.rec.stuckMs = 200;
    const first = t.rec.setOpen(true);
    await Bun.sleep(10);
    await Promise.race([t.rec.setDevice('Quick'), Bun.sleep(600)]);
    expect([t.running, t.rec.input?.name, t.rec.inputError]).toEqual(['Quick', 'Quick', null]);
    await first;
    await t.rec.start();
    t.countIn();
    await Bun.sleep(700);
    expect([t.running, t.capturing(), t.rec.input?.name]).toEqual(['Quick', true, 'Quick']);
    t.play(1000);
    await t.rec.finish();
    expect(oneTake(t, 1000).device).toBe('Quick');
    // Nothing else was asked for: it is the one that is wanted, however long it takes.
    await t.rec.setDevice('Slow');
    expect([t.running, t.rec.input?.name]).toEqual(['Slow', 'Slow']);
    await t.rec.setOpen(false);
  });

  test('one that takes very long: the next one, and Record, give up after three seconds and say so, and it opens when it can', async () => {
    const t = slow({ Slow: 3900, Quick: 5, Third: 5 });
    void t.rec.setOpen(true);
    await Bun.sleep(10);
    const picked = t.rec.setDevice('Quick');
    await t.rec.start();
    expect([t.rec.status as string, t.rec.message]).toEqual(['idle', t.rec.waitsFor]);
    await picked;
    expect([t.rec.input, t.rec.inputError, t.rec.reconnecting, t.rec.opening]).toEqual([null, t.rec.waitsFor, true, false]);
    // The slow one is open for a moment, and isn't what is recorded from.
    await Bun.sleep(2500);
    expect([t.running, t.rec.input?.name, t.rec.inputError]).toEqual(['Quick', 'Quick', null]);
    await t.rec.start();
    expect(t.from).toBe('Quick');
    t.countIn();
    t.play(500);
    await t.rec.finish();
    // The open one is being replaced when Record is pressed.
    t.ms.Third = 3900;
    void t.rec.setDevice('Third');
    await Bun.sleep(5);
    await t.rec.start();
    expect([t.rec.status as string, t.rec.message]).toEqual(['idle', t.rec.waitsFor]);
    await t.rec.setOpen(false);
    expect([t.running, t.rec.input]).toEqual([null, null]);
  }, 15_000);
});

describe('a band’s song', () => {
  const real = globalThis.fetch;
  afterAll(() => void (globalThis.fetch = real));

  /** My takes A and B, on this device and on the server. `sent`: what the server is told to change. */
  function shared() {
    const t = setup();
    const sent: { id: string; name?: string; offsetMs?: number }[] = [];
    globalThis.fetch = (async (url: string, init: { body: string }) => {
      const { key: _, ...patch } = JSON.parse(init.body) as { key: string };
      sent.push({ id: String(url).split('/').at(-1)!, ...patch });
      return new Response('{}');
    }) as never;
    const server = (names: Record<string, string>) =>
      Object.entries(names).map(([id, name]) => ({
        id,
        track: '#0',
        by: 'me',
        name,
        startMs: 0,
        offsetMs: 0,
        durationMs: 1000,
        bytes: 1,
        at: 0,
      }));
    const song = { id: 'shared-r-s', server: 'https://sync.test', room: 'r', song: 's', key: 'k', me: 'me', role: 'editor' };
    const app = {
      current: { id: song.id, source: 'shared' },
      shared: {
        byId: (id: string) => (id === song.id ? song : null),
        conn: { shared: song },
        takes: server({ A: 'A', B: 'B' }),
        members: [],
      },
    };
    Object.assign(t.app, app);
    Object.assign(t.app.settings, { profile: { id: 'me' } });
    const local = (names: Record<string, string>) => {
      const list = server(names).reduce(
        (f, r) =>
          addTake(
            f,
            '#0',
            {
              id: r.id,
              name: r.name,
              file: `${r.id}.wav`,
              createdAt: '',
              startMs: 0,
              offsetMs: 0,
              durationMs: 1000,
              by: 'me',
              shared: true,
            },
            false,
          ),
        emptyTakes(),
      );
      t.files.set(`${song.id}/takes.json`, new TextEncoder().encode(serializeTakes(list)));
    };
    local({ A: 'A', B: 'B' });
    t.whileReading((file) => Bun.sleep(file === 'takes.json' ? 10 : 0));
    const names = () => [t.takes(song.id), t.rec.takesOf(0)].map((l) => l.map((x) => x.name).join());
    return { ...t, sent, server, local, shared: app.shared, names };
  }

  test('a rename while the song is loaded again: it stays, and the server isn’t sent the old name', async () => {
    const t = shared();
    await t.rec.songLoaded();
    const read = t.rec.songLoaded();
    await Bun.sleep(2);
    await t.rec.rename(0, 'A', 'Solo');
    await read;
    await Bun.sleep(20);
    expect(t.sent).toEqual([{ id: 'A', name: 'Solo' }]);
    expect(t.names()).toEqual(['Solo,B', 'Solo,B']);
  });

  test('a rename while the list from the server is being merged stays too', async () => {
    const t = shared();
    await t.rec.songLoaded();
    const merged = t.rec.remoteTakes(t.server({ A: 'A', B: 'B' }) as never);
    await Promise.all([t.rec.rename(0, 'A', 'Solo'), merged]);
    await Bun.sleep(20);
    expect(t.sent).toEqual([{ id: 'A', name: 'Solo' }]);
    expect(t.names()).toEqual(['Solo,B', 'Solo,B']);
  });

  test('a take that was renamed elsewhere doesn’t get its old name back when another one is renamed at that moment', async () => {
    for (const first of [true, false]) {
      const t = shared();
      if (!first) await t.rec.songLoaded();
      t.local({ A: 'A', B: 'B' });
      t.shared.takes = t.server({ A: 'A', B: 'Verse' });
      const read = t.rec.songLoaded();
      await Bun.sleep(2);
      await t.rec.rename(0, 'A', 'Solo');
      await read;
      await Bun.sleep(20);
      expect(t.sent).toEqual([{ id: 'A', name: 'Solo' }]);
      expect(t.names()).toEqual(['Solo,Verse', 'Solo,Verse']);
    }
  });

  test('another song is opened while the list from the server waits: its takes stay its own', async () => {
    const t = shared();
    await t.rec.songLoaded();
    const reads = [t.rec.songLoaded()];
    await Bun.sleep(2);
    const merged = t.rec.remoteTakes(t.server({ A: 'Other' }) as never);
    t.app.current = { id: 'song', source: 'imported' };
    reads.push(t.rec.songLoaded());
    await Promise.all([...reads, merged]);
    expect(t.rec.takesOf(0)).toEqual([]);
    expect(t.takes('shared-r-s').map((x) => x.id)).toEqual(['A', 'B']);
    expect(t.takes('song')).toEqual([]);
    expect(t.sent).toEqual([]);
  });
});

describe('a take is moved while the song is loaded again', () => {
  /** Take A plays quarter notes 40 ms late; its list takes 60 ms to read from now on. */
  async function late() {
    const t = setup();
    const beats = Array.from({ length: 32 }, (_, i) => i * (BAR_TICKS / 4));
    Object.assign(t.player, { noteStartTicks: () => beats });
    const audio = new Float32Array(8 * BAR_MS * 48);
    beats.forEach((_, i) => {
      for (let f = 0; f < 9600; f++) audio[(i * 500 + 40) * 48 + f] = Math.sin(f * 0.03) * Math.exp(-f / 2000) * 0.8;
    });
    const take = (id: string) => ({ id, name: id, file: `${id}.wav`, createdAt: '', startMs: 0, offsetMs: 0, durationMs: 8 * BAR_MS });
    const list = addTake(addTake(emptyTakes(), '#0', take('B')), '#0', take('A'));
    t.files.set('song/takes.json', new TextEncoder().encode(serializeTakes(list)));
    for (const id of ['A', 'B']) t.files.set(`song/${id}.wav`, encodeWav({ sampleRate: RATE, channels: [audio] }));
    await t.rec.songLoaded();
    t.whileReading((file) => Bun.sleep(file === 'takes.json' ? 60 : 0));
    const both = () => [t.takes(), t.rec.takesOf(0)].map((l) => l.map((x) => `${x.name} ${Math.round(x.offsetMs)}`).join());
    /** Where the take that plays is heard. */
    const heard = () => (t.rec.player as unknown as { voices: Map<number, { startMs: number }> }).voices.get(0)!.startMs;
    return { ...t, both, heard };
  }

  test('by hand: the last step stays, is heard and is stored', async () => {
    const t = await late();
    const read = t.rec.songLoaded();
    await Bun.sleep(5);
    for (const ms of [-1, -2, -3]) void t.rec.nudge(0, 'A', ms);
    // At once, too.
    expect([t.rec.activeOf(0)?.offsetMs, t.heard()]).toEqual([-3, -3]);
    await read;
    await Bun.sleep(20);
    expect(t.both()).toEqual(['B 0,A -3', 'B 0,A -3']);
    expect(t.heard()).toBe(-3);
  });

  test('by “Line up with the tab”, and its Undo: what was changed meanwhile stays', async () => {
    const t = await late();
    const lined = t.rec.autoAlign(0, 'A');
    const read = t.rec.songLoaded();
    await Bun.sleep(5);
    const renamed = t.rec.rename(0, 'B', 'Solo');
    await Promise.all([lined, read, renamed]);
    expect(t.rec.message).toStartWith('Lined up A with the tab: offset 0 ms → -');
    const { offsetMs } = t.rec.activeOf(0)!;
    expect(Math.abs(offsetMs + 40)).toBeLessThan(8);
    expect(t.both()).toEqual(Array(2).fill(`Solo 0,A ${Math.round(offsetMs)}`));
    expect(t.heard()).toBe(offsetMs);

    const again = t.rec.songLoaded();
    await Bun.sleep(5);
    await Promise.all([t.rec.rename(0, 'B', 'Verse'), t.rec.undoAlign(), again]);
    expect(t.both()).toEqual(['Verse 0,A 0', 'Verse 0,A 0']);
    expect(t.heard()).toBe(0);
  });

  test('by hand just as the lined up take is stored: Undo wouldn’t throw that away', async () => {
    const t = await late();
    t.whileWriting(async () => {
      t.whileWriting(async () => {});
      void t.rec.nudge(0, 'A', 7);
      await Bun.sleep(5);
    });
    await t.rec.autoAlign(0, 'A');
    expect([t.rec.activeOf(0)?.offsetMs, t.rec.alignUndo]).toEqual([7, null]);
  });
});

describe('the desktop app: the disk is full for the recovery copy too', () => {
  const LOST = `The take was not saved: ${FULL}`;
  /** A take of 3 s after a bar of count-in, of which the copy got `ms`. */
  async function record(t: Setup, ms: number | null) {
    await t.start();
    t.countIn();
    t.play(3000);
    // What the app wrote beside the copy until here stays.
    if (ms !== null) t.diskFull(ms);
    await t.rec.finish();
  }
  async function unsaved(ms: number) {
    const t = setup({ spools: true });
    if (ms === 0) t.diskFull(0);
    await record(t, ms);
    waits(t);
    return t;
  }
  /** All of it is in memory, and the message promises no more than that. */
  function waits(t: Setup) {
    expect(t.rec.message).toBe(LOST);
    expect(Math.abs((t.rec.unsaved?.samples.length ?? 0) / 48 - 3000)).toBeLessThan(80);
    expect([t.takes().length, t.rec.takesOf(0).length]).toEqual([0, 0]);
  }
  /** What the recovery copy has, and where it belongs. */
  const onDisk = (t: Setup) => [t.spooled.size, t.metas.size];

  for (const [when, ms, meta] of [
    ['from the start', 0, 0],
    ['in the middle', 3500, 1],
  ] as const) {
    test(`full ${when}: all of the take waits under Save again, and the message says so`, async () => {
      const t = await unsaved(ms);
      expect(onDisk(t)).toEqual([1, meta]);
      expect(t.ended).toEqual([false]);
    });

    test(`full ${when}, and Tracks is opened again: the shorter copy doesn’t become a take of its own`, async () => {
      const t = await unsaved(ms);
      expect(await t.rec.recoverSpools()).toBeNull();
      t.diskFull(null);
      expect(await t.rec.recoverSpools()).toBeNull();
      await t.rec.saveUnsaved();
      await t.rec.recoverSpools();
      oneTake(t, 3000);
      expect(t.rec.takesOf(0)).toHaveLength(1);
      expect(onDisk(t)).toEqual([0, 0]);
    });

    test(`full ${when}: Save again while it is still full changes nothing, with room it lists the take once and the copy goes`, async () => {
      const t = await unsaved(ms);
      await t.rec.saveUnsaved();
      waits(t);
      expect(t.said.at(-1)).toBe(LOST);
      t.diskFull(null);
      await t.rec.saveUnsaved();
      const take = oneTake(t, 3000);
      expect([take.name, t.rec.message, t.rec.unsaved]).toEqual(['Take 1', 'Take 1 saved.', null]);
      expect(t.rec.takesOf(0).map((x) => x.id)).toEqual([take.id]);
      expect(onDisk(t)).toEqual([0, 0]);
      await t.rec.saveUnsaved();
      expect(t.takes()).toHaveLength(1);
    });
  }

  test('discarded: the copy goes too, and nothing comes back', async () => {
    const t = await unsaved(3500);
    t.diskFull(null);
    t.rec.discardUnsaved();
    await t.rec.recoverSpools();
    expect([t.takes().length, t.rec.unsaved, ...onDisk(t)]).toEqual([0, null, 0, 0]);
  });

  test('discarded while Save again runs: that goes on, and a take that still doesn’t fit waits to be discarded then', async () => {
    for (const room of [true, false]) {
      const t = await unsaved(3500);
      if (room) t.diskFull(null);
      else t.fail(null);
      t.whileWriting(async () => {
        await Bun.sleep(5);
        if (!room) throw new Error(FULL);
      });
      const saved = t.rec.saveUnsaved();
      await Bun.sleep(2);
      t.rec.discardUnsaved();
      await saved;
      if (room) {
        oneTake(t, 3000);
        continue;
      }
      waits(t);
      t.whileWriting(async () => {});
      t.diskFull(null);
      t.rec.discardUnsaved();
      await t.rec.recoverSpools();
      expect([t.takes().length, t.rec.unsaved, ...onDisk(t)]).toEqual([0, null, 0, 0]);
    }
  });

  test('the app is ended all the same: what the copy has comes back', async () => {
    const t = await unsaved(3500);
    const u = setup({ spools: true });
    for (const [k, v] of t.metas) u.metas.set(k, v);
    for (const [k, v] of t.spooled) u.spooled.set(k, v);
    expect(await u.rec.recoverSpools()).toContain('Take 1 (recovered)');
    oneTake(u, 1500);
  });

  test('another take can’t take its place: Record says what to do first, and records again once it is saved', async () => {
    const t = await unsaved(0);
    const { id } = t.rec.unsaved!.take;
    await t.rec.start();
    expect([t.rec.status as string, t.capturing(), t.rec.unsaved!.take.id]).toEqual(['idle', false, id]);
    expect(t.rec.message).toBe('The last take is not saved yet. Save it again or discard it first.');
    t.diskFull(null);
    await t.rec.saveUnsaved();
    t.app.seekBar(0);
    await record(t, 0);
    expect(t.rec.message).toBe(LOST);
    expect(t.rec.unsaved!.take.id).not.toBe(id);
    expect(t.takes().map((x) => x.id)).toEqual([id]);
  });

  test('one take with a whole copy fails, then one without: both are there in the end', async () => {
    const t = setup({ spools: true });
    t.fail(new Error(FULL));
    await record(t, null);
    expect(t.rec.message).toContain('Its audio is kept on disk');
    expect(t.rec.unsaved).toBeNull();
    const [first] = t.spooled.keys();
    t.app.seekBar(0);
    await record(t, 0);
    waits(t);
    const second = t.rec.unsaved!.take.id;
    t.diskFull(null);
    expect(await t.rec.recoverSpools()).toContain('Take 1 (recovered)');
    await t.rec.saveUnsaved();
    expect(t.takes().map((x) => x.id)).toEqual([first!, second]);
    expect(onDisk(t)).toEqual([0, 0]);
  });

  test('the song is left: the take waits, is saved into its own song from another one, and is there on coming back', async () => {
    const t = await unsaved(3500);
    t.app.entries.push({ id: 'other', title: 'Other' });
    t.app.current = { id: 'other', source: 'imported' };
    t.rec.songId = 'other';
    await t.rec.songLoaded();
    t.diskFull(null);
    await t.rec.recoverSpools();
    expect([t.takes().length, t.rec.unsaved!.songTitle]).toEqual([0, 'Song']);
    await t.rec.saveUnsaved();
    oneTake(t, 3000);
    expect([t.takes('other').length, t.rec.takesOf(0).length]).toEqual([0, 0]);
    expect(t.said.at(-1)).toBe('Take 1 saved in Song.');
    t.app.current = { id: 'song', source: 'imported' };
    t.rec.songId = 'song';
    await t.rec.songLoaded();
    await t.rec.recoverSpools();
    expect(t.rec.takesOf(0)).toHaveLength(1);
  });

  test('the audio is written and the list isn’t: the take is under Save again, no list names it, and its audio stays for a restart', async () => {
    const t = setup({ spools: true });
    await t.start();
    t.countIn();
    t.play(3000);
    t.diskFull(3500);
    t.fail(null);
    t.whileWriting(async (file) => {
      if (file === 'takes.json') throw new Error(FULL);
    });
    await t.rec.finish();
    waits(t);
    const file = `song/${t.rec.unsaved!.take.id}.wav`;
    const left = () => [t.files.has(file), t.takes().length, t.rec.takesOf(0).length, !!t.rec.unsaved];
    expect(left()).toEqual([true, 0, 0, true]);
    await t.rec.saveUnsaved();
    expect(left()).toEqual([true, 0, 0, true]);
    // Discarded, its audio goes with it; saved, it is listed once.
    const u = setup({ spools: true });
    for (const [k, v] of t.files) u.files.set(k, v);
    for (const [k, v] of t.metas) u.metas.set(k, v);
    for (const [k, v] of t.spooled) u.spooled.set(k, v);
    await u.rec.recoverSpools();
    oneTake(u, 3000);
    t.whileWriting(async () => {});
    t.diskFull(null);
    await t.rec.saveUnsaved();
    await t.rec.recoverSpools();
    oneTake(t, 3000);
    expect(t.rec.takesOf(0)).toHaveLength(1);
  });

  test('that one is discarded: its audio goes with it', async () => {
    const t = setup({ spools: true });
    await t.start();
    t.countIn();
    t.play(3000);
    t.diskFull(3500);
    t.fail(null);
    t.whileWriting(async (file) => {
      if (file === 'takes.json') throw new Error(FULL);
    });
    await t.rec.finish();
    waits(t);
    t.rec.discardUnsaved();
    await Bun.sleep(5);
    expect([[...t.files.keys()], ...onDisk(t)]).toEqual([[], 0, 0]);
  });

  test('all of the audio is in the copy, but not where it belongs: the take stays in memory', async () => {
    const t = setup({ spools: true });
    await t.start();
    t.countIn();
    t.play(3000);
    t.fail(new Error(FULL));
    t.backend.spoolMeta = async () => {
      throw new Error(FULL);
    };
    await t.rec.finish();
    waits(t);
  });

  test('no take can be made of what was recorded: the copy couldn’t be recovered either, so it stays in memory', async () => {
    const t = setup({ spools: true });
    await t.start();
    t.countIn(500);
    t.play(1500);
    t.atEnd((got) => ({ ...got, info: { ...got.info, stamps: null } }));
    await t.rec.finish();
    expect(t.rec.message).toStartWith('The take was not saved');
    expect(t.rec.message).not.toContain('kept on disk');
    expect(t.rec.unsaved!.samples.length / 48).toBeCloseTo(2000, 0);
    await t.rec.saveUnsaved();
    await t.rec.recoverSpools();
    expect([t.takes().length, ...onDisk(t)]).toEqual([1, 0, 0]);
  });

  test('the recorder doesn’t hand over the take: the message says what is on disk, if anything is', async () => {
    for (const copy of [true, false]) {
      const t = setup({ spools: true });
      await t.start();
      t.countIn();
      t.play(3000);
      if (!copy) t.diskFull(0);
      t.atEnd(() => {
        throw new Error('the input did not respond');
      });
      await t.rec.finish();
      expect(t.rec.message).toBe(
        `The take was not saved: the input did not respond${copy ? ' What reached the disk of it is kept, and Fretline adds it back as a recovered take when you open Tracks or restart.' : ''}`,
      );
      expect(t.rec.unsaved).toBeNull();
    }
  });

  test('exported to another folder: the file has all of it, and the take stays until it is saved or discarded', async () => {
    const t = await unsaved(0);
    const wrote: [string, string, number][] = [];
    let picked: string | null = null;
    Object.assign(t.backend, {
      pickExportFolder: async () => picked,
      exportDir: async (title: string, _: string, parent: string) => `${parent}/${title}`,
      exportWrite: async (dir: string, name: string, bytes: Uint8Array) => {
        if (dir.startsWith('C:')) throw new Error(FULL);
        wrote.push([dir, name, decodeWav(bytes).channels[0]!.length]);
      },
    });
    await t.rec.downloadUnsaved();
    expect(wrote).toEqual([]);
    picked = 'C:';
    await t.rec.downloadUnsaved();
    expect(t.said.at(-1)).toBe(`The take was not exported: ${FULL}`);
    picked = 'D:';
    await t.rec.downloadUnsaved();
    expect([wrote.length, wrote[0]![0], wrote[0]![2]]).toEqual([1, 'D:/Song', t.rec.unsaved!.samples.length]);
    expect(t.said.at(-1)).toBe('Exported to D:/Song.');
  });
});
