import { aggregateStats, goalProgress, parseStatsLog, parseStatsSummary, type GoalProgress, type PracticeStats } from '@fretline/song-core';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Library } from './library.ts';
import { inside, songDir, ULID_RE } from './paths.ts';

export interface SongStats extends PracticeStats {
  song: { id: string; title: string };
  /** Progress towards the song's target BPM (docs/08#practice-goals), when it has one. */
  goal?: GoalProgress;
}

const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : null);

/** The user's target (app-written `view.json`), then the song's `meta.practice.targetTempo`. */
async function goalTargets(lib: Library, id: string): Promise<{ userBpm: number | null; songBpm: number | null }> {
  const read = (f: string) =>
    readFile(inside(lib.root, 'library', id, f), 'utf8')
      .then((t) => JSON.parse(t) as Record<string, unknown>)
      .catch(() => undefined);
  const [view, song] = await Promise.all([read('view.json'), read('song.json')]);
  const meta = song?.meta as { practice?: { targetTempo?: unknown } } | undefined;
  return { userBpm: num(view?.goalBpm), songBpm: num(meta?.practice?.targetTempo) };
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
  const goal = goalProgress(agg, await goalTargets(lib, id));
  return { song: { id, title }, ...agg, ...(goal ? { goal } : {}) };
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
