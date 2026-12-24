/**
 * Where the practice event log lives: `stats/<songId>.jsonl` (plus the
 * compacted `stats/<songId>.summary.json`) in the data dir on desktop
 * (platform/tauri.ts), localStorage in the browser build.
 */
import { COMPACT_AT_BYTES, parseStatsSummary, planCompaction, type StatsEvent } from '@fretline/song-core';
import { setItemMakingRoom } from '../settings/settings.ts';

export interface StatsBackend {
  /** Append whole lines (each ends with "\n"). Resolves to the log's size in bytes afterwards. */
  append(songId: string, text: string): Promise<number>;
  /** The whole log, or "" when there is none. */
  read(songId: string): Promise<string>;
  /** `summary.json`, or "" when there is none. */
  readSummary(songId: string): Promise<string>;
  /** Write `summary.json`, then drop the first `dropBytes` bytes of the log (a line start). */
  compact(songId: string, summary: string, dropBytes: number): Promise<void>;
  /** Song id → when it was last practiced (ms), for the library list. */
  lastPracticed?(): Promise<Record<string, number>>;
}

const enc = new TextEncoder();
const dec = new TextDecoder();
const dropHead = (text: string, n: number) => dec.decode(enc.encode(text).slice(n));

export const toLines = (events: StatsEvent[]) => events.map((e) => JSON.stringify(e) + '\n').join('');

export class BrowserStats implements StatsBackend {
  constructor(
    private readonly storage: Storage = localStorage,
    private readonly prefix = 'fretline.stats.',
  ) {}
  async append(songId: string, text: string): Promise<number> {
    const key = this.prefix + songId;
    const log = (this.storage.getItem(key) ?? '') + text;
    setItemMakingRoom(this.storage, key, log);
    return enc.encode(log).length;
  }
  async read(songId: string): Promise<string> {
    return this.storage.getItem(this.prefix + songId) ?? '';
  }
  async readSummary(songId: string): Promise<string> {
    return this.storage.getItem(`${this.prefix}${songId}.summary`) ?? '';
  }
  async compact(songId: string, summary: string, dropBytes: number): Promise<void> {
    setItemMakingRoom(this.storage, `${this.prefix}${songId}.summary`, summary);
    setItemMakingRoom(this.storage, this.prefix + songId, dropHead(await this.read(songId), dropBytes));
  }
  async lastPracticed(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (let i = 0; i < this.storage.length; i++) {
      const key = this.storage.key(i);
      if (!key?.startsWith(this.prefix) || key.endsWith('.summary')) continue;
      const at = lastEventTime(this.storage.getItem(key) ?? '');
      if (at) out[key.slice(this.prefix.length)] = at;
    }
    return out;
  }
}

/** Time of the last complete event line in a log, or 0. */
export function lastEventTime(log: string): number {
  const lines = log.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const t = Date.parse((JSON.parse(lines[i]!) as { t?: string }).t ?? '');
      if (Number.isFinite(t)) return t;
    } catch {
      /* torn or empty line */
    }
  }
  return 0;
}

export class MemoryStats implements StatsBackend {
  readonly logs = new Map<string, string>();
  readonly summaries = new Map<string, string>();
  async append(songId: string, text: string): Promise<number> {
    const log = (this.logs.get(songId) ?? '') + text;
    this.logs.set(songId, log);
    return enc.encode(log).length;
  }
  async read(songId: string): Promise<string> {
    return this.logs.get(songId) ?? '';
  }
  async readSummary(songId: string): Promise<string> {
    return this.summaries.get(songId) ?? '';
  }
  async compact(songId: string, summary: string, dropBytes: number): Promise<void> {
    this.summaries.set(songId, summary);
    this.logs.set(songId, dropHead(this.logs.get(songId) ?? '', dropBytes));
  }
}

export interface StoredStats {
  log: string;
  summary: string;
}

/**
 * Serializes appends per song so lines land in the order they were written,
 * and compacts a log once it passes `compactAt` bytes (docs/08#aggregates-computed-on-demand).
 * Compaction runs in the same queue, so no append lands between reading the
 * log and cutting it.
 */
export class StatsWriter {
  private chain: Promise<void> = Promise.resolve();
  constructor(
    private readonly backend: StatsBackend,
    private readonly compactAt = COMPACT_AT_BYTES,
    private readonly keepBytes?: number,
  ) {}
  write(songId: string, events: StatsEvent[]): void {
    const text = toLines(events);
    this.chain = this.chain
      .then(async () => {
        const size = await this.backend.append(songId, text);
        if (size > this.compactAt) await this.compact(songId);
      })
      .catch((e) => console.error('stats append failed', e));
  }
  private async compact(songId: string): Promise<void> {
    const [log, summary] = await Promise.all([this.backend.read(songId), this.backend.readSummary(songId)]);
    const plan = planCompaction(log, parseStatsSummary(summary), this.keepBytes);
    if (plan) await this.backend.compact(songId, JSON.stringify(plan.summary), plan.dropBytes);
  }
  /** Resolves once everything written so far is stored. */
  flush(): Promise<void> {
    return this.chain;
  }
  /** The log and its summary, read in that order (see platform/tauri.ts). */
  read(songId: string): Promise<StoredStats> {
    return this.flush().then(async () => {
      const log = await this.backend.read(songId);
      return { log, summary: await this.backend.readSummary(songId) };
    });
  }
}
