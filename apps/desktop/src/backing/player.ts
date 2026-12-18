/**
 * Plays backing clips with the song (docs/26, B2).
 *
 * Like takes (recording/takePlayer.ts), clips are AudioBufferSourceNodes on the player's own
 * AudioContext, placed from the run's position events with the same AnchorEstimator, so they
 * share the synth's sample clock and cannot drift from it. v1 plays at 100 % speed only.
 */
import { reverbFor } from '../player/reverb.ts';
import { AnchorEstimator } from '../recording/timing.ts';
import { clipGain, clipSpan, fileTimeAt, playedLength, type Clip } from './clips.ts';

export interface ClipVoice {
  clip: Clip;
  buffer: AudioBuffer;
}

// Same re-anchoring rules as the take player (see there).
const REANCHOR_AT = new Set([8, 30]);
const SETTLE_EVENTS = 30;
const EARLY_TOLERANCE_MS = 2;
const LATE_TOLERANCE_MS = 15;
const JUMP_MS = 80;
const FADE_S = 0.01;
const LEAD_S = 0.02;

interface Playing {
  src: AudioBufferSourceNode;
  env: GainNode;
}

interface Chain {
  gain: GainNode;
  pan: StereoPannerNode;
}

/**
 * The fade envelope of a clip from song time `fromMs` on, as [song ms, level] points.
 * Fades in over `fadeMs` from the clip's start and out over `fadeMs` to its end.
 */
export function fadeEnvelope(c: Clip, fromMs: number, songEndMs: number): [number, number][] {
  const { startMs, endMs } = clipSpan(c, songEndMs);
  const fade = Math.min(c.fadeMs, (endMs - startMs) / 2);
  if (fade <= 0) return [];
  const level = (ms: number) => Math.max(0, Math.min(1, (ms - startMs) / fade, (endMs - ms) / fade));
  const at = Math.max(fromMs, startMs);
  const pts: [number, number][] = [[at, level(at)]];
  for (const ms of [startMs + fade, endMs - fade, endMs]) if (ms > at) pts.push([ms, level(ms)]);
  return pts;
}

export class BackingPlayer {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private voices: ClipVoice[] = [];
  private readonly chains = new Map<string, Chain>();
  private readonly playing = new Map<string, Playing>();
  private run: AnchorEstimator | null = null;
  private scheduledAnchor = NaN;
  private masterVolume = 1;
  private silenced = false;
  /** End of the song (ms): repeating clips stop there. */
  songEndMs = Infinity;

  setContext(ctx: AudioContext | null): void {
    if (ctx === this.ctx) return;
    this.stopAll(0);
    for (const c of this.chains.values()) c.pan.disconnect();
    this.chains.clear();
    this.master?.disconnect();
    this.master = null;
    this.ctx = ctx;
    if (!ctx) return;
    // A finished mix: no reverb of ours on top, straight to the output (after the compressor).
    this.master = ctx.createGain();
    this.master.gain.value = this.masterVolume;
    this.master.connect(reverbFor(ctx).direct);
  }

  get context(): AudioContext | null {
    return this.ctx;
  }

  /** Replace the clips that play. A changed clip (offset, trim, …) restarts what is playing. */
  setVoices(voices: ClipVoice[]): void {
    const same =
      voices.length === this.voices.length &&
      voices.every((v, i) => v.clip === this.voices[i]!.clip && v.buffer === this.voices[i]!.buffer);
    if (same) return;
    // Mixer-only changes (volume, pan, gain) don't need a restart.
    const timing = (v: ClipVoice) => [v.clip.id, v.clip.offsetMs, v.clip.trimInMs, v.clip.trimOutMs, v.clip.fadeMs, v.clip.repeat].join();
    const restart =
      voices.length !== this.voices.length ||
      voices.some((v, i) => timing(v) !== timing(this.voices[i]!) || v.buffer !== this.voices[i]!.buffer);
    this.voices = [...voices];
    for (const v of voices) this.applyMix(v.clip);
    if (restart && (this.playing.size || this.run)) {
      this.stopAll(FADE_S);
      if (this.run?.count) this.startAll(this.run.anchor);
    }
  }

  get clipIds(): string[] {
    return this.voices.map((v) => v.clip.id);
  }

  private applyMix(c: Clip): void {
    const ch = this.chains.get(c.id);
    if (!ch || !this.ctx) return;
    ch.gain.gain.setTargetAtTime(clipGain(c), this.ctx.currentTime, 0.01);
    ch.pan.pan.setTargetAtTime(c.pan, this.ctx.currentTime, 0.01);
  }

  setMasterVolume(v: number): void {
    this.masterVolume = v;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.01);
  }

  /** Clips are silenced at speeds other than 100 % (v1 has no time-stretch). */
  set silent(on: boolean) {
    if (on === this.silenced) return;
    this.silenced = on;
    if (on) this.stopAll(FADE_S);
    else if (this.run?.count) this.startAll(this.run.anchor);
  }

  get silent(): boolean {
    return this.silenced;
  }

  setPlaying(playing: boolean): void {
    this.stopAll(playing ? 0 : 0.005);
    this.run = playing ? new AnchorEstimator(1) : null;
    this.scheduledAnchor = NaN;
  }

  /** A position event at song time `songMs` (ignored while counting in). */
  position(songMs: number, isSeek: boolean, countingIn: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.run || countingIn) return;
    const nowMs = ctx.currentTime * 1000;
    if (isSeek || (this.run.count && Math.abs(this.run.songMsAt(nowMs) - songMs) > JUMP_MS)) {
      this.stopAll(isSeek ? 0.005 : FADE_S);
      this.run = new AnchorEstimator(1);
      this.scheduledAnchor = NaN;
      if (isSeek) return;
    }
    this.run.add(songMs, nowMs);
    if (this.silenced || !this.voices.length) return;
    const anchor = this.run.anchor;
    const n = this.run.count;
    const moved = Math.abs(anchor - this.scheduledAnchor);
    const restart =
      !Number.isFinite(this.scheduledAnchor) ||
      (REANCHOR_AT.has(n) && moved > EARLY_TOLERANCE_MS) ||
      (n > SETTLE_EVENTS && moved > LATE_TOLERANCE_MS);
    if (restart) {
      this.stopAll(FADE_S);
      this.startAll(anchor);
    }
  }

  private chain(c: Clip): GainNode | null {
    const ctx = this.ctx;
    if (!ctx || !this.master) return null;
    let ch = this.chains.get(c.id);
    if (!ch) {
      const gain = ctx.createGain();
      gain.gain.value = clipGain(c);
      const pan = ctx.createStereoPanner();
      pan.pan.value = c.pan;
      gain.connect(pan).connect(this.master);
      ch = { gain, pan };
      this.chains.set(c.id, ch);
    }
    return ch.gain;
  }

  private startAll(anchor: number): void {
    const ctx = this.ctx;
    if (!ctx || this.silenced || !Number.isFinite(anchor)) return;
    this.scheduledAnchor = anchor;
    const when = ctx.currentTime + LEAD_S;
    const songAtWhen = when * 1000 - anchor;
    for (const { clip: c, buffer } of this.voices) {
      const { startMs, endMs } = clipSpan(c, this.songEndMs);
      const len = playedLength(c);
      if (songAtWhen >= endMs || len <= 0) continue;
      const out = this.chain(c);
      if (!out) continue;
      const fromMs = Math.max(songAtWhen, startMs, 0);
      if (fromMs >= endMs) continue;
      const startAt = when + (fromMs - songAtWhen) / 1000;
      const fileMs = fileTimeAt(c, fromMs, this.songEndMs);
      if (fileMs === null) continue;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const env = ctx.createGain();
      // Joining a clip midway: a short fade, so it doesn't click.
      const midway = fromMs > startMs;
      env.gain.setValueAtTime(midway ? 0 : 1, startAt);
      if (midway) env.gain.linearRampToValueAtTime(1, startAt + FADE_S);
      const fades = fadeEnvelope(c, fromMs, this.songEndMs);
      if (fades.length) {
        const toTime = (ms: number) => startAt + (ms - fromMs) / 1000;
        env.gain.cancelScheduledValues(startAt);
        env.gain.setValueAtTime(midway ? 0 : fades[0]![1], startAt);
        if (midway) env.gain.linearRampToValueAtTime(fades[0]![1], startAt + FADE_S);
        for (const [ms, v] of fades.slice(1)) env.gain.linearRampToValueAtTime(v, Math.max(toTime(ms), startAt + FADE_S));
      }
      src.connect(env).connect(out);
      const stopAt = startAt + (endMs - fromMs) / 1000;
      if (c.repeat) {
        src.loop = true;
        src.loopStart = c.trimInMs / 1000;
        src.loopEnd = (c.trimInMs + len) / 1000;
        src.start(startAt, fileMs / 1000);
        if (Number.isFinite(stopAt)) src.stop(stopAt);
      } else {
        src.start(startAt, fileMs / 1000, (endMs - fromMs) / 1000);
      }
      this.playing.set(c.id, { src, env });
    }
  }

  private stopAll(fadeS: number): void {
    const ctx = this.ctx;
    for (const { src, env } of this.playing.values()) {
      try {
        if (ctx && fadeS > 0) {
          const t = ctx.currentTime;
          env.gain.cancelScheduledValues(t);
          env.gain.setValueAtTime(env.gain.value, t);
          env.gain.linearRampToValueAtTime(0, t + fadeS);
          src.stop(t + fadeS + 0.005);
        } else {
          src.stop();
        }
      } catch {
        // Already stopped.
      }
    }
    this.playing.clear();
  }

  destroy(): void {
    this.setContext(null);
  }
}
