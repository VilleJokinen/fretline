/**
 * Backing clips in WAV export (docs/26, B5): one stereo stem with every audible clip placed at
 * its offset, trimmed, faded, repeated and mixed at its level and pan, starting at song time 0
 * like the other stems. Rendered offline with Web Audio, which also resamples to the export rate.
 */
import { clipGain, clipSpan, fileTimeAt, playedLength } from './clips.ts';
import { fadeEnvelope, type ClipVoice } from './player.ts';

/**
 * How one clip is scheduled when the song plays from time 0: when it starts (s), where in the
 * file (s), for how long (s; Infinity for repeats up to `songEndMs`), and its loop points.
 */
export interface ClipSchedule {
  whenS: number;
  offsetS: number;
  durationS: number;
  loop: { start: number; end: number } | null;
  stopS: number;
}

export function scheduleFromStart(v: ClipVoice, songEndMs: number): ClipSchedule | null {
  const c = v.clip;
  const { startMs, endMs } = clipSpan(c, songEndMs);
  const len = playedLength(c);
  if (endMs <= 0 || len <= 0) return null;
  // Parts before bar 1 are never played: start at song 0, into the file.
  const fromMs = Math.max(0, startMs);
  const fileMs = fileTimeAt(c, fromMs, songEndMs);
  if (fileMs === null) return null;
  return {
    whenS: fromMs / 1000,
    offsetS: fileMs / 1000,
    durationS: (endMs - fromMs) / 1000,
    loop: c.repeat ? { start: c.trimInMs / 1000, end: (c.trimInMs + len) / 1000 } : null,
    stopS: endMs / 1000,
  };
}

/**
 * Render the clips into a stereo stem `frames` long at `rate`. Null when no clip makes a sound
 * inside it. Needs OfflineAudioContext (the app and the browser build have it).
 */
export async function renderBackingStem(
  voices: ClipVoice[],
  frames: number,
  rate: number,
  songEndMs: number,
): Promise<[Float32Array, Float32Array] | null> {
  const plans = voices.map((v) => ({ v, s: scheduleFromStart(v, songEndMs) })).filter((x) => x.s && x.s.whenS < frames / rate);
  if (!plans.length) return null;
  const ctx = new OfflineAudioContext(2, frames, rate);
  for (const { v, s } of plans) {
    const sch = s!;
    const src = ctx.createBufferSource();
    src.buffer = v.buffer;
    const env = ctx.createGain();
    const fades = fadeEnvelope(v.clip, sch.whenS * 1000, songEndMs);
    if (fades.length) {
      env.gain.setValueAtTime(fades[0]![1], fades[0]![0] / 1000);
      for (const [ms, g] of fades.slice(1)) env.gain.linearRampToValueAtTime(g, ms / 1000);
    }
    const gain = ctx.createGain();
    gain.gain.value = clipGain(v.clip);
    const pan = ctx.createStereoPanner();
    pan.pan.value = v.clip.pan;
    src.connect(env).connect(gain).connect(pan).connect(ctx.destination);
    if (sch.loop) {
      src.loop = true;
      src.loopStart = sch.loop.start;
      src.loopEnd = sch.loop.end;
      src.start(sch.whenS, sch.offsetS);
      src.stop(sch.stopS);
    } else {
      src.start(sch.whenS, sch.offsetS, sch.durationS);
    }
  }
  const out = await ctx.startRendering();
  return [out.getChannelData(0), out.getChannelData(1)];
}
