// FLAC for shared takes (ADR-0015): WAV in, FLAC up, the same samples out. take-ts.flac is what
// both this encoder and the desktop app's Rust one write for the shared test signal (flac.rs checks
// its side); the flacenc fixtures are LPC and stereo streams from another encoder.

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeFlac, encodeFlac, flacToWav, isFlac, pcmFromWav, wavFromPcm, wavToFlac, type Pcm } from '../src/recording/flac.ts';
import { decodeWav, encodeWav } from '../src/recording/wav.ts';
import type { RecorderBackend } from '../src/recording/backend.ts';
import { isRefusedAudio, storeTake, takeForUpload, takeFromServer } from '../src/recording/takeCodec.ts';

const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dir, 'fixtures', 'flac', name)));

/** Same as `shared_signal` in src-tauri/src/flac.rs: a triangle wave plus LCG noise, integers only. */
function sharedSignal(n: number, channel: number): Int32Array {
  let x = 1 + channel;
  const out = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    const t = i % 109;
    out[i] = (t < 55 ? t : 109 - t) * 80_000 - 2_000_000 + ((x >>> 8) % 2001) - 1000 + channel * 7;
  }
  return out;
}

const take = (n: number): Pcm => ({ sampleRate: 48_000, bits: 24, channels: [sharedSignal(n, 0)] });

test('the decoders’ refusals are told apart from errors worth another try', () => {
  for (const e of [
    'this take is longer than a take can be',
    'FLAC stream is longer than a take can be',
    'takes are mono or stereo, not 6 channels',
  ])
    expect(isRefusedAudio(e)).toBe(true);
  for (const e of ['Can’t reach the sync server to fetch the take.', 'the FLAC file is cut short']) expect(isRefusedAudio(e)).toBe(false);
});

describe('FLAC takes', () => {
  test('a take WAV comes back byte for byte', () => {
    const samples = Float32Array.from({ length: 48_000 + 321 }, (_, i) => Math.sin(i * 0.031) * 0.6 + Math.sin(i * 0.0017) * 0.2);
    const wav = encodeWav({ sampleRate: 48_000, channels: [samples] });
    const flac = wavToFlac(wav);
    expect(isFlac(flac)).toBe(true);
    expect(flac.length).toBeLessThan(wav.length / 2);
    expect(flacToWav(flac)).toEqual(wav);
  });

  test('noisy, stereo, 16-bit, silent and tiny inputs round-trip', () => {
    const cases: Pcm[] = [
      take(12_000),
      { sampleRate: 44_100, bits: 16, channels: [sharedSignal(9000, 0).map((s) => s >> 8), sharedSignal(9000, 1).map((s) => s >> 8)] },
      { sampleRate: 48_000, bits: 24, channels: [new Int32Array(10_000)] },
      { sampleRate: 48_000, bits: 24, channels: [Int32Array.from([8388607, -8388608, 0])] },
      { sampleRate: 22_222, bits: 24, channels: [Int32Array.from({ length: 4097 }, (_, i) => (i % 2 ? 8388607 : -8388608))] },
      { sampleRate: 48_000, bits: 24, channels: [new Int32Array(0)] },
    ];
    for (const pcm of cases) {
      const back = decodeFlac(encodeFlac(pcm));
      expect(back.sampleRate).toBe(pcm.sampleRate);
      expect(back.bits).toBe(pcm.bits);
      expect(back.channels).toEqual(pcm.channels);
      expect(pcmFromWav(wavFromPcm(pcm))).toEqual(pcm);
    }
  });

  test('LPC and stereo streams from another encoder (flacenc) decode', () => {
    expect(decodeFlac(fixture('take-flacenc.flac')).channels).toEqual([sharedSignal(12_000, 0)]);
    expect(decodeFlac(fixture('stereo-flacenc.flac')).channels).toEqual([sharedSignal(5000, 0), sharedSignal(5000, 1)]);
  });

  test('this encoder writes the bytes the desktop encoder writes', () => {
    expect(encodeFlac(take(12_000))).toEqual(fixture('take-ts.flac'));
  });

  test('damaged or cut-off FLAC is refused', () => {
    const flac = encodeFlac(take(12_000));
    expect(() => decodeFlac(flac.subarray(0, flac.length - 100))).toThrow();
    const bad = flac.slice();
    bad[bad.length - 300]! ^= 0x10;
    expect(() => decodeFlac(bad)).toThrow();
  });

  test('downloads: FLAC becomes WAV, WAV from older versions stays as it is', async () => {
    const wav = wavFromPcm(take(5000));
    expect(await takeFromServer(wavToFlac(wav))).toEqual(wav);
    expect(await takeFromServer(wav)).toBe(wav);
  });

  test('the browser build (no Rust codec) uploads FLAC and stores WAV', async () => {
    const files = new Map<string, Uint8Array>();
    const backend = {
      read: async (_s: string, f: string) => files.get(f) ?? null,
      write: async (_s: string, f: string, b: Uint8Array) => void files.set(f, b),
    } as unknown as RecorderBackend;
    const wav = wavFromPcm(take(9000));
    files.set('a.wav', wav);
    const up = (await takeForUpload(backend, 'song', 'a.wav'))!;
    expect(isFlac(up)).toBe(true);
    expect(await storeTake(backend, 'song', 'b.wav', up)).toEqual(wav);
    expect(files.get('b.wav')).toEqual(wav);
    expect(await takeForUpload(backend, 'song', 'missing.wav')).toBeNull();
    // A float WAV can't be FLAC: it goes up as it is.
    const float = encodeWav({ sampleRate: 48_000, channels: [new Float32Array(100)] }, 'float32');
    files.set('f.wav', float);
    expect(await takeForUpload(backend, 'song', 'f.wav')).toBe(float);
  });
});

if (process.env.WRITE_FLAC_FIXTURES) await Bun.write(join(import.meta.dir, 'fixtures', 'flac', 'take-ts.flac'), encodeFlac(take(12_000)));

test('a damaged length in a FLAC header does not decide how much memory is taken', () => {
  const flac = encodeFlac({ sampleRate: 48000, bits: 16, channels: [new Int32Array(100).fill(7)] });
  flac[21]! |= 0x0f; // the top bits of the 36-bit sample count: about 64 thousand million samples
  expect(() => decodeFlac(flac)).toThrow('cut short');
});

test('a WAV cut off inside its format description is refused with a message', () => {
  const wav = encodeWav({ sampleRate: 48000, channels: [new Float32Array(4)] }).subarray(0, 24);
  expect(() => pcmFromWav(wav)).toThrow('cut short');
  expect(() => decodeWav(wav)).toThrow('cut short');
});
