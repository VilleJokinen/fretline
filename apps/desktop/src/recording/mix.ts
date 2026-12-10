/** WAV export (docs/16#export): stems aligned to song time 0, and a stereo mixdown. */

export interface Stem {
  /** 1 (take) or 2 (synth) channels, all `frames` long, sample 0 = song time 0. */
  channels: Float32Array[];
  /** Mixer volume applied in the mix (stems themselves are written at unity). */
  volume: number;
}

/** Peak the mix is scaled down to when the sum would clip: −0.3 dBFS. */
export const MIX_CEILING = Math.pow(10, -0.3 / 20);
/** A mono take sits in the centre of the stereo mix at constant power. */
const CENTER = Math.SQRT1_2;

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
export class MixAccumulator {
  readonly l: Float32Array;
  readonly r: Float32Array;

  constructor(readonly frames: number) {
    this.l = new Float32Array(frames);
    this.r = new Float32Array(frames);
  }

  add(s: Stem): void {
    const { l, r, frames } = this;
    const [a, b] = s.channels;
    if (!a) return;
    if (b) {
      for (let i = 0; i < frames; i++) {
        l[i]! += a[i]! * s.volume;
        r[i]! += b[i]! * s.volume;
      }
    } else {
      const g = s.volume * CENTER;
      for (let i = 0; i < frames; i++) {
        const v = a[i]! * g;
        l[i]! += v;
        r[i]! += v;
      }
    }
  }

  /** The mix, turned down in place to stay under MIX_CEILING. `gain` is 1 if it didn't need to be. */
  finish(): { channels: [Float32Array, Float32Array]; gain: number } {
    const { l, r, frames } = this;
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
export function mixdown(stems: readonly Stem[], frames: number): { channels: [Float32Array, Float32Array]; gain: number } {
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
