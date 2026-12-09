/**
 * Plays active takes in place of tracks' synth parts (docs/16#timing-model).
 *
 * Takes are AudioBufferSourceNodes on the player's own AudioContext, so they
 * share the synth's sample clock and cannot drift from it. Where they start is
 * found from the run's position events with the same AnchorEstimator that
 * placed recordings on the song timeline, so constant biases cancel.
 */
import { AnchorEstimator } from './timing.ts';

export interface TakeVoice {
  /** Mono samples. */
  samples: Float32Array;
  sampleRate: number;
  /** Song time (ms) of samples[0], offset included. */
  startMs: number;
}

/**
 * The first events of a run give a rough anchor (ctx.currentTime moves in audio-callback
 * steps); the sources are re-placed once at these event counts if the median moved by more
 * than EARLY_TOLERANCE_MS, and after that only when it moved by LATE_TOLERANCE_MS (a dropout).
 */
const REANCHOR_AT = new Set([8, 30]);
const SETTLE_EVENTS = 30;
const EARLY_TOLERANCE_MS = 2;
const LATE_TOLERANCE_MS = 15;
/** A position this far from where the run predicts means a seek or loop wrap: new run. */
const JUMP_MS = 80;
const FADE_S = 0.01;
const LEAD_S = 0.02;

interface Playing {
  src: AudioBufferSourceNode;
  gain: GainNode;
}

export class TakePlayer {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private readonly voices = new Map<number, TakeVoice>();
  private readonly buffers = new WeakMap<TakeVoice, AudioBuffer>();
  private readonly gains = new Map<number, number>();
  private readonly trackGains = new Map<number, GainNode>();
  private readonly playing = new Map<number, Playing>();
  private run: AnchorEstimator | null = null;
  private scheduledAnchor = NaN;
  private masterVolume = 1;
  /** Takes are silenced (punch-in recording, speed ≠ 100 %). */
  private silenced = false;

  /** Use `ctx` for playback (the player's context; it can change between plays). */
  setContext(ctx: AudioContext | null): void {
    if (ctx === this.ctx) return;
    this.stopAll(0);
    this.ctx = ctx;
    this.trackGains.clear();
    this.master = null;
    if (!ctx) return;
    this.master = ctx.createGain();
    this.master.gain.value = this.masterVolume;
    // `destination` may be the reverb bus (reverb.ts), so takes get the same reverb as the synth.
    this.master.connect(ctx.destination);
  }

  get context(): AudioContext | null {
    return this.ctx;
  }

  /** Replace the set of active takes (track index → voice). Restarts what is playing. */
  setVoices(voices: Map<number, TakeVoice>): void {
    const same = voices.size === this.voices.size && [...voices].every(([k, v]) => this.voices.get(k) === v);
    if (same) return;
    this.voices.clear();
    for (const [k, v] of voices) this.voices.set(k, v);
    if (this.playing.size || this.run) {
      this.stopAll(FADE_S);
      if (this.run && this.run.count) this.startAll(this.run.anchor);
    }
  }

  get tracks(): number[] {
    return [...this.voices.keys()];
  }

  /** Mixer gain of a track's take (0 when muted). */
  setGain(track: number, gain: number): void {
    this.gains.set(track, gain);
    const g = this.trackGains.get(track);
    if (g && this.ctx) g.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.01);
  }

  setMasterVolume(v: number): void {
    this.masterVolume = v;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.01);
  }

  set silent(on: boolean) {
    if (on === this.silenced) return;
    this.silenced = on;
    if (on) this.stopAll(FADE_S);
    else if (this.run?.count) this.startAll(this.run.anchor);
  }

  get silent(): boolean {
    return this.silenced;
  }

  /** Playback started or stopped. A start begins a new run. */
  setPlaying(playing: boolean): void {
    this.stopAll(playing ? 0 : 0.005);
    this.run = playing ? new AnchorEstimator(1) : null;
    this.scheduledAnchor = NaN;
  }

  /**
   * A position event at song time `songMs`. Ignore events while counting in (the song
   * position doesn't move) and at speeds other than 100 %.
   */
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
    if (this.silenced || !this.voices.size) return;
    const anchor = this.run.anchor;
    const n = this.run.count;
    const moved = Math.abs(anchor - this.scheduledAnchor);
    const restart =
      !this.playing.size || (REANCHOR_AT.has(n) && moved > EARLY_TOLERANCE_MS) || (n > SETTLE_EVENTS && moved > LATE_TOLERANCE_MS);
    if (restart) {
      this.stopAll(FADE_S);
      this.startAll(anchor);
    }
  }

  private buffer(v: TakeVoice): AudioBuffer | null {
    const ctx = this.ctx;
    if (!ctx || !v.samples.length) return null;
    let b = this.buffers.get(v);
    if (!b) {
      b = ctx.createBuffer(1, v.samples.length, v.sampleRate);
      b.copyToChannel(v.samples as Float32Array<ArrayBuffer>, 0);
      this.buffers.set(v, b);
    }
    return b;
  }

  private trackGain(track: number): GainNode | null {
    const ctx = this.ctx;
    if (!ctx || !this.master) return null;
    let g = this.trackGains.get(track);
    if (!g) {
      g = ctx.createGain();
      g.gain.value = this.gains.get(track) ?? 1;
      g.connect(this.master);
      this.trackGains.set(track, g);
    }
    return g;
  }

  private startAll(anchor: number): void {
    const ctx = this.ctx;
    if (!ctx || this.silenced || !Number.isFinite(anchor)) return;
    this.scheduledAnchor = anchor;
    const when = ctx.currentTime + LEAD_S;
    const songAtWhen = when * 1000 - anchor;
    for (const [track, v] of this.voices) {
      const buf = this.buffer(v);
      const out = this.trackGain(track);
      if (!buf || !out) continue;
      const offset = (songAtWhen - v.startMs) / 1000;
      if (offset >= buf.duration) continue;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, when);
      gain.gain.linearRampToValueAtTime(1, when + FADE_S);
      src.connect(gain).connect(out);
      if (offset >= 0) src.start(when, offset);
      else src.start(when - offset, 0);
      this.playing.set(track, { src, gain });
    }
  }

  private stopAll(fadeS: number): void {
    const ctx = this.ctx;
    for (const { src, gain } of this.playing.values()) {
      try {
        if (ctx && fadeS > 0) {
          const t = ctx.currentTime;
          gain.gain.cancelScheduledValues(t);
          gain.gain.setValueAtTime(gain.gain.value, t);
          gain.gain.linearRampToValueAtTime(0, t + fadeS);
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
    this.stopAll(0);
    this.master?.disconnect();
    this.ctx = null;
  }
}
