import { aggregateStats, parseStatsLog, parseStatsSummary, type PracticeStats } from '@fretline/song-core';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Library } from './library.ts';
import { inside, songDir, ULID_RE } from './paths.ts';

export interface SongStats extends PracticeStats {
  song: { id: string; title: string };
}

async function statsFor(lib: Library, id: string, since?: string): Promise<SongStats | undefined> {
  songDir(lib.root, id); // validates the id
  // Log first, then summary: the app writes the summary before cutting the log,
  // so this order never misses events (and aggregateStats skips any it holds twice).
  const text = await readFile(inside(lib.root, 'stats', `${id}.jsonl`), 'utf8').catch(() => undefined);
  const summaryText = await readFile(inside(lib.root, 'stats', `${id}.summary.json`), 'utf8').catch(() => undefined);
  if (text === undefined && summaryText === undefined) return undefined;
  const summary = parseStatsSummary(summaryText);
  const agg = aggregateStats(parseStatsLog(text ?? ''), since ? { since, summary } : { summary });
  const title = (await lib.summary(id).catch(() => undefined))?.title ?? '(deleted song)';
  return { song: { id, title }, ...agg };
}

/** Per-song aggregates, most recently practised first. */
export async function practiceStats(lib: Library, opts: { id?: string; since?: string; limit?: number }): Promise<SongStats[]> {
  if (opts.id) {
    const s = await statsFor(lib, opts.id, opts.since);
    return s ? [s] : [];
  }
  const ids = (await readdir(join(lib.root, 'stats')).catch(() => [] as string[]))
    .map((n) => /^(.+)\.jsonl$/.exec(n)?.[1])
    .filter((id): id is string => !!id && ULID_RE.test(id));
  const all = (await Promise.all(ids.map((id) => statsFor(lib, id, opts.since)))).filter(
    (s): s is SongStats => !!s && s.totals.lastPracticed !== null,
  );
  all.sort((a, b) => (b.totals.lastPracticed ?? '').localeCompare(a.totals.lastPracticed ?? ''));
  return all.slice(0, opts.limit ?? 10);
}
