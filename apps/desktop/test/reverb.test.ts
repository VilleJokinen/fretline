import { describe, expect, test } from 'bun:test';
import { ReverbBus } from '../src/player/reverb.ts';

/** Just enough of Web Audio for the bus's wiring. */
function fakeContext() {
  const node = () => {
    const n = {
      gain: { value: 1 },
      threshold: { value: 0 },
      knee: { value: 0 },
      ratio: { value: 0 },
      attack: { value: 0 },
      release: { value: 0 },
      buffer: null as unknown,
      context: undefined as unknown,
      connect: (to: unknown) => to,
      disconnect: () => {},
    };
    n.context = ctx;
    return n;
  };
  let buffers = 0;
  const ctx = {
    sampleRate: 8000,
    get buffers() {
      return buffers;
    },
    createGain: node,
    createConvolver: node,
    createDynamicsCompressor: node,
    createBuffer(channels: number, length: number) {
      buffers++;
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { getChannelData: (c: number) => data[c]! };
    },
  };
  return ctx;
}

describe('ReverbBus', () => {
  test('makes the impulse response only once the reverb is turned up (it is off at startup)', () => {
    const ctx = fakeContext();
    const bus = new ReverbBus(ctx as unknown as BaseAudioContext, ctx.createGain() as unknown as AudioNode);
    bus.amount = 0;
    expect(ctx.buffers).toBe(0);
    bus.amount = 0.3;
    expect(ctx.buffers).toBe(1);
    bus.amount = 0;
    bus.amount = 0.6;
    expect(ctx.buffers).toBe(1);
  });
});
