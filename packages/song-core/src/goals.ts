// Practice goals (docs/08-practice-features.md#practice-goals): a target BPM per
// song and a daily minutes goal with a streak. Pure, shared by the app and the MCP server.
import { type PracticeStats, type StatsEvent, type StatsSummary } from './stats.ts';

export interface SectionGoal {
  section: string;
  cleanBpm: number;
  /** cleanBpm / targetBpm, capped at 1. */
  progress: number;
}

export interface GoalProgress {
  targetBpm: number;
  /** `user`: set in the app; `song`: the song's `meta.practice.targetTempo`. */
  source: 'user' | 'song';
  /** The slowest section with a clean run, or null before any. */
  cleanBpm: number | null;
  progress: number;
  /** Every section with a clean run, slowest first. */
  sections: SectionGoal[];
}

const round2 = (x: number) => Math.round(x * 100) / 100;

/**
 * Progress towards a song's target BPM: `maxCleanBpm / targetBpm`, taken from
 * the slowest section with a clean run, since the song is only as fast as its
 * hardest part. Null without a target.
 */
export function goalProgress(stats: PracticeStats, target: { userBpm?: number | null; songBpm?: number | null }): GoalProgress | null {
  const user = target.userBpm && target.userBpm > 0 ? target.userBpm : null;
  const song = target.songBpm && target.songBpm > 0 ? target.songBpm : null;
  const targetBpm = user ?? song;
  if (targetBpm === null) return null;
  const sections = stats.sections
    .filter((s): s is typeof s & { maxCleanBpm: number } => s.maxCleanBpm !== null)
    .map((s) => ({ section: s.section, cleanBpm: s.maxCleanBpm, progress: round2(Math.min(1, s.maxCleanBpm / targetBpm)) }))
    .sort((a, b) => a.cleanBpm - b.cleanBpm);
  const slowest = sections[0];
  return {
    targetBpm,
    source: user !== null ? 'user' : 'song',
    cleanBpm: slowest?.cleanBpm ?? null,
    progress: slowest?.progress ?? 0,
    sections,
  };
}

/** `YYYY-MM-DD` in the machine's local time zone. */
export const localDay = (t: string | number | Date): string => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Played milliseconds per day, from `session_end` events (a session counts on
 * the day it ended). Raw events use `dayOf` (local days in the app); compacted
 * history only has UTC days, which are used as they are.
 */
export function playedByDay(
  events: StatsEvent[],
  summary: StatsSummary | null,
  dayOf: (t: string) => string = localDay,
): Map<string, number> {
  const out = new Map<string, number>();
  const add = (day: string, ms: number) => out.set(day, (out.get(day) ?? 0) + ms);
  if (summary) for (const [day, d] of Object.entries(summary.days)) if (d.playedMs > 0) add(day, d.playedMs);
  const through = summary?.through ? Date.parse(summary.through) : -Infinity;
  for (const e of events) {
    if (e.e === 'session_end' && Number.isFinite(e.playedMs) && Date.parse(e.t) > through) add(dayOf(e.t), e.playedMs);
  }
  return out;
}

export interface DailyGoal {
  goalMinutes: number;
  todayMinutes: number;
  /** Days in a row that met the goal, ending today, or yesterday while today isn't met yet. */
  streak: number;
  metToday: boolean;
}

const prevDay = (day: string): string => {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return localDay(new Date(y, m - 1, d - 1, 12));
};

/** Merge several songs' `playedByDay` maps. */
export function sumByDay(maps: Iterable<Map<string, number>>): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of maps) for (const [k, v] of m) out.set(k, (out.get(k) ?? 0) + v);
  return out;
}

/** Whole minutes played on a day; `extraTodayMs` is the session in progress. */
const minutesOn = (byDay: Map<string, number>, day: string, today: string, extraTodayMs: number): number =>
  Math.floor(((byDay.get(day) ?? 0) + (day === today ? extraTodayMs : 0)) / 60_000);

export interface PracticeDay {
  /** `YYYY-MM-DD`, local. */
  day: string;
  minutes: number;
}

/** The last seven days, oldest first; `today` is the last one. Days without practice have 0. */
export function lastWeek(byDay: Map<string, number>, today: string, extraTodayMs = 0): PracticeDay[] {
  const days = [today];
  while (days.length < 7) days.unshift(prevDay(days[0]!));
  return days.map((day) => ({ day, minutes: minutesOn(byDay, day, today, extraTodayMs) }));
}

export function dailyGoal(byDay: Map<string, number>, goalMinutes: number, today: string, extraTodayMs = 0): DailyGoal {
  const minutes = (day: string) => minutesOn(byDay, day, today, extraTodayMs);
  const met = (day: string) => goalMinutes > 0 && minutes(day) >= goalMinutes;
  let streak = 0;
  let day = met(today) ? today : prevDay(today);
  while (met(day)) {
    streak++;
    day = prevDay(day);
  }
  return { goalMinutes, todayMinutes: minutes(today), streak, metToday: met(today) };
}
