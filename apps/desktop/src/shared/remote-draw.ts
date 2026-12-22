// When to draw bandmates' edits to the open shared song (docs/22#remote-edits).
//
// Drawing a long song takes far longer than receiving an edit to it, and four people typing send
// about eight edits a second. Drawn one by one they queue up and the screen falls further and
// further behind, so at most one drawing for bandmates is under way at a time and the next one
// shows everything that arrived meanwhile. Between two there is a pause as long as the last one
// took, which leaves the editor half the time for the user's own typing. The user's own edits have no
// pause, but on a slow computer they too share a drawing instead of queueing. The song itself is
// always up to date; only the drawing waits.

/** Give up waiting for a drawing to finish after this long (one that failed never reports back). */
const STUCK_MS = 10_000;

export interface Clock {
  now(): number;
  set(fn: () => void, ms: number): unknown;
  clear(timer: unknown): void;
}

const real: Clock = {
  now: () => performance.now(),
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
};

export class RemoteDraw {
  /** Something changed since the last drawing asked for. */
  private waiting = false;
  /** One of the user's own edits is waiting: no pause before the next drawing. */
  private own = false;
  private timer: unknown = null;
  /** When the drawing under way was asked for; null when none is. */
  private started: number | null = null;
  /** No drawing for bandmates before this. */
  private notBefore = 0;

  /**
   * `draw` draws the song as it is now, and calls {@link take} for it.
   * `atLeast`: the shortest time from one drawing to the next (longer while playing, as each one restarts the sound).
   */
  constructor(
    private readonly draw: () => void,
    private readonly atLeast: () => number,
    private readonly clock: Clock = real,
  ) {}

  /** A drawing is under way: another one now would only queue behind it. */
  get busy(): boolean {
    return this.started !== null;
  }

  /** The song changed. `own`: by the user, who sees it as soon as the drawing under way is done. */
  request(own = false): void {
    this.waiting = true;
    this.own ||= own;
    this.schedule();
  }

  /**
   * The song is drawn now, for whatever reason, because of a change from bar `from` on. Returns the
   * bar to draw from: the first one when bandmates' edits, which can be anywhere, were waiting.
   */
  take(from: number): number {
    const first = this.waiting ? 0 : from;
    this.cancel();
    this.started = this.clock.now();
    return first;
  }

  /** A drawing finished, or failed. */
  finished(): void {
    if (this.started === null) return;
    const now = this.clock.now();
    this.notBefore = Math.max(now + Math.min(now - this.started, 2000), this.started + this.atLeast());
    this.started = null;
    this.schedule();
  }

  /** Forget what is waiting: another song opened. */
  cancel(): void {
    this.waiting = this.own = false;
    if (this.timer !== null) this.clock.clear(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    if (!this.waiting) return;
    if (this.timer !== null) this.clock.clear(this.timer);
    this.timer = null;
    const now = this.clock.now();
    const wait = this.started !== null ? this.started + STUCK_MS - now : this.own ? 0 : this.notBefore - now;
    if (wait > 0) this.timer = this.clock.set(() => this.run(), wait);
    else this.run();
  }

  private run(): void {
    this.timer = null;
    if (this.waiting) this.draw();
  }
}
