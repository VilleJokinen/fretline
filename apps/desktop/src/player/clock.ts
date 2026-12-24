/**
 * Smooth per-frame song time, interpolated between alphaTab position events.
 *
 * The audio clock is the master: every position event, seek, loop wrap, speed
 * change and play/pause calls `sync()`. In between, `now()` extrapolates with
 * `performance.now()` scaled by the playback speed.
 *
 * Small backward corrections (< 15 ms) are eased out over ~100 ms so the cursor
 * never visibly steps back; anything larger snaps. See docs/06.
 */

export const EASE_MAX_BEHIND_MS = 15;
export const EASE_DURATION_MS = 100;

export class PlaybackClock {
  private anchorSongMs = 0;
  private anchorPerfMs = 0;
  private speed = 1;
  private playing = false;
  /** Where the music being played began: at the last start, seek or loop wrap. */
  private startedAt = 0;
  /** Remaining visual offset (ms of song time) being eased out after a small back-step. */
  private easeMs = 0;
  private easeStartPerf = 0;

  constructor(private readonly perfNow: () => number = () => performance.now()) {}

  get isPlaying(): boolean {
    return this.playing;
  }

  get playbackSpeed(): number {
    return this.speed;
  }

  /** Song time in ms, as it should be shown this frame (before latency compensation). */
  now(): number {
    const t = this.perfNow();
    return this.raw(t) + this.ease(t);
  }

  /**
   * Song time as it is heard: `latencyMs` behind while playing, when the sound takes that long to come out. Never before
   * the place where the music began, so a start or a loop wrap waits there instead of showing the bar before it.
   */
  heard(latencyMs: number): number {
    const ms = this.now();
    return this.playing ? Math.max(this.startedAt, ms - latencyMs) : ms;
  }

  /**
   * Re-anchor to an authoritative song time from the audio engine.
   * `jump` marks seeks and loop wraps, which always snap.
   */
  sync(songMs: number, jump = false): void {
    const t = this.perfNow();
    const shown = this.raw(t) + this.ease(t);
    const behind = shown - songMs;
    this.anchorSongMs = songMs;
    this.anchorPerfMs = t;
    if (jump) this.startedAt = songMs;
    if (!jump && this.playing && behind > 0 && behind < EASE_MAX_BEHIND_MS) {
      this.easeMs = behind;
      this.easeStartPerf = t;
    } else {
      this.easeMs = 0;
    }
  }

  setSpeed(speed: number): void {
    this.rebase();
    this.speed = speed;
  }

  setPlaying(playing: boolean): void {
    this.rebase();
    if (playing && !this.playing) this.startedAt = this.anchorSongMs;
    this.playing = playing;
  }

  /** Freeze the currently shown value as the new anchor. */
  private rebase(): void {
    const t = this.perfNow();
    this.anchorSongMs = this.raw(t) + this.ease(t);
    this.anchorPerfMs = t;
    this.easeMs = 0;
  }

  private raw(t: number): number {
    if (!this.playing) return this.anchorSongMs;
    return this.anchorSongMs + (t - this.anchorPerfMs) * this.speed;
  }

  private ease(t: number): number {
    if (this.easeMs === 0) return 0;
    const k = (t - this.easeStartPerf) / EASE_DURATION_MS;
    if (k >= 1) {
      this.easeMs = 0;
      return 0;
    }
    return this.easeMs * (1 - k);
  }
}
