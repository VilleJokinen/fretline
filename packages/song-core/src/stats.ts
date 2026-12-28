// Practice stats aggregation (docs/08-practice-features.md#stats-model). Pure: takes parsed events,
// so the MCP server and the app's Progress panel share it.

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

/**
 * Older events rolled up by compaction (`stats/<songId>.summary.json`, docs/09).
 * Counts are kept per UTC day so `since` still works, at day granularity, on
 * compacted history.
 */
export interface StatsSummary {
  v: 1;
  /** `t` of the newest event rolled in. Log lines at or before it are already counted. */
  through: string;
  days: Record<string, DaySummary>;
  sections: Record<string, { clean: CleanMark[]; run: number[] }>;
}

export interface DaySummary {
  sessions: number;
  playedMs: number;
  sections: Record<string, DaySection>;
}

export interface DaySection {
  passes: number;
  good: number;
  bad: number;
  maxBpm: number;
  /** "fromBar-toBar" → [graded, bad]. */
  ranges: Record<string, [number, number]>;
}

/** A clean run raised the section's max clean BPM to `bpm` at time `t`. */
export type CleanMark = [t: string, bpm: number];

type PassEvent = Extract<StatsEvent, { e: 'pass' }>;

const isPass = (e: StatsEvent): e is PassEvent =>
  e.e === 'pass' && !!e.range && typeof e.range.section === 'string' && Number.isFinite(e.bpm);

export const emptySummary = (): StatsSummary => ({ v: 1, through: '', days: {}, sections: {} });

/** Parse `summary.json` text; null when missing or not a summary. */
export function parseStatsSummary(text: string | undefined | null): StatsSummary | null {
  if (!text?.trim()) return null;
  try {
    const s = JSON.parse(text) as StatsSummary;
    if (s && s.v === 1 && typeof s.through === 'string' && isObj(s.days) && isObj(s.sections)) return cleanSummary(s);
  } catch {
    // A torn or foreign file: treat as absent.
  }
  return null;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const count = (x: unknown): number => (isNum(x) && x >= 0 ? x : 0);
const entries = (x: unknown): [string, Record<string, unknown>][] =>
  isObj(x) ? Object.entries(x).filter((e): e is [string, Record<string, unknown>] => isObj(e[1])) : [];
const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);

/**
 * A summary read from disk with every field of the right type: what is damaged in a file is
 * left out or counts as nothing. `Object.fromEntries` keeps names like `__proto__` as names.
 */
function cleanSummary(s: StatsSummary): StatsSummary {
  const days = entries(s.days).map(([day, d]): [string, DaySummary] => {
    const sections = entries(d.sections).map(([name, v]): [string, DaySection] => {
      const ranges = isObj(v.ranges) ? Object.entries(v.ranges) : [];
      return [
        name,
        {
          passes: count(v.passes),
          good: count(v.good),
          bad: count(v.bad),
          maxBpm: count(v.maxBpm),
          ranges: Object.fromEntries(ranges.map(([k, r]) => [k, [count(list(r)[0]), count(list(r)[1])]])),
        },
      ];
    });
    return [day, { sessions: count(d.sessions), playedMs: count(d.playedMs), sections: Object.fromEntries(sections) }];
  });
  const sections = entries(s.sections).map(([name, v]): [string, { clean: CleanMark[]; run: number[] }] => [
    name,
    {
      clean: list(v.clean).filter((m): m is CleanMark => Array.isArray(m) && typeof m[0] === 'string' && isNum(m[1])),
      run: list(v.run).filter(isNum),
    },
  ]);
  return { v: 1, through: s.through, days: Object.fromEntries(days), sections: Object.fromEntries(sections) };
}

/** `record[key]`, made first if it isn't its own: a section can be called "constructor" or "__proto__". */
function own<T>(record: Record<string, T>, key: string, make: () => T): T {
  if (!Object.hasOwn(record, key))
    Object.defineProperty(record, key, { value: make(), writable: true, enumerable: true, configurable: true });
  return record[key]!;
}

const byTime = (a: StatsEvent, b: StatsEvent) => Date.parse(a.t) - Date.parse(b.t);

/**
 * Fold events (any order) into a copy of `base`. This is both how compaction
 * builds `summary.json` and how aggregation counts the live log, so the two
 * can't drift apart.
 */
export function foldStats(base: StatsSummary, events: StatsEvent[]): StatsSummary {
  const out: StatsSummary = structuredClone(base);
  const best = new Map<string, number>();
  for (const [name, s] of Object.entries(out.sections)) {
    for (const [, bpm] of s.clean) best.set(name, Math.max(best.get(name) ?? -Infinity, bpm));
  }
  const dayOf = (t: string) => own(out.days, t.slice(0, 10), () => ({ sessions: 0, playedMs: 0, sections: {} }));

  for (const e of [...events].sort(byTime)) {
    if (!out.through || Date.parse(e.t) > Date.parse(out.through)) out.through = e.t;
    if (e.e === 'session_start') dayOf(e.t).sessions++;
    else if (e.e === 'session_end' && Number.isFinite(e.playedMs)) dayOf(e.t).playedMs += e.playedMs;
    else if (isPass(e)) {
      const name = e.range.section;
      const day = own(dayOf(e.t).sections, name, () => ({ passes: 0, good: 0, bad: 0, maxBpm: e.bpm, ranges: {} }));
      day.passes++;
      day.maxBpm = Math.max(day.maxBpm, e.bpm);
      const sec = own(out.sections, name, () => ({ clean: [], run: [] }));
      if (e.grade === 'good' || e.grade === 'bad') {
        const key = `${e.range.fromBar}-${e.range.toBar}`;
        const r = own<[number, number]>(day.ranges, key, () => [0, 0]);
        r[0]++;
        if (e.grade === 'bad') r[1]++;
      }
      if (e.grade === 'good') {
        day.good++;
        sec.run = [...sec.run, e.bpm].slice(-CLEAN_RUN);
        if (sec.run.length === CLEAN_RUN) {
          const clean = Math.min(...sec.run);
          if (clean > (best.get(name) ?? -Infinity)) {
            best.set(name, clean);
            sec.clean.push([e.t, clean]);
          }
        }
        sec.run = sec.run.slice(1 - CLEAN_RUN);
      } else if (e.grade === 'bad') {
        day.bad++;
        sec.run = [];
      }
    }
  }
  return out;
}

/** The part of a summary from `since` on: whole days, clean marks by time, no open runs. */
function summarySince(s: StatsSummary, since: string): StatsSummary {
  const sinceMs = Date.parse(since);
  const day = new Date(sinceMs).toISOString().slice(0, 10);
  const out: StatsSummary = { v: 1, through: Date.parse(s.through) >= sinceMs ? s.through : '', days: {}, sections: {} };
  for (const [d, v] of Object.entries(s.days)) if (d >= day) out.days[d] = v;
  for (const [name, v] of Object.entries(s.sections)) {
    own(out.sections, name, () => ({ clean: v.clean.filter(([t]) => Date.parse(t) >= sinceMs), run: [] }));
  }
  return out;
}

export interface AggregateOptions {
  /** ISO date or time; only practice from then on. */
  since?: string;
  /** Compacted older events; log events at or before `summary.through` are skipped as already counted. */
  summary?: StatsSummary | null;
}

export function aggregateStats(events: StatsEvent[], options: AggregateOptions = {}): PracticeStats {
  const since = options.since ? Date.parse(options.since) : -Infinity;
  const through = options.summary?.through ? Date.parse(options.summary.through) : -Infinity;
  let base = options.summary ?? emptySummary();
  if (options.summary && options.since) base = summarySince(options.summary, options.since);
  const s = foldStats(
    base,
    events.filter((e) => {
      const t = Date.parse(e.t);
      return t >= since && t > through;
    }),
  );

  let sessions = 0;
  let playedMs = 0;
  const bySection = new Map<
    string,
    { passes: number; good: number; graded: number; maxBpm: number; ranges: Map<string, [number, number]> }
  >();
  for (const day of Object.keys(s.days).sort()) {
    const d = s.days[day]!;
    sessions += d.sessions;
    playedMs += d.playedMs;
    for (const [name, v] of Object.entries(d.sections)) {
      const acc = bySection.get(name) ?? { passes: 0, good: 0, graded: 0, maxBpm: -Infinity, ranges: new Map() };
      acc.passes += v.passes;
      acc.good += v.good;
      acc.graded += v.good + v.bad;
      acc.maxBpm = Math.max(acc.maxBpm, v.maxBpm);
      for (const [k, [g, b]] of Object.entries(v.ranges)) {
        const r = acc.ranges.get(k) ?? [0, 0];
        acc.ranges.set(k, [r[0] + g, r[1] + b]);
      }
      bySection.set(name, acc);
    }
  }
  const lastMs = s.through ? Date.parse(s.through) : 0;

  const sections: SectionStats[] = [];
  const suggestedFocus: string[] = [];
  for (const [section, acc] of bySection) {
    const marks = s.sections[section]?.clean ?? [];
    const maxOf = (ms: CleanMark[]) => (ms.length ? Math.max(...ms.map(([, b]) => b)) : null);
    const clean = maxOf(marks);
    const cleanBefore = maxOf(marks.filter(([t]) => Date.parse(t) < lastMs - 7 * DAY_MS));
    const delta = clean !== null && cleanBefore !== null ? clean - cleanBefore : null;

    const badHotspots = [...acc.ranges]
      .map(([k, [graded, bad]]) => {
        const [fromBar, toBar] = k.split('-').map(Number) as [number, number];
        return { fromBar, toBar, graded, bad };
      })
      .filter((r) => r.graded >= HOTSPOT_MIN_GRADED && r.bad / r.graded >= HOTSPOT_MIN_BAD_RATE)
      .map((r) => ({ fromBar: r.fromBar, toBar: r.toBar, badRate: round2(r.bad / r.graded) }))
      .sort((a, b) => b.badRate - a.badRate)
      .slice(0, 3);

    sections.push({
      section,
      passes: acc.passes,
      goodRate: acc.graded ? round2(acc.good / acc.graded) : null,
      maxCleanBpm: clean,
      maxAttemptedBpm: acc.maxBpm,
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
    totals: { sessions, playedMinutes: Math.round(playedMs / 60_000), lastPracticed: s.through ? s.through.slice(0, 10) : null },
    sections,
    suggestedFocus,
  };
}

/** The bars to practise next. */
export interface PracticeFocus {
  /** The part as the log names it (`SectionStats.section`): a section id for Song JSON, a name for other files. */
  part: string;
  /** 1-based bars inside the part, both included. */
  firstBar: number;
  lastBar: number;
  /** The part's `maxCleanBpm`: null while it has no clean run at any speed. */
  cleanBpm: number | null;
}

/**
 * `suggestedFocus` as data, and only one: the worst bars of the part that is furthest behind (no clean
 * run yet, then the slowest clean run). Null when there is nothing to suggest. Not a field of
 * `PracticeStats`, because `get_practice_stats` passes all of that on.
 */
export function practiceFocus(stats: Pick<PracticeStats, 'sections'>): PracticeFocus | null {
  const [first] = stats.sections
    .filter((s) => s.badHotspots.length)
    .sort((a, b) => (a.maxCleanBpm ?? 0) - (b.maxCleanBpm ?? 0) || b.badHotspots[0]!.badRate - a.badHotspots[0]!.badRate);
  if (!first) return null;
  const { fromBar, toBar } = first.badHotspots[0]!;
  return { part: first.section, firstBar: fromBar, lastBar: toBar, cleanBpm: first.maxCleanBpm };
}

// ── Compaction (docs/08#aggregates-computed-on-demand) ─────────────────

/** Compact a log once it is bigger than this. */
export const COMPACT_AT_BYTES = 5 * 1024 * 1024;
/** Keep about this much of the newest log as raw events. */
export const COMPACT_KEEP_BYTES = 1024 * 1024;

export interface CompactionPlan {
  /** The new `summary.json`. */
  summary: StatsSummary;
  /** Drop this many leading bytes of the log; always the start of a line. */
  dropBytes: number;
}

/**
 * Roll the oldest part of a log into the summary, keeping roughly the newest
 * `keepBytes`. Only cuts where every kept event is newer than every rolled-up
 * one, so `summary.through` cleanly splits the two and a crash between writing
 * the summary and truncating the log can't double-count. Null when there is
 * nothing to cut.
 */
export function planCompaction(log: string, previous: StatsSummary | null, keepBytes = COMPACT_KEEP_BYTES): CompactionPlan | null {
  const enc = new TextEncoder();
  const lines: { start: number; t: number; ev: StatsEvent | null }[] = [];
  let offset = 0;
  const parts = log.split('\n');
  // The last part is either "" (log ends with a newline) or a torn line: always kept.
  for (let i = 0; i < parts.length - 1; i++) {
    const ev = parseStatsLog(parts[i]!)[0] ?? null;
    lines.push({ start: offset, t: ev ? Date.parse(ev.t) : NaN, ev });
    offset += enc.encode(parts[i]!).length + 1;
  }
  const total = offset + enc.encode(parts.at(-1)!).length;
  const prevThrough = previous?.through ? Date.parse(previous.through) : -Infinity;

  // headMax[n]: newest event among the first n lines; tailMin[n]: oldest from line n on.
  const headMax = [prevThrough];
  for (const l of lines) headMax.push(Number.isFinite(l.t) ? Math.max(headMax.at(-1)!, l.t) : headMax.at(-1)!);
  const tailMin = new Array<number>(lines.length + 1).fill(Infinity);
  // Lines already in `previous` (left over from a crash mid-compaction) don't constrain the cut.
  for (let i = lines.length - 1; i >= 0; i--) {
    const t = lines[i]!.t;
    tailMin[i] = Number.isFinite(t) && t > prevThrough ? Math.min(tailMin[i + 1]!, t) : tailMin[i + 1]!;
  }
  let cut = lines.findIndex((l) => l.start >= total - keepBytes);
  if (cut < 0) cut = lines.length;
  while (cut > 0 && headMax[cut]! >= tailMin[cut]!) cut--;
  if (cut === 0) return null;

  const head = lines.slice(0, cut).flatMap((l) => (l.ev && l.t > prevThrough ? [l.ev] : []));
  const summary = foldStats(previous ?? emptySummary(), head);
  return { summary, dropBytes: lines[cut]?.start ?? offset };
}

const round2 = (x: number) => Math.round(x * 100) / 100;
