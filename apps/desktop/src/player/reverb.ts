/**
 * Whole-mix reverb (docs/06#reverb). alphaSynth has no effects of its own and
 * mixes every track inside one AudioWorklet, so the only place for a reverb is
 * between that node and the speakers. alphaTab connects its node straight to
 * `ctx.destination` (and builds a new node on every play), so the bus shadows
 * `destination` on the context instance: whatever alphaTab connects lands in
 * the bus input, and the bus feeds the real destination.
 *
 * Dry signal passes untouched (no added latency, so the visual latency
 * compensation still holds); the convolver runs only while the amount is > 0.
 */

/** Stereo impulse response: decaying noise, a little darker as it fades. Deterministic. */
export function impulseResponse(ctx: BaseAudioContext, seconds = 2.2, decay = 3.2): AudioBuffer {
  const rate = ctx.sampleRate;
  const len = Math.max(1, Math.round(rate * seconds));
  const buf = ctx.createBuffer(2, len, rate);
  let seed = 0x2545f491;
  const rand = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return ((seed >>> 0) / 0xffffffff) * 2 - 1;
  };
  const preDelay = Math.round(rate * 0.012);
  for (let c = 0; c < 2; c++) {
    const data = buf.getChannelData(c);
    let lp = 0;
    for (let i = preDelay; i < len; i++) {
      const t = (i - preDelay) / (len - preDelay);
      // One-pole low-pass whose cutoff falls over time: high frequencies die first.
      const k = 0.9 - 0.75 * t;
      lp += k * (rand() - lp);
      data[i] = lp * Math.pow(1 - t, decay);
    }
  }
  return buf;
}

export class ReverbBus {
  readonly input: GainNode;
  private readonly dry: GainNode;
  private readonly wet: GainNode;
  private readonly convolver: ConvolverNode;
  private readonly out: GainNode;
  private readonly comp: DynamicsCompressorNode;
  private readonly destination: AudioNode;
  private compOn = false;
  private wetConnected = false;
  private value = 0;

  constructor(ctx: BaseAudioContext, destination: AudioNode) {
    this.input = ctx.createGain();
    this.dry = ctx.createGain();
    this.wet = ctx.createGain();
    this.convolver = ctx.createConvolver();
    this.convolver.buffer = impulseResponse(ctx);
    this.destination = destination;
    this.out = ctx.createGain();
    // Gentle glue: low ratio, soft knee, fast-ish attack so palm-mute chugs keep their punch.
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -18;
    this.comp.knee.value = 12;
    this.comp.ratio.value = 3;
    this.comp.attack.value = 0.02;
    this.comp.release.value = 0.25;
    this.input.connect(this.dry).connect(this.out);
    this.convolver.connect(this.wet).connect(this.out);
    this.out.connect(destination);
  }

  get compressor(): boolean {
    return this.compOn;
  }

  /** Master-bus compressor (evens out loud distorted chords against quiet leads). Off = bypassed. */
  set compressor(on: boolean) {
    if (on === this.compOn) return;
    this.compOn = on;
    this.out.disconnect();
    if (on) this.out.connect(this.comp).connect(this.destination);
    else {
      this.comp.disconnect();
      this.out.connect(this.destination);
    }
  }

  get amount(): number {
    return this.value;
  }

  /** 0 = off, 1 = very wet. */
  set amount(v: number) {
    this.value = Math.min(1, Math.max(0, v));
    // Keep loudness about even: a little less dry as the tail grows.
    this.dry.gain.value = 1 - 0.25 * this.value;
    this.wet.gain.value = 0.9 * this.value;
    const on = this.value > 0;
    if (on && !this.wetConnected) this.input.connect(this.convolver);
    if (!on && this.wetConnected) this.input.disconnect(this.convolver);
    this.wetConnected = on;
  }
}

const buses = new WeakMap<BaseAudioContext, ReverbBus>();

/** The reverb bus of `ctx`, installed on first use. */
export function reverbFor(ctx: BaseAudioContext): ReverbBus {
  let bus = buses.get(ctx);
  if (bus) return bus;
  const destination = ctx.destination;
  bus = new ReverbBus(ctx, destination);
  const input = bus.input;
  // Shadow the prototype getter on this instance only. Already-connected nodes stay put,
  // so callers install the bus before playback starts (AlphaTabPlayer does it on ready and on play).
  Object.defineProperty(ctx, 'destination', { configurable: true, get: () => input });
  buses.set(ctx, bus);
  return bus;
}
