// Time and chance for a band run. `VirtualClock` replaces setTimeout, Date.now, Math.random and
// crypto.getRandomValues, so hours pass in seconds and a seed gives the same run every time.
// `RealClock` is for a run against a real local server: same interface, real time.

export interface Clock {
  now(): number;
  /** Run `fn` after `ms`; returns a cancel function. */
  after(ms: number, fn: () => unknown): () => void;
  /** Run everything due within the next `ms`. */
  run(ms: number): Promise<void>;
  restore(): void;
}

/** A small seeded generator (mulberry32), in [0, 1). */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class VirtualClock implements Clock {
  private t = 1_800_000_000_000;
  private n = 0;
  private queue: { at: number; n: number; fn: () => unknown }[] = [];
  private readonly saved = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    now: Date.now,
    random: Math.random,
    values: crypto.getRandomValues,
  };

  constructor(seed: number) {
    const rand = prng(seed ^ 0x5eed);
    Date.now = () => this.t;
    Math.random = rand;
    crypto.getRandomValues = (<T extends ArrayBufferView>(a: T): T => {
      const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
      for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(rand() * 256);
      return a;
    }) as typeof crypto.getRandomValues;
    globalThis.setTimeout = ((fn: () => unknown, ms = 0) => this.after(ms, fn)) as unknown as typeof setTimeout;
    globalThis.clearTimeout = ((cancel: unknown) => {
      if (typeof cancel === 'function') (cancel as () => void)();
    }) as typeof clearTimeout;
  }

  now(): number {
    return this.t;
  }

  after(ms: number, fn: () => unknown): () => void {
    const e = { at: this.t + Math.max(0, ms), n: ++this.n, fn };
    // A binary heap would be faster; the queue stays short (a few timers per member).
    let lo = 0;
    let hi = this.queue.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const q = this.queue[mid]!;
      if (q.at < e.at || (q.at === e.at && q.n < e.n)) lo = mid + 1;
      else hi = mid;
    }
    this.queue.splice(lo, 0, e);
    return () => {
      const i = this.queue.indexOf(e);
      if (i >= 0) this.queue.splice(i, 1);
    };
  }

  async run(ms: number): Promise<void> {
    const end = this.t + ms;
    while (this.queue.length && this.queue[0]!.at <= end) {
      const e = this.queue.shift()!;
      this.t = e.at;
      await e.fn();
    }
    this.t = end;
  }

  restore(): void {
    globalThis.setTimeout = this.saved.setTimeout;
    globalThis.clearTimeout = this.saved.clearTimeout;
    Date.now = this.saved.now;
    Math.random = this.saved.random;
    crypto.getRandomValues = this.saved.values;
  }
}

export class RealClock implements Clock {
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  now = () => Date.now();
  after(ms: number, fn: () => unknown): () => void {
    const t = setTimeout(() => {
      this.timers.delete(t);
      void fn();
    }, ms);
    this.timers.add(t);
    return () => clearTimeout(t);
  }
  run(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }
  restore(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }
}
