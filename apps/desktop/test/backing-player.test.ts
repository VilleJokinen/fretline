import { describe, expect, test } from 'bun:test';
import { BackingPlayer, fadeEnvelope } from '../src/backing/player.ts';
import { clipFromImport, type Clip } from '../src/backing/clips.ts';

/** A minimal AudioContext: nodes that record what is scheduled on them. */
interface FakeSource {
  buffer: unknown;
  loop: boolean;
  loopStart: number;
  loopEnd: number;
  starts: number[][];
  stops: number[];
}

function fakeContext() {
  const param = () => ({
    value: 1,
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    setTargetAtTime() {},
    cancelScheduledValues() {},
  });
  const node = <T extends object>(extra?: T) => ({
    gain: param(),
    pan: param(),
    threshold: param(),
    knee: param(),
    ratio: param(),
    attack: param(),
    release: param(),
    connect: (n: unknown) => n,
    disconnect() {},
    ...extra,
  });
  const sources: FakeSource[] = [];
  const ctx = {
    currentTime: 0,
    sampleRate: 48000,
    destination: node(),
    createGain: () => node(),
    createStereoPanner: () => node(),
    createConvolver: () => node({ buffer: null }),
    createDynamicsCompressor: () => node(),
    createBuffer: (_c: number, len: number) => ({ getChannelData: () => new Float32Array(len) }),
    createBufferSource: () => {
      const s: FakeSource & ReturnType<typeof node> = {
        ...node(),
        buffer: null,
        loop: false,
        loopStart: 0,
        loopEnd: 0,
        starts: [],
        stops: [],
      };
      Object.assign(s, {
        start: (...a: number[]) => s.starts.push(a),
        stop: (t = 0) => s.stops.push(t),
      });
      sources.push(s);
      return s;
    },
  };
  return { ctx, sources };
}

const clip = (over: Partial<Clip> = {}): Clip => ({
  ...clipFromImport(
    {
      id: 'c1',
      file: 'c1.mp3',
      peaks: '',
      codec: 'mp3',
      sampleRate: 44100,
      channels: 2,
      frames: 44100 * 600,
      durationMs: 600_000,
      bytes: 1,
      partial: false,
    },
    'c1.mp3',
  ),
  ...over,
});

/** Seeded jitter, ±`ms`. */
function jitter(ms: number) {
  let s = 42;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return (s / 0x7fffffff - 0.5) * 2 * ms;
  };
}

/**
 * Play from song time `fromMs` for `durMs`, with position events every ~12 ms that land on
 * ctx time = (anchorMs + songMs) plus callback-sized jitter, like alphaTab's.
 */
function run(
  p: BackingPlayer,
  ctx: { currentTime: number },
  anchorMs: number,
  fromMs: number,
  durMs: number,
  step = 11.6,
  jit = jitter(4),
) {
  for (let song = fromMs; song < fromMs + durMs; song += step) {
    ctx.currentTime = (anchorMs + song + Math.abs(jit())) / 1000;
    p.position(song, false, false);
  }
}

/** How far (ms) a source plays from where the clip should be: 0 is perfect. */
const placementError = (s: FakeSource, c: Clip, anchorMs: number) => {
  const [t, off] = s.starts.at(-1)!;
  return t! * 1000 - (anchorMs + c.offsetMs + off! * 1000);
};

describe('backing player', () => {
  test('stays on the beat over 5 minutes, with few restarts', () => {
    const { ctx, sources } = fakeContext();
    const p = new BackingPlayer();
    p.setContext(ctx as unknown as AudioContext);
    const c = clip({ offsetMs: 1500 });
    p.setVoices([{ clip: c, buffer: {} as AudioBuffer }]);
    p.setPlaying(true);
    const anchor = 5000;
    // Every 4th event only, to keep the test fast (the estimator sorts its window per event).
    run(p, ctx, anchor, 0, 300_000, 46.4);
    // A handful of early re-anchors, none later (no dropouts in this run).
    expect(sources.length).toBeLessThanOrEqual(3);
    const last = sources.at(-1)!;
    // Jitter is late-only (0…4 ms), so the median anchor sits up to ~2 ms late: well inside ±10 ms.
    expect(Math.abs(placementError(last, c, anchor))).toBeLessThan(4);
    // The clip starts at song 1500 ms: scheduled ahead, from the file's start.
    expect(sources[0]!.starts[0]![1]).toBe(0);
  }, 20_000);

  test('loop wrap and seek restart in the right place', () => {
    const { ctx, sources } = fakeContext();
    const p = new BackingPlayer();
    p.setContext(ctx as unknown as AudioContext);
    const c = clip({ offsetMs: -2000, trimInMs: 500 });
    p.setVoices([{ clip: c, buffer: {} as AudioBuffer }]);
    p.setPlaying(true);
    run(p, ctx, 1000, 10_000, 5_000);
    let n = sources.length;
    // Loop wrap: song time jumps back to 10 s while ctx time moves on; a new anchor.
    run(p, ctx, 1000 + 5_000, 10_000, 3_000);
    expect(sources.length).toBeGreaterThan(n);
    expect(Math.abs(placementError(sources.at(-1)!, c, 6000))).toBeLessThan(5);
    // Seek: stops, then starts at the new place with the next events.
    n = sources.length;
    p.position(30_000, true, false);
    expect(sources.length).toBe(n);
    run(p, ctx, 20_000, 30_000, 1_000);
    expect(sources.length).toBe(n + 1);
    const s = sources.at(-1)!;
    expect(Math.abs(placementError(s, c, 20_000))).toBeLessThan(5);
    // File time = song time − offset: about 32 s into the file.
    expect(s.starts[0]![1]!).toBeCloseTo(32, 0);
  });

  test('silent below 100 %, during count-in, and for clips that ended', () => {
    const { ctx, sources } = fakeContext();
    const p = new BackingPlayer();
    p.setContext(ctx as unknown as AudioContext);
    p.setVoices([{ clip: clip({ durationMs: 1000 }), buffer: {} as AudioBuffer }]);
    p.setPlaying(true);
    p.silent = true;
    run(p, ctx, 0, 0, 500);
    expect(sources.length).toBe(0);
    p.silent = false;
    expect(sources.length).toBe(1);
    p.setPlaying(false);
    p.setPlaying(true);
    p.position(0, false, true);
    expect(sources.length).toBe(1);
    run(p, ctx, 10_000, 2_000, 200);
    expect(sources.length).toBe(1);
  });

  test('repeat loops the trimmed part and stops at the song end', () => {
    const { ctx, sources } = fakeContext();
    const p = new BackingPlayer();
    p.songEndMs = 60_000;
    p.setContext(ctx as unknown as AudioContext);
    p.setVoices([{ clip: clip({ durationMs: 4000, trimInMs: 1000, trimOutMs: 1000, repeat: true }), buffer: {} as AudioBuffer }]);
    p.setPlaying(true);
    run(p, ctx, 0, 5_000, 300);
    const s = sources.at(-1)!;
    expect([s.loop, s.loopStart, s.loopEnd]).toEqual([true, 1, 3]);
    // Song 5.0 s → 4 s into the repeats (from 1 s) → 2 s per pass → file 1 s + 0 s.
    expect(s.starts[0]![1]!).toBeCloseTo(1.02, 1);
    expect(s.stops.at(-1)!).toBeCloseTo(60, 0);
  });

  test('fade envelope', () => {
    const c = clip({ durationMs: 10_000, fadeMs: 1000 });
    expect(fadeEnvelope(c, 0, 60_000)).toEqual([
      [0, 0],
      [1000, 1],
      [9000, 1],
      [10_000, 0],
    ]);
    expect(fadeEnvelope(c, 500, 60_000)[0]).toEqual([500, 0.5]);
    expect(fadeEnvelope({ ...c, fadeMs: 0 }, 0, 60_000)).toEqual([]);
  });
});
