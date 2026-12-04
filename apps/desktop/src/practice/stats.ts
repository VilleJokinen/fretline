/**
 * Where the practice event log lives: `stats/<songId>.jsonl` in the data dir
 * on desktop (platform/tauri.ts), localStorage in the browser build.
 */
import type { StatsEvent } from '@fretline/song-core';

export interface StatsBackend {
  /** Append whole lines (each ends with "\n"). */
  append(songId: string, text: string): Promise<void>;
  /** The whole log, or "" when there is none. */
  read(songId: string): Promise<string>;
}

export const toLines = (events: StatsEvent[]) => events.map((e) => JSON.stringify(e) + '\n').join('');

export class BrowserStats implements StatsBackend {
  constructor(
    private readonly storage: Storage = localStorage,
    private readonly prefix = 'fretline.stats.',
  ) {}
  async append(songId: string, text: string): Promise<void> {
    const key = this.prefix + songId;
    this.storage.setItem(key, (this.storage.getItem(key) ?? '') + text);
  }
  async read(songId: string): Promise<string> {
    return this.storage.getItem(this.prefix + songId) ?? '';
  }
}

export class MemoryStats implements StatsBackend {
  readonly logs = new Map<string, string>();
  async append(songId: string, text: string): Promise<void> {
    this.logs.set(songId, (this.logs.get(songId) ?? '') + text);
  }
  async read(songId: string): Promise<string> {
    return this.logs.get(songId) ?? '';
  }
}

/** Serializes appends per song so lines land in the order they were written. */
export class StatsWriter {
  private chain: Promise<void> = Promise.resolve();
  constructor(private readonly backend: StatsBackend) {}
  write(songId: string, events: StatsEvent[]): void {
    const text = toLines(events);
    this.chain = this.chain.then(() => this.backend.append(songId, text)).catch((e) => console.error('stats append failed', e));
  }
  /** Resolves once everything written so far is stored. */
  flush(): Promise<void> {
    return this.chain;
  }
  read(songId: string): Promise<string> {
    return this.flush().then(() => this.backend.read(songId));
  }
}
