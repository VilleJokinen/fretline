import { describe, expect, test } from 'bun:test';
import { alignTake, exportStamp, fit, MIX_CEILING, MixAccumulator, mixdown, panGains, stemFileName } from '../src/recording/mix.ts';
import { placeRecording } from '../src/recording/place.ts';
import { resample } from '../src/recording/resample.ts';
import { splice } from '../src/recording/splice.ts';
import {
  activeTake,
  addTake,
  emptyTakes,
  newTakeId,
  nextTakeName,
  orphanKeys,
  parseTakes,
  removeTake,
  renameTake,
  serializeTakes,
  setActive,
  setOffset,
  trackKey,
  type Take,
} from '../src/recording/takes.ts';
import { AnchorEstimator, clockOffset, fitLine, frameClock, median, outputMap, songMsAtRecorderMs } from '../src/recording/timing.ts';
import { decodeWav, encodeWav, f32FromBytes } from '../src/recording/wav.ts';

/** Deterministic PRNG for jitter. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

const sine = (n: number, freq: number, rate: number) =>
  Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * freq * i) / rate));

describe('wav', () => {
  test('24-bit mono round trip within one LSB', () => {
    const s = Float32Array.from([0, 0.5, -0.5, 1, -1, 0.123456, 2, -2]);
    const out = decodeWav(encodeWav({ sampleRate: 48000, channels: [s] }));
    expect(out.sampleRate).toBe(48000);
    expect(out.channels.length).toBe(1);
    const want = [0, 0.5, -0.5, 1, -1, 0.123456, 1, -1];
    out.channels[0]!.forEach((x, i) => expect(Math.abs(x - want[i]!)).toBeLessThan(2 / 8388608));
  });

  test('header fields for 24-bit stereo', () => {
    const b = encodeWav({ sampleRate: 48000, channels: [new Float32Array(10), new Float32Array(10)] });
    const v = new DataView(b.buffer);
    expect(b.length).toBe(44 + 10 * 2 * 3);
    expect(v.getUint16(22, true)).toBe(2);
    expect(v.getUint32(28, true)).toBe(48000 * 6);
    expect(v.getUint16(34, true)).toBe(24);
  });

  test('16-bit and float round trips', () => {
    const s = Float32Array.from([0.25, -0.75]);
    const a = decodeWav(encodeWav({ sampleRate: 44100, channels: [s, s] }, 'pcm16'));
    expect(a.channels[1]![1]).toBeCloseTo(-0.75, 4);
    const f = decodeWav(encodeWav({ sampleRate: 44100, channels: [s] }, 'float32'));
    expect(f.channels[0]![0]).toBe(0.25);
  });

  test('rejects other files and skips unknown chunks', () => {
    expect(() => decodeWav(new TextEncoder().encode('hello world!'))).toThrow();
    const b = encodeWav({ sampleRate: 8000, channels: [Float32Array.from([0.5])] }, 'pcm16');
    // Insert a LIST chunk between fmt and data.
    const list = new Uint8Array([0x4c, 0x49, 0x53, 0x54, 3, 0, 0, 0, 1, 2, 3, 0]);
    const merged = new Uint8Array(b.length + list.length);
    merged.set(b.subarray(0, 36));
    merged.set(list, 36);
    merged.set(b.subarray(36), 36 + list.length);
    expect(decodeWav(merged).channels[0]![0]).toBeCloseTo(0.5, 4);
  });

  test('f32 bytes, aligned or not', () => {
    const src = Float32Array.from([1.5, -2]);
    expect([...f32FromBytes(new Uint8Array(src.buffer))]).toEqual([1.5, -2]);
    const odd = new Uint8Array(9);
    odd.set(new Uint8Array(src.buffer), 1);
    expect([...f32FromBytes(odd.subarray(1))]).toEqual([1.5, -2]);
  });
});

describe('resample', () => {
  test('length and identity', () => {
    const s = sine(4410, 440, 44100);
    expect(resample(s, 44100, 48000).length).toBe(4800);
    expect(resample(s, 48000, 48000)).toEqual(s);
  });

  test('44.1 → 48 kHz keeps a 1 kHz sine accurate', () => {
    const out = resample(sine(44100, 1000, 44100), 44100, 48000);
    const want = sine(48000, 1000, 48000);
    let err = 0;
    for (let i = 2000; i < 46000; i++) err = Math.max(err, Math.abs(out[i]! - want[i]!));
    expect(err).toBeLessThan(2e-3);
  });

  test('96 → 48 kHz removes content above the new Nyquist', () => {
    const out = resample(sine(96000, 30000, 96000), 96000, 48000);
    let p = 0;
    for (let i = 2000; i < 46000; i++) p = Math.max(p, Math.abs(out[i]!));
    expect(p).toBeLessThan(0.02);
  });
});

describe('timing', () => {
  test('median and line fit', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    const f = fitLine([
      [0, 1],
      [1, 3],
      [2, 5],
    ]);
    expect(f.slope).toBeCloseTo(2);
    expect(f.intercept).toBeCloseTo(1);
  });

  test('frame clock averages out callback jitter and ignores late callbacks', () => {
    const r = rng(7);
    const rate = 48000.5;
    const t0 = 1234.5;
    const stamps: [number, number][] = [];
    for (let f = 0; f < rate * 60; f += 480) {
      let ms = t0 + (f / rate) * 1000 + (r() - 0.5) * 1.0;
      if (stamps.length % 97 === 5) ms += 8; // a late callback
      stamps.push([f, ms]);
    }
    const c = frameClock(stamps, 48000, 0);
    expect(Math.abs(c.t0Ms - t0)).toBeLessThan(0.05);
    expect(Math.abs(c.rate - rate)).toBeLessThan(0.05);
    expect(c.dropped).toBeGreaterThan(0);
  });

  test('frame clock falls back to the nominal rate on nonsense', () => {
    const c = frameClock(
      [
        [0, 10],
        [480, 500],
      ],
      48000,
      0,
    );
    expect(c.rate).toBe(48000);
    expect(frameClock([], 48000, 42).t0Ms).toBe(42);
    expect(frameClock([[480, 20]], 48000, 0).t0Ms).toBeCloseTo(10);
  });

  test('clock offset uses the shortest round trip', () => {
    const { offset, rttMs } = clockOffset([
      { before: 100, after: 110, remote: 0 },
      { before: 200, after: 201, remote: 100.2 },
    ]);
    expect(rttMs).toBe(1);
    expect(offset).toBeCloseTo(100.3);
  });

  test('anchor estimator is robust to jittered events', () => {
    const r = rng(3);
    const a = new AnchorEstimator();
    for (let s = 0; s < 5000; s += 10) a.add(s, 777 + s + (r() - 0.5) * 6 + (r() < 0.05 ? 40 : 0));
    expect(Math.abs(a.anchor - 777)).toBeLessThan(0.6);
    expect(a.ctxMsAt(1000)).toBeCloseTo(a.anchor + 1000);
    expect(a.songMsAt(a.ctxMsAt(1234))).toBeCloseTo(1234);
    const slow = new AnchorEstimator(0.5);
    slow.add(1000, 2500);
    expect(slow.anchor).toBe(500);
  });

  test('anchor estimator: the median of the last 4000 events, kept sorted as they arrive', () => {
    const r = rng(11);
    const a = new AnchorEstimator();
    const all: number[] = [];
    const naive = () => {
      const s = all.slice(-4000).sort((x, y) => x - y);
      const m = s.length >> 1;
      return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
    };
    for (let i = 0; i < 9000; i++) {
      // Repeats included: equal values must be removed one at a time.
      const d = r() < 0.2 ? 5 : Math.round(r() * 100);
      all.push(d);
      a.add(0, d);
      if (i % 97 === 0 || i > 8990) expect(a.anchor).toBe(naive());
    }
    expect(a.count).toBe(4000);
  });

  test('output map prefers getOutputTimestamp', () => {
    expect(outputMap([{ contextTime: 1, performanceTime: 1050 }], 9)).toBe(50);
    expect(outputMap([{ contextTime: 0, performanceTime: 0 }], 9)).toBe(9);
  });

  test('song time of a captured frame', () => {
    // recorder 0 = host 1000; heard host = ctx + 30; ctx = song + 500.
    expect(songMsAtRecorderMs(100, { clockOffset: 1000, outputMap: 30, ctxAnchor: 500 })).toBe(570);
  });
});

describe('placeRecording', () => {
  test('finds the start, trims before playback and keeps 48 kHz audio', () => {
    const rate = 48000;
    const samples = Float32Array.from({ length: rate * 2 }, (_, i) => i / (rate * 2));
    const stamps: [number, number][] = [];
    for (let f = 0; f < samples.length; f += 480) stamps.push([f, 50 + (f / rate) * 1000]);
    const placed = placeRecording(
      { samples, sampleRate: rate, stamps, beganAtMs: 50, overruns: 0 },
      { clockOffset: 0, outputMap: 0, ctxAnchor: 0 },
      1050,
    );
    // Frame 0 is at song 50 ms, so 1000 ms (48000 samples) are dropped.
    expect(placed.startMs).toBeCloseTo(1050, 3);
    expect(placed.samples.length).toBe(48000);
    expect(placed.samples[0]).toBeCloseTo(0.5, 6);
  });

  test('resamples a 44.1 kHz input and trims the end', () => {
    const rate = 44100;
    const samples = sine(rate, 100, rate);
    const stamps: [number, number][] = [];
    for (let f = 0; f < samples.length; f += 441) stamps.push([f, (f / rate) * 1000]);
    const placed = placeRecording(
      { samples, sampleRate: rate, stamps, beganAtMs: 0, overruns: 0 },
      { clockOffset: 0, outputMap: 0, ctxAnchor: 0 },
      0,
      500,
    );
    expect(placed.samples.length).toBe(24000);
  });
});

describe('takes', () => {
  const take = (id: string, name = 'Take 1'): Take => ({
    id,
    name,
    file: `${id}.wav`,
    createdAt: '2026-12-09T15:00:00Z',
    startMs: 0,
    offsetMs: 0,
    durationMs: 1000,
  });

  test('add, activate, rename, offset, remove', () => {
    let f = addTake(emptyTakes(), 'gtr', take('A'));
    f = addTake(f, 'gtr', take('B', 'Take 2'));
    expect(activeTake(f, 'gtr')?.id).toBe('B');
    expect(nextTakeName(f, 'gtr')).toBe('Take 3');
    f = setActive(f, 'gtr', 'A');
    expect(activeTake(f, 'gtr')?.id).toBe('A');
    expect(setActive(f, 'gtr', 'nope')).toBe(f);
    f = setActive(f, 'gtr', null);
    expect(activeTake(f, 'gtr')).toBeNull();
    f = renameTake(f, 'gtr', 'A', '  Keeper  ');
    expect(f.tracks.gtr!.takes[0]!.name).toBe('Keeper');
    f = setOffset(f, 'gtr', 'A', -12.34);
    expect(f.tracks.gtr!.takes[0]!.offsetMs).toBe(-12.3);
    expect(setOffset(f, 'gtr', 'A', -9999).tracks.gtr!.takes[0]!.offsetMs).toBe(-500);
    f = setActive(f, 'gtr', 'A');
    const r = removeTake(f, 'gtr', 'A');
    expect(r.removed?.id).toBe('A');
    expect(activeTake(r.file, 'gtr')?.id).toBe('B');
    expect(removeTake(r.file, 'gtr', 'B').file.tracks.gtr).toBeUndefined();
  });

  test('parse is lenient and round-trips', () => {
    let f = addTake(emptyTakes(), '#1', { ...take('A'), punch: { from: 2, to: 3, base: 'Z' }, device: 'G2X' });
    const back = parseTakes(serializeTakes(f));
    expect(back).toEqual(f);
    expect(parseTakes('nope')).toEqual(emptyTakes());
    expect(parseTakes(null)).toEqual(emptyTakes());
    const messy = parseTakes(
      JSON.stringify({
        tracks: { a: { active: 'X', takes: [take('A'), { id: 'bad' }, { ...take('C'), file: '../x.wav' }] }, b: 5 },
      }),
    );
    expect(messy.tracks.a!.takes.map((t) => t.id)).toEqual(['A']);
    expect(messy.tracks.a!.active).toBeNull();
    f = addTake(f, 'old', take('Q'));
    expect(orphanKeys(f, ['#1'])).toEqual(['old']);
  });

  test('keys and ids', () => {
    expect(trackKey('gtr', 0)).toBe('gtr');
    expect(trackKey(undefined, 2)).toBe('#2');
    const id = newTakeId(1_700_000_000_000, () => 0.5);
    expect(id).toMatch(/^[0-9A-Z]{26}$/);
    expect(newTakeId(1_700_000_000_001, () => 0) > newTakeId(1_700_000_000_000, () => 0.99)).toBe(true);
  });
});

describe('splice (punch-in)', () => {
  const rate = 1000; // 1 sample per ms keeps the numbers readable
  const ones = (n: number) => new Float32Array(n).fill(1);
  const twos = (n: number) => new Float32Array(n).fill(2);

  test('replaces the range and keeps the rest', () => {
    const out = splice({ samples: ones(100), startMs: 0 }, { samples: twos(100), startMs: 0 }, 40, 60, rate, 0);
    expect(out.startMs).toBe(0);
    expect(out.samples.length).toBe(100);
    expect(out.samples[39]).toBe(1);
    expect(out.samples[40]).toBe(2);
    expect(out.samples[59]).toBe(2);
    expect(out.samples[60]).toBe(1);
  });

  test('crossfades with equal power', () => {
    const out = splice({ samples: ones(100), startMs: 0 }, { samples: ones(100), startMs: 0 }, 40, 60, rate, 10);
    // Same signal on both sides: an equal-power fade bumps the middle by up to √2.
    expect(out.samples[40]).toBeCloseTo(Math.SQRT2, 5);
    expect(out.samples[30]).toBe(1);
    expect(out.samples[50]).toBe(1);
  });

  test('extends past the base and aligns by time', () => {
    const out = splice({ samples: ones(50), startMs: 100 }, { samples: twos(200), startMs: 0 }, 120, 200, rate, 0);
    expect(out.startMs).toBe(100);
    expect(out.samples.length).toBe(100);
    expect(out.samples[19]).toBe(1);
    expect(out.samples[20]).toBe(2);
    expect(out.samples[99]).toBe(2);
    const before = splice({ samples: ones(50), startMs: 100 }, { samples: twos(50), startMs: 60 }, 80, 90, rate, 0);
    expect(before.startMs).toBe(80);
    expect(before.samples[0]).toBe(2);
    expect(before.samples[15]).toBe(0); // gap between the punch and the base
    expect(before.samples[20]).toBe(1);
    expect(() => splice({ samples: ones(1), startMs: 0 }, { samples: ones(1), startMs: 0 }, 5, 5, rate)).toThrow();
  });
});

describe('export mix', () => {
  test('aligns a take to song time', () => {
    const s = Float32Array.from([1, 2, 3]);
    expect([...alignTake(s, 2, 6, 1000)]).toEqual([0, 0, 1, 2, 3, 0]);
    expect([...alignTake(s, -1, 4, 1000)]).toEqual([2, 3, 0, 0]);
    expect([...alignTake(s, 10, 4, 1000)]).toEqual([0, 0, 0, 0]);
    expect([...fit(s, 2)]).toEqual([1, 2]);
    expect([...fit(s, 4)]).toEqual([1, 2, 3, 0]);
  });

  test('mixes mono at the centre and stereo as is, scaling to avoid clipping', async () => {
    const quiet = await mixdown([{ channels: [Float32Array.from([0.5])], volume: 1 }], 1);
    expect(quiet.gain).toBe(1);
    expect(quiet.channels[0][0]).toBeCloseTo(0.5 * Math.SQRT1_2);
    const loud = await mixdown(
      [
        { channels: [Float32Array.from([0.8]), Float32Array.from([0.1])], volume: 1 },
        { channels: [Float32Array.from([0.8]), Float32Array.from([0])], volume: 0.5 },
      ],
      1,
    );
    expect(Math.max(...loud.channels[0])).toBeCloseTo(MIX_CEILING);
    expect(loud.gain).toBeCloseTo(MIX_CEILING / 1.2);
  });

  test('file names', () => {
    expect(stemFileName(0, 'Lead / Rhythm?')).toBe('01 Lead _ Rhythm_.wav');
    expect(stemFileName(11, '  ')).toBe('12 Track 12.wav');
    expect(stemFileName(0, 'Lead', 'flac')).toBe('01 Lead.flac');
    expect(exportStamp(new Date(2026, 11, 9, 15, 3))).toBe('2026-12-09 1503');
  });
});

describe('MixAccumulator', () => {
  test('adding stems one by one gives the same mix as mixdown', async () => {
    const stems = [
      { channels: [Float32Array.from([0.5, -0.25, 0.9])], volume: 1 },
      { channels: [Float32Array.from([0.1, 0.2, 0.3]), Float32Array.from([0.3, 0.2, 0.1])], volume: 0.8 },
    ];
    const acc = new MixAccumulator(3);
    for (const s of stems) acc.add(s);
    const a = await acc.finish();
    const b = await mixdown(stems, 3);
    expect(Array.from(a.channels[0])).toEqual(Array.from(b.channels[0]));
    expect(Array.from(a.channels[1])).toEqual(Array.from(b.channels[1]));
    expect(a.gain).toBe(b.gain);
  });

  test('pans mono stems at equal power and leaves stereo stems alone', async () => {
    expect(panGains(0)[0]).toBeCloseTo(Math.SQRT1_2);
    expect(panGains(-1)).toEqual([1, 0]);
    expect(panGains(1)[0]).toBeCloseTo(0);
    expect(panGains(1)[1]).toBeCloseTo(1);
    const acc = new MixAccumulator(1);
    acc.add({ channels: [Float32Array.from([0.4])], volume: 1, pan: -1 });
    acc.add({ channels: [Float32Array.from([0.1]), Float32Array.from([0.2])], volume: 1, pan: -1 });
    const { channels } = await acc.finish();
    expect(channels[0][0]).toBeCloseTo(0.5);
    expect(channels[1][0]).toBeCloseTo(0.2);
  });

  test('sends each stem to the reverb by its amount, with a little less dry', async () => {
    const acc = new MixAccumulator(2, 0.4);
    acc.add({ channels: [Float32Array.from([1, 0]), Float32Array.from([1, 0])], volume: 0.5, reverb: 1 });
    acc.add({ channels: [Float32Array.from([0, 0.5]), Float32Array.from([0, 0.5])], volume: 1, reverb: 0 });
    const seen: number[][] = [];
    const { channels } = await acc.finish(async (sl, sr, ol, or, amount) => {
      seen.push([...sl], [...sr], [amount]);
      ol[0]! += 0.01;
      or[0]! += 0.01;
    });
    expect(seen[0]).toEqual([0.5, 0]);
    expect(seen[2]).toEqual([0.4]);
    // Dry: 0.5 × (1 − 0.25 × 0.4) = 0.45, plus the stand-in reverb's 0.01. The dry stem is untouched.
    expect(channels[0][0]).toBeCloseTo(0.46);
    expect(channels[0][1]).toBeCloseTo(0.5);
  });

  test('no reverb kept or rendered when the song has none', async () => {
    const acc = new MixAccumulator(1, 0);
    acc.add({ channels: [Float32Array.from([0.5])], volume: 1, reverb: 1 });
    let called = false;
    await acc.finish(async () => {
      called = true;
    });
    expect(called).toBe(false);
  });
});
