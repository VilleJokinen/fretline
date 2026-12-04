// Practice stats aggregation (docs/08-practice-features.md#stats-model). Pure: takes parsed events,
// so the MCP server and the app's stats panel share it.

export interface PassRange {
  section: string;
  fromBar: number;
  toBar: number;
}

export type StatsEvent =
  | { t: string; e: 'session_start'; rev?: number }
  | { t: string; e: 'pass'; range: PassRange; speed?: number; bpm: number; ms?: number; grade?: 'good' | 'bad' | 'ungraded' }
  | { t: string; e: 'speed'; from: number; to: number; reason?: string }
  | { t: string; e: 'session_end'; playedMs: number };

export interface BadHotspot {
  fromBar: number;
  toBar: number;
  badRate: number;
}

export interface SectionStats {
  section: string;
  passes: number;
  /** Good / graded passes; null when nothing was graded. */
  goodRate: number | null;
  /** Highest BPM reached in a run of ≥ 3 consecutive good passes. */
  maxCleanBpm: number | null;
  maxAttemptedBpm: number | null;
  /** maxCleanBpm now versus 7 days before the last event, e.g. "+12 bpm". */
  trend7d: string | null;
  badHotspots: BadHotspot[];
}

export interface PracticeStats {
  totals: { sessions: number; playedMinutes: number; lastPracticed: string | null };
  sections: SectionStats[];
  suggestedFocus: string[];
}

const CLEAN_RUN = 3;
const HOTSPOT_MIN_GRADED = 4;
const HOTSPOT_MIN_BAD_RATE = 0.3;
const DAY_MS = 86_400_000;

/** Parse a `.jsonl` event log, skipping blank, malformed and unknown lines. */
export function parseStatsLog(text: string): StatsEvent[] {
  const out: StatsEvent[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const ev = JSON.parse(line) as StatsEvent;
      if (ev && typeof ev.t === 'string' && typeof ev.e === 'string') out.push(ev);
    } catch {
      // Torn last line from a crash, or garbage: ignore.
    }
  }
  return out;
}

function maxClean(passes: Extract<StatsEvent, { e: 'pass' }>[]): number | null {
  let best: number | null = null;
  const run: number[] = [];
  for (const p of passes) {
    if (p.grade === 'good') {
      run.push(p.bpm);
      if (run.length >= CLEAN_RUN) {
        const clean = Math.min(...run.slice(-CLEAN_RUN));
        best = best === null ? clean : Math.max(best, clean);
      }
    } else if (p.grade === 'bad') {
      run.length = 0;
    }
  }
  return best;
}

export function aggregateStats(events: StatsEvent[], options: { since?: string } = {}): PracticeStats {
  const since = options.since ? Date.parse(options.since) : -Infinity;
  const evs = events.filter((e) => Date.parse(e.t) >= since).sort((a, b) => Date.parse(a.t) - Date.parse(b.t));

  let sessions = 0;
  let playedMs = 0;
  const bySection = new Map<string, Extract<StatsEvent, { e: 'pass' }>[]>();
  for (const e of evs) {
    if (e.e === 'session_start') sessions++;
    else if (e.e === 'session_end' && Number.isFinite(e.playedMs)) playedMs += e.playedMs;
    else if (e.e === 'pass' && e.range && typeof e.range.section === 'string' && Number.isFinite(e.bpm)) {
      const list = bySection.get(e.range.section) ?? [];
      list.push(e);
      bySection.set(e.range.section, list);
    }
  }
  const last = evs.at(-1);
  const lastMs = last ? Date.parse(last.t) : 0;

  const sections: SectionStats[] = [];
  const suggestedFocus: string[] = [];
  for (const [section, passes] of bySection) {
    const graded = passes.filter((p) => p.grade === 'good' || p.grade === 'bad');
    const good = graded.filter((p) => p.grade === 'good').length;
    const clean = maxClean(passes);
    const cleanBefore = maxClean(passes.filter((p) => Date.parse(p.t) < lastMs - 7 * DAY_MS));
    const delta = clean !== null && cleanBefore !== null ? clean - cleanBefore : null;

    const byRange = new Map<string, { fromBar: number; toBar: number; graded: number; bad: number }>();
    for (const p of graded) {
      const key = `${p.range.fromBar}-${p.range.toBar}`;
      const r = byRange.get(key) ?? { fromBar: p.range.fromBar, toBar: p.range.toBar, graded: 0, bad: 0 };
      r.graded++;
      if (p.grade === 'bad') r.bad++;
      byRange.set(key, r);
    }
    const badHotspots = [...byRange.values()]
      .filter((r) => r.graded >= HOTSPOT_MIN_GRADED && r.bad / r.graded >= HOTSPOT_MIN_BAD_RATE)
      .map((r) => ({ fromBar: r.fromBar, toBar: r.toBar, badRate: round2(r.bad / r.graded) }))
      .sort((a, b) => b.badRate - a.badRate)
      .slice(0, 3);

    sections.push({
      section,
      passes: passes.length,
      goodRate: graded.length ? round2(good / graded.length) : null,
      maxCleanBpm: clean,
      maxAttemptedBpm: Math.max(...passes.map((p) => p.bpm)),
      trend7d: delta === null ? null : `${delta >= 0 ? '+' : ''}${delta} bpm`,
      badHotspots,
    });
    for (const h of badHotspots) {
      const bars = h.fromBar === h.toBar ? `bar ${h.fromBar}` : `bars ${h.fromBar}-${h.toBar}`;
      suggestedFocus.push(`${section} ${bars}${clean !== null ? ` above ${clean} bpm` : ''}`);
    }
  }
  sections.sort((a, b) => b.passes - a.passes);

  return {
    totals: { sessions, playedMinutes: Math.round(playedMs / 60_000), lastPracticed: last ? last.t.slice(0, 10) : null },
    sections,
    suggestedFocus,
  };
}

const round2 = (x: number) => Math.round(x * 100) / 100;
