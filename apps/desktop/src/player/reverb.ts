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

/** Dry level of a signal sending `send` (0–1) to a reverb of `amount`: a little less dry as the tail grows. */
export const dryLevel = (amount: number, send = 1): number => 1 - 0.25 * amount * send;
/** Level of the convolver's output at `amount`. */
export const wetLevel = (amount: number): number => 0.9 * amount;

export class ReverbBus {
  /** The whole-mix input: everything connected here gets the full reverb (send 1). */
  readonly input: GainNode;
  /** Per-track paths ({@link TrackSend}): straight to the output, unscaled. */
  readonly direct: GainNode;
  /** Per-track paths: into the reverb only. */
  readonly send: GainNode;
  private readonly sends = new Set<TrackSend>();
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
    this.direct = ctx.createGain();
    this.send = ctx.createGain();
    this.dry = ctx.createGain();
    this.wet = ctx.createGain();
    // The impulse response (~70 ms of main-thread work) is made the first time the reverb is turned up:
    // it is off by default, and the bus is installed when the player starts.
    this.convolver = ctx.createConvolver();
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
    this.direct.connect(this.out);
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
    this.dry.gain.value = dryLevel(this.value);
    this.wet.gain.value = wetLevel(this.value);
    const on = this.value > 0;
    if (on && !this.convolver.buffer) this.convolver.buffer = impulseResponse(this.convolver.context);
    if (on && !this.wetConnected) {
      this.input.connect(this.convolver);
      this.send.connect(this.convolver);
    }
    if (!on && this.wetConnected) {
      this.input.disconnect(this.convolver);
      this.send.disconnect(this.convolver);
    }
    this.wetConnected = on;
    for (const s of this.sends) s.update();
  }

  /** A per-track path into this bus; `dry` and `wet` are where it lands (e.g. master gains before the bus). */
  createSend(dry: AudioNode = this.direct, wet: AudioNode = this.send): TrackSend {
    const s = new TrackSend(this, dry, wet);
    this.sends.add(s);
    return s;
  }

  /** @internal */
  forget(s: TrackSend): void {
    this.sends.delete(s);
  }
}

/**
 * One track's way into the reverb (only where tracks reach Web Audio apart: takes and the
 * SpessaSynth engine's channels). `amount` 1 is what {@link ReverbBus.input} gives everything.
 */
export class TrackSend {
  readonly input: GainNode;
  private readonly dryGain: GainNode;
  private readonly sendGain: GainNode;
  private value = 1;

  constructor(
    private readonly bus: ReverbBus,
    dry: AudioNode,
    wet: AudioNode,
  ) {
    const ctx = bus.input.context;
    this.input = ctx.createGain();
    this.dryGain = ctx.createGain();
    this.sendGain = ctx.createGain();
    this.input.connect(this.dryGain).connect(dry);
    this.input.connect(this.sendGain).connect(wet);
    this.update();
  }

  get amount(): number {
    return this.value;
  }

  /** 0 = dry, 1 = the song's reverb in full. */
  set amount(v: number) {
    this.value = Math.min(1, Math.max(0, v));
    this.update();
  }

  /** @internal Re-reads the bus amount. */
  update(): void {
    this.dryGain.gain.value = dryLevel(this.bus.amount, this.value);
    this.sendGain.gain.value = this.value;
  }

  disconnect(): void {
    this.input.disconnect();
    this.dryGain.disconnect();
    this.sendGain.disconnect();
    this.bus.forget(this);
  }
}

/**
 * Offline reverb for export, the same room as {@link ReverbBus}: convolves the send signal
 * (stereo, `frames` long) in chunks, so a long song never needs one huge render, and adds
 * `wetLevel(amount)` of it into `outL`/`outR`. Needs OfflineAudioContext (browser/webview).
 */
export async function addReverbOffline(
  sendL: Float32Array,
  sendR: Float32Array,
  outL: Float32Array,
  outR: Float32Array,
  amount: number,
  sampleRate: number,
  chunkSeconds = 30,
): Promise<void> {
  const frames = outL.length;
  if (amount <= 0 || !frames) return;
  const ir = impulseResponse(new OfflineAudioContext(2, 1, sampleRate));
  const chunk = Math.max(1, Math.round(chunkSeconds * sampleRate));
  const level = wetLevel(amount);
  for (let start = 0; start < frames; start += chunk) {
    const n = Math.min(chunk, frames - start);
    let silent = true;
    for (let i = start; i < start + n && silent; i++) if (sendL[i] !== 0 || sendR[i] !== 0) silent = false;
    if (silent) continue;
    // Each chunk rings on for the impulse length past its end (overlap-add).
    const len = Math.min(n + ir.length, frames - start);
    const ctx = new OfflineAudioContext(2, len, sampleRate);
    const buf = ctx.createBuffer(2, n, sampleRate);
    buf.copyToChannel(sendL.subarray(start, start + n) as Float32Array<ArrayBuffer>, 0);
    buf.copyToChannel(sendR.subarray(start, start + n) as Float32Array<ArrayBuffer>, 1);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const conv = ctx.createConvolver();
    conv.buffer = ir;
    src.connect(conv).connect(ctx.destination);
    src.start();
    const out = await ctx.startRendering();
    const l = out.getChannelData(0);
    const r = out.getChannelData(1);
    for (let i = 0; i < len; i++) {
      outL[start + i]! += l[i]! * level;
      outR[start + i]! += r[i]! * level;
    }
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
