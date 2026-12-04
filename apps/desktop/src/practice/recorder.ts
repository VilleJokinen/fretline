/**
 * Practice sessions and the pass log (docs/08-practice-features.md#sessions).
 * Pure apart from the injected clock and sink, so it is unit tested without audio.
 *
 * A session starts on the first play of a song and ends after 5 min without
 * playback, on song switch, or on app close. A finished pass is held back
 * until it is graded (G/B), the next pass finishes, or the session ends, so
 * the grade lands in the same log line as the pass.
 */
import type { PassRange, StatsEvent } from '@fretline/song-core';
import type { Grade } from './speedTrainer.ts';

export const IDLE_MS = 5 * 60_000;

export interface PassInfo {
  range: PassRange;
  speed: number;
  bpm: number;
  ms: number;
}

/** A pass that reached the log, with the speed it was played at. */
export interface Finalized {
  grade: Grade;
  speed: number;
}

export type Sink = (songId: string, events: StatsEvent[]) => void;

type PassEvent = Extract<StatsEvent, { e: 'pass' }>;

export class PracticeRecorder {
  private songId: string | null = null;
  private rev: number | undefined;
  private active = false;
  private playedMs = 0;
  private playingSince: number | null = null;
  private lastActivity = 0;
  private pending: PassEvent | null = null;
  /** Passes finished in this session. */
  passes = 0;
  /** Grade of the last finalized pass, for the UI. */
  lastGrade: Grade | null = null;

  constructor(
    private readonly sink: Sink,
    private readonly now: () => number = Date.now,
  ) {}

  get sessionActive(): boolean {
    return this.active;
  }

  /** Time played in the session so far, for the daily goal; it reaches the log at session end. */
  get sessionPlayedMs(): number {
    if (!this.active) return 0;
    return this.playedMs + (this.playingSince !== null ? this.now() - this.playingSince : 0);
  }

  /** A pass is waiting for G/B. */
  get awaitingGrade(): boolean {
    return this.pending !== null;
  }

  /** Switch songs. `id` null means "don't record" (built-in demo songs). */
  openSong(id: string | null, rev?: number): void {
    if (id !== null && id === this.songId) {
      // Reloaded in place (edited outside the app): same session.
      this.rev = rev;
      return;
    }
    this.endSession();
    this.songId = id;
    this.rev = rev;
  }

  setPlaying(playing: boolean): void {
    const t = this.now();
    if (playing) {
      if (!this.songId) return;
      if (!this.active) this.startSession(t);
      if (this.playingSince === null) this.playingSince = t;
    } else if (this.playingSince !== null) {
      this.playedMs += t - this.playingSince;
      this.playingSince = null;
    }
    this.lastActivity = t;
  }

  /** Call periodically: ends the session after IDLE_MS without playback. */
  tick(): void {
    if (this.active && this.playingSince === null && this.now() - this.lastActivity >= IDLE_MS) this.endSession();
  }

  /**
   * A loop pass finished. Returns the passes finalized by this call, oldest
   * first, for the speed trainer. With `holdForGrade` the new pass waits
   * for a grade; without it, it is logged at once as ungraded.
   */
  passFinished(info: PassInfo, holdForGrade: boolean): Finalized[] {
    if (!this.songId || !this.active) return [];
    const done: Finalized[] = [];
    if (this.pending) done.push(this.flushPending('ungraded'));
    const ev: PassEvent = {
      t: new Date(this.now()).toISOString(),
      e: 'pass',
      range: { ...info.range },
      speed: info.speed,
      bpm: info.bpm,
      ms: Math.round(info.ms),
    };
    this.passes++;
    this.lastActivity = this.now();
    if (holdForGrade) {
      this.pending = ev;
    } else {
      this.emit([ev]);
      this.lastGrade = 'ungraded';
      done.push({ grade: 'ungraded', speed: info.speed });
    }
    return done;
  }

  /** Grade the pass that just finished. Returns null when there is none. */
  grade(grade: 'good' | 'bad'): Finalized | null {
    return this.pending ? this.flushPending(grade) : null;
  }

  /** A speed change made by the trainer. */
  speedChanged(from: number, to: number, reason: string): void {
    if (!this.songId || !this.active || from === to) return;
    this.emit([{ t: new Date(this.now()).toISOString(), e: 'speed', from, to, reason }]);
  }

  /** Returns a pass that was still waiting for a grade, if any. */
  endSession(): Finalized | null {
    if (!this.active || !this.songId) return null;
    const flushed = this.pending ? this.flushPending('ungraded') : null;
    const t = this.now();
    if (this.playingSince !== null) {
      this.playedMs += t - this.playingSince;
      this.playingSince = t;
    }
    this.emit([{ t: new Date(t).toISOString(), e: 'session_end', playedMs: Math.round(this.playedMs) }]);
    this.active = false;
    this.playingSince = null;
    this.playedMs = 0;
    this.passes = 0;
    this.lastGrade = null;
    return flushed;
  }

  private startSession(t: number): void {
    this.active = true;
    this.playedMs = 0;
    this.passes = 0;
    this.lastGrade = null;
    const ev: StatsEvent = { t: new Date(t).toISOString(), e: 'session_start' };
    if (this.rev !== undefined) ev.rev = this.rev;
    this.emit([ev]);
  }

  private flushPending(grade: Grade): Finalized {
    const ev = this.pending!;
    this.pending = null;
    if (grade !== 'ungraded') ev.grade = grade;
    this.emit([ev]);
    this.lastGrade = grade;
    return { grade, speed: ev.speed ?? 1 };
  }

  private emit(events: StatsEvent[]): void {
    if (this.songId) this.sink(this.songId, events);
  }
}
