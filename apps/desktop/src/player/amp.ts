/**
 * Guitar amp simulation for one track (spike, docs/06#amp-sim). Pre-EQ, a tanh
 * WaveShaper for the drive and a fixed cabinet-style EQ. Same chain as the A/B clips
 * in the sound research: a clean electric preset through this sounds closer to a real
 * distorted guitar than the GM distortion preset.
 */

export interface AmpVoice {
  /** Input gain into the shaper; ~25 is high gain, ~6 is crunch. */
  drive: number;
  /** Output level after the cab, to sit next to the other tracks. */
  level: number;
}

export const AMP_VOICES = { high: { drive: 25, level: 0.25 }, crunch: { drive: 6, level: 0.3 } } satisfies Record<string, AmpVoice>;

function shaperCurve(n = 4096): Float32Array<ArrayBuffer> {
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) c[i] = Math.tanh(((i / (n - 1)) * 2 - 1) * 3) / Math.tanh(3);
  return c;
}

function biquad(ctx: BaseAudioContext, type: BiquadFilterType, freq: number, q: number, gain = 0): BiquadFilterNode {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  f.gain.value = gain;
  return f;
}

/** Builds the chain; connect into `input`, take the sound from `output`. */
export function createAmp(ctx: BaseAudioContext, voice: AmpVoice): { input: AudioNode; output: AudioNode } {
  const nodes: AudioNode[] = [biquad(ctx, 'highpass', 120, 0.7), biquad(ctx, 'peaking', 800, 0.8, 6)];
  const drive = ctx.createGain();
  // The shaper's curve saturates around |x| = 1/3 of its input range: scale so `drive` reads like the clip's tanh(x * drive).
  drive.gain.value = voice.drive / 3;
  const shaper = ctx.createWaveShaper();
  shaper.curve = shaperCurve();
  shaper.oversample = '4x';
  nodes.push(
    drive,
    shaper,
    biquad(ctx, 'highpass', 90, 0.7),
    biquad(ctx, 'peaking', 120, 1, 3),
    biquad(ctx, 'peaking', 400, 1, -3),
    biquad(ctx, 'peaking', 2200, 1.2, 4),
    biquad(ctx, 'lowpass', 4800, 0.9),
    biquad(ctx, 'lowpass', 6000, 0.7),
  );
  const out = ctx.createGain();
  out.gain.value = voice.level;
  nodes.push(out);
  for (let i = 0; i < nodes.length - 1; i++) nodes[i]!.connect(nodes[i + 1]!);
  return { input: nodes[0]!, output: out };
}
