// Backing clips in the WAV export (renderBackingStem): rendered with a small stand-in for
// OfflineAudioContext that plays the graph the export builds (source → fade → gain → pan → out),
// so the tests check samples: where each clip lands, its trim, repeats, level, pan and fades.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { clipFromImport, type Clip } from '../src/backing/clips.ts';
import { renderBackingStem } from '../src/backing/export.ts';
import type { ClipVoice } from '../src/backing/player.ts';

const RATE = 1000; // 1 frame = 1 ms, so frame numbers read as song times.

class Param {
  private events: { t: number; v: number; ramp: boolean }[] = [];
  constructor(public value: number) {}
  setValueAtTime(v: number, t: number) {
    this.events.push({ t, v, ramp: false });
  }
  linearRampToValueAtTime(v: number, t: number) {
    this.events.push({ t, v, ramp: true });
  }
  at(t: number): number {
    if (!this.events.length) return this.value;
    let prev = { t: 0, v: this.value };
    for (const e of this.events) {
      if (t < e.t) return e.ramp ? prev.v + ((e.v - prev.v) * (t - prev.t)) / (e.t - prev.t) : prev.v;
      prev = e;
    }
    return prev.v;
  }
}

type FakeNode = { next?: FakeNode; connect(n: FakeNode): FakeNode };
interface FakeSource extends FakeNode {
  kind: 'source';
  buffer: AudioBuffer | null;
  loop: boolean;
  loopStart: number;
  loopEnd: number;
  when: number;
  offset: number;
  end: number;
  start(when?: number, offset?: number, duration?: number): void;
  stop(t: number): void;
}
const node = <T extends object>(props: T): T & FakeNode => {
  const n = {
    ...props,
    connect(to: FakeNode) {
      n.next = to;
      return to;
    },
  } as T & FakeNode;
  return n;
};

class FakeOfflineContext {
  static made = 0;
  sources: FakeSource[] = [];
  destination = node({ kind: 'out' });
  constructor(
    public channels: number,
    public length: number,
    public sampleRate: number,
  ) {
    FakeOfflineContext.made++;
  }
  createBufferSource(): FakeSource {
    const s: FakeSource = node<Omit<FakeSource, 'next' | 'connect'>>({
      kind: 'source' as const,
      buffer: null as AudioBuffer | null,
      loop: false,
      loopStart: 0,
      loopEnd: 0,
      when: 0,
      offset: 0,
      end: Infinity,
      start(when = 0, offset = 0, duration?: number) {
        s.when = when;
        s.offset = offset;
        if (duration !== undefined) s.end = when + duration;
      },
      stop(t: number) {
        s.end = Math.min(s.end, t);
      },
    });
    this.sources.push(s);
    return s;
  }
  createGain() {
    return node({ kind: 'gain' as const, gain: new Param(1) });
  }
  createStereoPanner() {
    return node({ kind: 'pan' as const, pan: new Param(0) });
  }
  async startRendering() {
    const out = [new Float32Array(this.length), new Float32Array(this.length)];
    for (const s of this.sources) {
      const b = s.buffer!;
      for (let i = 0; i < this.length; i++) {
        const t = i / this.sampleRate;
        if (t < s.when || t >= s.end) continue;
        let pos = s.offset + (t - s.when);
        if (s.loop && pos >= s.loopEnd) pos = s.loopStart + ((pos - s.loopStart) % (s.loopEnd - s.loopStart));
        const k = Math.round(pos * b.sampleRate);
        if (k >= b.length) continue;
        let l = b.getChannelData(0)[k]!;
        let r = b.numberOfChannels > 1 ? b.getChannelData(1)[k]! : l;
        const mono = b.numberOfChannels === 1;
        for (let n = s.next; n; n = n.next) {
          const any = n as FakeNode & { kind: string; gain?: Param; pan?: Param };
          if (any.kind === 'gain') {
            l *= any.gain!.at(t);
            r *= any.gain!.at(t);
          } else if (any.kind === 'pan') {
            // Web Audio's StereoPannerNode (equal power).
            const p = any.pan!.at(t);
            if (mono) {
              const x = ((p + 1) / 2) * (Math.PI / 2);
              [l, r] = [l * Math.cos(x), l * Math.sin(x)];
            } else if (p <= 0) {
              const x = (p + 1) * (Math.PI / 2);
              [l, r] = [l + r * Math.cos(x), r * Math.sin(x)];
            } else {
              const x = p * (Math.PI / 2);
              [l, r] = [l * Math.cos(x), r + l * Math.sin(x)];
            }
          }
        }
        out[0]![i]! += l;
        out[1]![i]! += r;
      }
    }
    return { getChannelData: (c: number) => out[c]! };
  }
}

let saved: unknown;
beforeAll(() => {
  saved = (globalThis as { OfflineAudioContext?: unknown }).OfflineAudioContext;
  (globalThis as { OfflineAudioContext?: unknown }).OfflineAudioContext = FakeOfflineContext;
});
afterAll(() => {
  (globalThis as { OfflineAudioContext?: unknown }).OfflineAudioContext = saved;
});

/** A 10 s file at 1 kHz whose sample k is k + 1 (so a sample tells where in the file it came from). */
function buffer(channels = 1, frames = 10_000): AudioBuffer {
  const data = Array.from({ length: channels }, (_, c) => Float32Array.from({ length: frames }, (_, k) => (k + 1) * (c ? -1 : 1)));
  return {
    sampleRate: RATE,
    length: frames,
    numberOfChannels: channels,
    duration: frames / RATE,
    getChannelData: (c: number) => data[c]!,
  } as AudioBuffer;
}
const clip = (over: Partial<Clip> = {}): Clip => ({
  ...clipFromImport(
    {
      id: 'c1',
      file: 'c1.wav',
      peaks: 'c1.peaks',
      codec: 'wav',
      sampleRate: RATE,
      channels: 1,
      frames: 10_000,
      durationMs: 10_000,
      bytes: 20_000,
      partial: false,
    },
    'backing.wav',
  ),
  ...over,
});
const voice = (over: Partial<Clip> = {}, b = buffer()): ClipVoice => ({ clip: clip(over), buffer: b });
const CENTER = Math.SQRT1_2; // a mono clip at pan 0 plays at cos(π/4) on each side

describe('renderBackingStem', () => {
  test('nothing to render: null, without making a context', async () => {
    const before = FakeOfflineContext.made;
    expect(await renderBackingStem([], 5000, RATE, 60_000)).toBeNull();
    // Entirely before bar 1, or starting after the export ends.
    expect(await renderBackingStem([voice({ offsetMs: -20_000 })], 5000, RATE, 60_000)).toBeNull();
    expect(await renderBackingStem([voice({ offsetMs: 6000 })], 5000, RATE, 60_000)).toBeNull();
    expect(FakeOfflineContext.made).toBe(before);
  });

  test('a clip starts at its offset and plays the file from its start', async () => {
    const [l, r] = (await renderBackingStem([voice({ offsetMs: 500 })], 12_000, RATE, 60_000))!;
    expect(l.length).toBe(12_000);
    expect(l[499]).toBe(0);
    expect(l[500]).toBeCloseTo(1 * CENTER, 4);
    expect(l[1500]).toBeCloseTo(1001 * CENTER, 2);
    expect(r[1500]).toBeCloseTo(l[1500]!, 4);
    // It ends with the file.
    expect(l[10_499]).toBeCloseTo(10_000 * CENTER, 1);
    expect(l[10_500]).toBe(0);
  });

  test('trim and a start before bar 1: song time 0 plays from inside the file', async () => {
    const [l] = (await renderBackingStem([voice({ offsetMs: -2000, trimInMs: 500, trimOutMs: 1000 })], 12_000, RATE, 60_000))!;
    expect(l[0]).toBeCloseTo(2001 * CENTER, 2);
    // Trimmed at 9 s into the file: 7 s after song time 0.
    expect(l[6999]).toBeCloseTo(9000 * CENTER, 1);
    expect(l[7000]).toBe(0);
  });

  test('a repeating clip loops its trimmed part up to the song end', async () => {
    const [l] = (await renderBackingStem([voice({ repeat: true, trimInMs: 1000, trimOutMs: 7000 })], 12_000, RATE, 9000))!;
    // Played part: file 1–3 s, 2 s long. Trimming the start moves it: it begins at song time 1 s.
    expect(l[999]).toBe(0);
    expect(l[1000]).toBeCloseTo(1001 * CENTER, 2);
    expect(l[2999]).toBeCloseTo(3000 * CENTER, 1);
    expect(l[3000]).toBeCloseTo(1001 * CENTER, 2);
    expect(l[8999]).toBeCloseTo(3000 * CENTER, 1);
    expect(l[9000]).toBe(0);
  });

  test('level: gain in dB times the volume', async () => {
    const [l] = (await renderBackingStem([voice({ gainDb: 6, volume: 0.5 })], 2000, RATE, 60_000))!;
    expect(l[1000]! / (1001 * CENTER)).toBeCloseTo(Math.pow(10, 6 / 20) * 0.5, 4);
  });

  test('pan: hard left and hard right', async () => {
    const [l1, r1] = (await renderBackingStem([voice({ pan: -1 })], 2000, RATE, 60_000))!;
    expect(l1[1000]).toBeCloseTo(1001, 2);
    expect(r1[1000]).toBeCloseTo(0, 4);
    const [l2, r2] = (await renderBackingStem([voice({ pan: 1 })], 2000, RATE, 60_000))!;
    expect(l2[1000]).toBeCloseTo(0, 4);
    expect(r2[1000]).toBeCloseTo(1001, 2);
  });

  test('a stereo clip keeps its sides', async () => {
    const [l, r] = (await renderBackingStem([voice({ channels: 2 }, buffer(2))], 2000, RATE, 60_000))!;
    expect(l[1000]).toBeCloseTo(1001, 2);
    expect(r[1000]).toBeCloseTo(-1001, 2);
  });

  test('fades in and out over fadeMs', async () => {
    const [l] = (await renderBackingStem([voice({ offsetMs: 1000, fadeMs: 200, trimOutMs: 5000 })], 7000, RATE, 60_000))!;
    const level = (i: number) => l[i]! / ((i - 1000 + 1) * CENTER);
    expect(level(1000)).toBeCloseTo(0, 2);
    expect(level(1100)).toBeCloseTo(0.5, 2);
    expect(level(1200)).toBeCloseTo(1, 2);
    expect(level(5000)).toBeCloseTo(1, 2);
    expect(level(5900)).toBeCloseTo(0.5, 2);
  });

  test('a fade is already part way in when the clip starts before bar 1', async () => {
    const [l] = (await renderBackingStem([voice({ offsetMs: -100, fadeMs: 200 })], 2000, RATE, 60_000))!;
    expect(l[0]! / (101 * CENTER)).toBeCloseTo(0.5, 2);
  });

  test('clips mix by adding', async () => {
    const [l] = (await renderBackingStem([voice({ offsetMs: 0 }), voice({ offsetMs: 1000, id: 'c2' })], 3000, RATE, 60_000))!;
    expect(l[500]).toBeCloseTo(501 * CENTER, 2);
    expect(l[2000]).toBeCloseTo((2001 + 1001) * CENTER, 1);
  });
});
