/** WAV export (docs/16#export): stems aligned to song time 0, and a stereo mixdown. */
import { dryLevel } from '../player/reverb.ts';

export interface Stem {
  /** 1 (take) or 2 (synth) channels, all `frames` long, sample 0 = song time 0. */
  channels: Float32Array[];
  /** Mixer volume applied in the mix (stems themselves are written at unity). */
  volume: number;
  /**
   * Mixer pan −1 (left) … 1 (right) of a mono stem in the mix. Stereo (synth) stems come
   * already panned from the renderer, so this is ignored for them.
   */
  pan?: number;
  /** Reverb send 0–1 (1 = the song's reverb in full). */
  reverb?: number;
}

/** Equal-power gains of a mono signal at `pan` (−1…1); centre is √½ on both sides. */
export function panGains(pan: number): [number, number] {
  const a = ((Math.min(1, Math.max(-1, pan)) + 1) * Math.PI) / 4;
  return [Math.cos(a), Math.sin(a)];
}

/** Peak the mix is scaled down to when the sum would clip: −0.3 dBFS. */
export const MIX_CEILING = Math.pow(10, -0.3 / 20);
/** A take's samples on the song timeline: `frames` long, sample k at song time k / rate. */
export function alignTake(samples: Float32Array, startMs: number, frames: number, rate: number): Float32Array {
  const out = new Float32Array(frames);
  const shift = Math.round((startMs * rate) / 1000);
  const from = Math.max(0, shift);
  const to = Math.min(frames, shift + samples.length);
  if (to > from) out.set(samples.subarray(from - shift, to - shift), from);
  return out;
}

/** Cut or zero-pad to `frames`. */
export function fit(channel: Float32Array, frames: number): Float32Array {
  if (channel.length === frames) return channel;
  const out = new Float32Array(frames);
  out.set(channel.subarray(0, frames));
  return out;
}

/**
 * Stereo mix built one stem at a time, so an export never holds more than one stem next to
 * the mix (a song with many tracks is gigabytes as Float32 otherwise).
 */
/**
 * Adds `wetLevel(amount)` of the reverb of the send signal into `outL`/`outR`
 * (reverb.ts `addReverbOffline` in the app; tests pass their own).
 */
export type ReverbRenderer = (
  sendL: Float32Array,
  sendR: Float32Array,
  outL: Float32Array,
  outR: Float32Array,
  amount: number,
) => Promise<void>;

export class MixAccumulator {
  readonly l: Float32Array;
  readonly r: Float32Array;
  /** What the stems send to the reverb; only kept while the song has reverb. */
  private readonly sendL: Float32Array | null;
  private readonly sendR: Float32Array | null;

  /** `reverb`: the song's reverb amount 0–1, as in playback (reverb.ts). */
  constructor(
    readonly frames: number,
    readonly reverb = 0,
  ) {
    this.l = new Float32Array(frames);
    this.r = new Float32Array(frames);
    this.sendL = reverb > 0 ? new Float32Array(frames) : null;
    this.sendR = reverb > 0 ? new Float32Array(frames) : null;
  }

  add(s: Stem): void {
    const { l, r, frames, sendL, sendR } = this;
    const [a, b] = s.channels;
    if (!a) return;
    const send = sendL && sendR ? Math.min(1, Math.max(0, s.reverb ?? 1)) : 0;
    // Same levels as the live TrackSend: a little less dry the more of it goes to the room.
    const dry = s.volume * dryLevel(this.reverb, send);
    const wet = s.volume * send;
    const [gl, gr] = b ? [1, 1] : panGains(s.pan ?? 0);
    const right = b ?? a;
    for (let i = 0; i < frames; i++) {
      const vl = a[i]! * gl;
      const vr = right[i]! * gr;
      l[i]! += vl * dry;
      r[i]! += vr * dry;
      if (wet) {
        sendL![i]! += vl * wet;
        sendR![i]! += vr * wet;
      }
    }
  }

  /**
   * The mix with its reverb, turned down in place to stay under MIX_CEILING. `gain` is 1 if it
   * didn't need to be. Without a `renderReverb` the reverb is left out.
   */
  async finish(renderReverb?: ReverbRenderer): Promise<{ channels: [Float32Array, Float32Array]; gain: number }> {
    const { l, r, frames } = this;
    if (renderReverb && this.sendL && this.sendR) await renderReverb(this.sendL, this.sendR, l, r, this.reverb);
    let peak = 0;
    for (let i = 0; i < frames; i++) peak = Math.max(peak, Math.abs(l[i]!), Math.abs(r[i]!));
    const gain = peak > MIX_CEILING ? MIX_CEILING / peak : 1;
    if (gain !== 1)
      for (let i = 0; i < frames; i++) {
        l[i]! *= gain;
        r[i]! *= gain;
      }
    return { channels: [l, r], gain };
  }
}

/** Sum stems into stereo. Returns the gain applied to stay under MIX_CEILING (1 if none). */
export function mixdown(stems: readonly Stem[], frames: number): Promise<{ channels: [Float32Array, Float32Array]; gain: number }> {
  const mix = new MixAccumulator(frames);
  for (const s of stems) mix.add(s);
  return mix.finish();
}

/** "01 Lead guitar.wav": numbered in track order so the files sort like the song. */
export function stemFileName(position: number, trackName: string, ext: 'wav' | 'flac' = 'wav'): string {
  const n = String(position + 1).padStart(2, '0');
  const name = trackName.replace(/[<>:"/\\|?*\p{Cc}]/gu, '_').trim() || `Track ${position + 1}`;
  return `${n} ${name}.${ext}`;
}

/** Local date and time for a folder name: "2026-12-09 1530". */
export function exportStamp(d = new Date()): string {
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())}`;
}
