// Band activity for the open shared song (docs/22): who changed it, recorded a take or wrote a note
// lately, newest first, from what the app already has (editing sessions from the server's history,
// the takes and notes lists). Also where a bandmate is working, in words.
import { partNameAt, PROFILE_COLORS, writtenIndexesOf, type NoteInfo, type Song, type TakeInfo } from '@fretline/song-core';
import { playedLabel } from '../library/library.ts';
import type { HistorySession } from './client.ts';

export interface Who {
  name: string;
  color: string;
}

export interface ActivityItem {
  key: string;
  at: number;
  who: Who;
  /** What they did, after their name: "made 5 changes", "recorded “Take 1” on Guitar". */
  what: string;
}

export interface ActivityInput {
  song: Song | null;
  sessions: HistorySession[];
  takes: TakeInfo[];
  notes: NoteInfo[];
  /** A member id's name and colour ("You" for this device's member). */
  who: (id: string) => Who;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Recent band activity, newest first, at most `limit` items. */
export function activityOf(i: ActivityInput, limit = 30): ActivityItem[] {
  const out: ActivityItem[] = [];
  const trackName = (id: string) => i.song?.tracks.find((t) => t.id === id)?.name ?? 'a removed track';
  const barOf = (id: string) => (i.song ? writtenIndexesOf(i.song, id)[0] : undefined);
  for (const s of i.sessions) {
    const who = i.who(s.user);
    out.push({
      key: `s${s.from}`,
      at: s.end,
      who: s.agent === 'claude' ? { name: `Claude (for ${who.name})`, color: who.color } : who,
      what: `made ${plural(s.batches, 'change')}`,
    });
  }
  for (const t of i.takes) out.push({ key: `t${t.id}`, at: t.at, who: i.who(t.by), what: `recorded “${t.name}” on ${trackName(t.track)}` });
  for (const n of i.notes) {
    const bar = barOf(n.bar);
    const where = bar === undefined ? 'a deleted bar' : `bar ${bar + 1}`;
    const who = i.who(n.by);
    out.push({
      key: `n${n.id}`,
      at: n.at,
      who: n.agent === 'claude' ? { name: `Claude (for ${who.name})`, color: who.color } : who,
      what: `left a note on ${where}`,
    });
    if (n.resolved)
      out.push({
        key: `r${n.id}`,
        at: n.resolved.at,
        who: i.who(n.resolved.by),
        what: `marked a note on ${where} as done`,
      });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, limit);
}

/** When, as part of a sentence: "just now", "5 minutes ago", "2 hours ago", "yesterday", "on Monday", "last week", "in October". */
export function agoInWords(at: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${plural(minutes, 'minute')} ago`;
  const day = playedLabel(at, now);
  // An hour before midnight is not yesterday right after it.
  if (day === 'today' || minutes < 12 * 60) return `${plural(Math.floor(minutes / 60), 'hour')} ago`;
  if (day === 'yesterday' || day.startsWith('last') || day.endsWith('ago')) return day;
  return `${/day$/.test(day) ? 'on' : 'in'} ${day}`;
}

/** Where a caret is, in words: "Verse 2, bar 5", with the part named as on the map. */
export function placeOf(song: Song, bar: number): string {
  const part = partNameAt(song, bar);
  return part ? `${part}, bar ${bar + 1}` : `bar ${bar + 1}`;
}

/**
 * Colours come from each member's id, so two bandmates can share one. Here everyone keeps theirs
 * unless someone earlier in the list has it; then they get the first colour nobody uses, so carets,
 * selections and avatars never look alike in a band of up to eight.
 */
export function distinctColors<T extends { color: string }>(members: T[]): T[] {
  const own = new Set(members.map((m) => m.color.toLowerCase()));
  const taken = new Set<string>();
  return members.map((m) => {
    const c = m.color.toLowerCase();
    if (!taken.has(c)) {
      taken.add(c);
      return m;
    }
    const free = PROFILE_COLORS.find((x) => !taken.has(x) && !own.has(x)) ?? PROFILE_COLORS.find((x) => !taken.has(x));
    if (!free) return m;
    taken.add(free);
    return { ...m, color: free };
  });
}
