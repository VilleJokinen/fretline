/**
 * Turn what the recorder captured into take audio: find the song time of the
 * first frame, convert to 48 kHz and drop what came before the playback start.
 */
import { resample } from './resample.ts';
import { TAKE_RATE } from './takes.ts';
import { frameClock, songMsAtRecorderMs, type FrameClock, type RunMapping } from './timing.ts';

export interface RawRecording {
  samples: Float32Array;
  sampleRate: number;
  /** `[frame, recorder ms]` per input buffer. */
  stamps: [number, number][];
  beganAtMs: number;
  overruns: number;
}

export interface PlacedTake {
  /** Mono, TAKE_RATE. */
  samples: Float32Array;
  /** Song time of samples[0]. */
  startMs: number;
  clock: FrameClock;
}

/** Below this the measured rate is treated as exact (about 1 ms per minute). */
const RATE_TOLERANCE = 20e-6;

/**
 * Place a recording on the song timeline. Samples before `keepFromSongMs` are dropped
 * (the count-in and the wait before playback); `keepToSongMs` trims the end.
 */
export function placeRecording(raw: RawRecording, mapping: RunMapping, keepFromSongMs: number, keepToSongMs = Infinity): PlacedTake {
  const clock = frameClock(raw.stamps, raw.sampleRate, raw.beganAtMs);
  const startMs = songMsAtRecorderMs(clock.t0Ms, mapping);
  const rate = Math.abs(clock.rate / TAKE_RATE - 1) < RATE_TOLERANCE ? TAKE_RATE : clock.rate;
  const audio = rate === TAKE_RATE ? raw.samples : resample(raw.samples, rate, TAKE_RATE);
  const perMs = TAKE_RATE / 1000;
  const from = Math.min(audio.length, Math.max(0, Math.round((keepFromSongMs - startMs) * perMs)));
  const to = Math.max(from, Math.min(audio.length, Math.round((keepToSongMs - startMs) * perMs)));
  return { samples: audio.slice(from, to), startMs: startMs + from / perMs, clock };
}

/** Peak absolute value: a take that never got above this is probably the wrong input. */
export function peak(samples: Float32Array): number {
  let p = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]!);
    if (a > p) p = a;
  }
  return p;
}
