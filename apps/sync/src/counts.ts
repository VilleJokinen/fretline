// Weekly totals for the operator (docs/35): how many bands are active, songs edited together and
// takes shared. Nothing is collected or stored for this: each room works its numbers out from the
// edit log and take list it already keeps, the Worker adds them up, and only the totals leave it.
// Read with `POST /api/admin/counts` (src/admin/admin.ts).

import type { Db, Stmt } from './accounts/db.ts';
import { ROOM_SCHEMA } from './accounts/rooms.ts';
import type { Sql } from './room.ts';

const DAY = 86_400_000;
export const WEEK = 7 * DAY;
/** 1970-01-01 was a Thursday; weeks start on Monday, 00:00 UTC. */
const FIRST_MONDAY = 4 * DAY;

/**
 * Rooms asked in one call. A Worker may make 1,000 calls to its own services per request; past
 * this the newest rooms are counted and the answer says it is partial.
 */
export const MAX_ROOMS = 500;
const AT_ONCE = 20;

export const weekStart = (t: number): number => Math.floor((t - FIRST_MONDAY) / WEEK) * WEEK + FIRST_MONDAY;

/** One room, one week. Numbers only: no ids, names or titles leave the room. */
export interface RoomWeek {
  /** Batches of edits. */
  edits: number;
  /** Songs that two or more members edited. */
  together: number;
  /** Takes recorded in the week that are still there. */
  takes: number;
}

/** What one room did in each of `weeks` weeks from `from` (a Monday), oldest first. */
export function roomWeeks(sql: Sql, from: number, weeks: number): RoomWeek[] {
  const out = Array.from({ length: weeks }, (): RoomWeek => ({ edits: 0, together: 0, takes: 0 }));
  const to = from + weeks * WEEK;
  const week = `CAST((at - ${from}) / ${WEEK} AS INTEGER)`;
  for (const r of sql.exec(
    `SELECT ${week} AS w, COUNT(*) AS n, COUNT(DISTINCT json_extract(author, '$.user')) AS people
     FROM log WHERE at >= ? AND at < ? GROUP BY w, song`,
    from,
    to,
  )) {
    const o = out[Number(r.w)]!;
    o.edits += Number(r.n);
    if (Number(r.people) >= 2) o.together++;
  }
  for (const r of sql.exec(`SELECT ${week} AS w, COUNT(*) AS n FROM takes WHERE at >= ? AND at < ? GROUP BY w`, from, to))
    out[Number(r.w)]!.takes = Number(r.n);
  return out;
}

export interface WeekCounts {
  /** The week's Monday, `YYYY-MM-DD` (UTC). */
  week: string;
  /** Bands (one owner's rooms) with an edit or a new take. */
  bands: number;
  /** Rooms with an edit or a new take. */
  rooms: number;
  songsEditedTogether: number;
  takesShared: number;
}

export interface Counts {
  /** Newest first; the first is the current week, so far. */
  weeks: WeekCounts[];
  /** Rooms that didn't answer. Above 0, the totals are too low. */
  failed: number;
  /** More rooms than one call counts: only the newest are in the totals. */
  partial: boolean;
}

/** How many weeks to show: whole weeks the kept history still covers. */
export function weeksToCount(asked: unknown, historyMs: number): number {
  const n = typeof asked === 'number' && Number.isInteger(asked) && asked >= 1 ? asked : 8;
  return Math.max(1, Math.min(n, 52, Math.floor(historyMs / WEEK)));
}

/** Add up every room in the accounts index. `ask` runs `roomWeeks` inside one room. */
export async function countWeeks(
  db: Db,
  ask: (room: string, from: number, weeks: number) => Promise<RoomWeek[]>,
  weeks: number,
  now = Date.now(),
): Promise<Counts> {
  const from = weekStart(now) - (weeks - 1) * WEEK;
  await db.batch(ROOM_SCHEMA.map((q): Stmt => [q]));
  const rows = await db.all('SELECT id, owner FROM rooms ORDER BY created DESC, id LIMIT ?', MAX_ROOMS + 1);
  const rooms = rows.slice(0, MAX_ROOMS);
  const totals = Array.from({ length: weeks }, () => ({ bands: new Set<string>(), rooms: 0, together: 0, takes: 0 }));
  let failed = 0;
  for (let i = 0; i < rooms.length; i += AT_ONCE)
    await Promise.all(
      rooms.slice(i, i + AT_ONCE).map(async (r) => {
        const id = r.id as string;
        const got = await ask(id, from, weeks).catch(() => null);
        if (!got) return void failed++;
        got.forEach((w, k) => {
          const t = totals[k]!;
          t.together += w.together;
          t.takes += w.takes;
          if (!w.edits && !w.takes) return;
          t.rooms++;
          // A band is its owner's rooms (docs/29); a room from before accounts is a band of its own.
          t.bands.add((r.owner as string | null) ?? `room ${id}`);
        });
      }),
    );
  return {
    weeks: totals
      .map((t, k) => ({
        week: new Date(from + k * WEEK).toISOString().slice(0, 10),
        bands: t.bands.size,
        rooms: t.rooms,
        songsEditedTogether: t.together,
        takesShared: t.takes,
      }))
      .reverse(),
    failed,
    partial: rows.length > MAX_ROOMS,
  };
}
