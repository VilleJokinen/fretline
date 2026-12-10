import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { webActivations } from '../src/recording/webActivations.ts';

const MODEL = readFileSync(join(import.meta.dir, '../src-tauri/models/basic-pitch/nmp.onnx'));
const BINS = 88;
const HOP = 256;

/** Same signal as the Rust test in transcribe.rs. */
function pluck(out: Float32Array, start: number, hz: number) {
  for (let i = 0; i < Math.min(22_050, out.length - start); i++) {
    const t = i / 22_050;
    const env = Math.exp(-t * 3) * (1 - Math.exp(-t * 400));
    let s = 0;
    for (let k = 1; k < 6; k++) s += Math.sin(2 * Math.PI * hz * k * t) / k;
    out[start + i]! += 0.3 * env * s;
  }
}

test('finds plucked notes across windows', async () => {
  const audio = new Float32Array(22_050 * 5);
  const notes: [number, number, number][] = [
    [0.5, 110, 45],
    [1.9, 164.81, 52],
    [3.5, 220, 57],
  ];
  for (const [at, hz] of notes) pluck(audio, Math.floor(at * 22_050), hz);
  const { frames, note, onset } = await webActivations(audio, { model: new Uint8Array(MODEL) });
  expect(frames).toBe(Math.floor(audio.length / HOP));
  for (const [at, , midi] of notes) {
    const f = Math.floor((at * 22_050) / HOP);
    const k = midi - 21;
    let peak = 0;
    for (let t = f - 3; t < f + 4; t++) peak = Math.max(peak, onset[t * BINS + k]!);
    expect(peak).toBeGreaterThan(0.5);
    expect(note[(f + 20) * BINS + k]!).toBeGreaterThan(0.3);
  }
}, 60_000);
