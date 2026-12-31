/**
 * Shared songs (docs/22): the bands' songs in the lists, making a song shared, joining
 * with a link, the live connection to the open shared song, and its bandmates.
 *
 * Shared songs are edited online only. This device keeps the last version it saw of each one
 * (read-only when offline) in the app's key-value store; nothing goes into the personal library
 * until someone makes a copy.
 */
import {
  anchorOf,
  barIdAt,
  caretAt,
  writtenIndexesOf,
  compact,
  flatten,
  validate,
  type Caret,
  type Member,
  type NoteEdit,
  type NoteInfo,
  type Presence,
  type Range,
  randomId,
  type Song,
  type TakeInfo,
} from '@fretline/song-core';
import type { App } from '../app.svelte.ts';
import type { SongEntry } from '../library/library.ts';
import type { KeyValueStore } from '../settings/settings.ts';
import { latestEvery } from './throttle.ts';
import { activityOf, distinctColors, placeOf, type ActivityItem } from './activity.ts';
import {
  accountRooms,
  addToRoom,
  deviceShared,
  sibling,
  songHeads,
  UNTITLED,
  historyOf,
  inviteIdOf,
  keysAt,
  linkShared,
  listInvites,
  roomUsage,
  removeMember,
  renameMe,
  revokeInvite,
  transferRoom,
  type OpenInvite,
  type RoomUsage,
  type HistorySession,
  createShared,
  deleteRoom,
  joinShared,
  leaveShared,
  newInvite,
  parseInvite,
  SharedConnection,
  ShareError,
  Unsent,
  type ConnectionHooks,
  type ConnectionState,
  type SharedSong,
} from './client.ts';
import { SMALL_SCREEN_EDIT } from '../platform/screen.ts';
import { PRODUCT_NAME } from '../product.ts';

const INDEX = 'shared';
/** Who was in each band when this device last heard, for its page. */
const PEOPLE = 'shared.people';
const cacheKey = (id: string) => `shared.cache.${id}`;
/** How long after the last change the local copy is written. */
const CACHE_DELAY_MS = 3000;
/**
 * A copied invite link is said to work for a week, for 10 people (the sync server's defaults). It is copied again while
 * that is still true: up to a minute after it was made, and as long as the server says so. Someone who isn't the owner
 * can't ask the server, nor close links, and a band has only so many: they copy their own again for a day.
 */
const LINK_JUST_MADE_MS = 60_000;
const LINK_UNASKED_MS = 86_400_000;
const LINK_USES = 10;
const LINK_AHEAD_MS = 6 * 86_400_000;
/** Caret updates to bandmates, at most this often. */
const PRESENCE_MS = 100;

export const isSharedId = (id: string): boolean => id.startsWith('shared-');

/** A bandmate's selection: from their caret to the other end, in the written repeat nearest the caret. */
function rangeTo(song: Song, caret: Caret, to: { barId: string; unit: number }): Range | null {
  const places = writtenIndexesOf(song, to.barId);
  if (!places.length) return null;
  const near = places.reduce((a, b) => (Math.abs(b - caret.bar) < Math.abs(a - caret.bar) ? b : a));
  const end = caretAt(song, {
    barId: to.barId,
    trackId: caret.trackId,
    unit: to.unit,
    string: caret.string,
    occurrence: places.indexOf(near),
  });
  if (!end) return null;
  const forward = end.bar > caret.bar || (end.bar === caret.bar && end.beat >= caret.beat);
  const a = { bar: caret.bar, beat: caret.beat };
  const b = { bar: end.bar, beat: end.beat };
  return { trackId: caret.trackId, from: forward ? a : b, to: forward ? b : a };
}

/** How often the app looks for bandmates' changes to songs not open here. */
const CHANGES_MS = 5 * 60_000;

/** Whether the band is this device's own: its owner is "you". */
const isOwn = (x: Pick<SharedSong, 'band' | 'role'>): boolean => (x.band ? !x.band.owner : x.role === 'owner');

/** A band's name wherever it is written: the one it was given on this device, else its owner's. */
export function bandName(x: Pick<SharedSong, 'band' | 'role' | 'called'>): string {
  if (x.called) return x.called;
  if (isOwn(x)) return 'Your band';
  return x.band?.owner ? `${x.band.owner}’s band` : 'A band';
}

export interface Band {
  room: string;
  name: string;
  /** Its owner is this device's user. */
  own: boolean;
  color: string;
  members: number;
  /** What this device may do in it. */
  role: SharedSong['role'];
  /** One of its songs' records: the way to the server. */
  base: SharedSong;
}

/** The last change to one of a band's songs. */
export interface BandChange {
  id: string;
  title: string;
  /** "Mika", "You", "Claude (for Mika)". */
  who: string;
  /** The member it was; missing in what an earlier version noted. */
  by?: string;
  at: number;
}

/** A change by the same person this soon after the last one is the same news. */
const SAME_NEWS_MS = 30_000;

/** "your band", but a name as it is. */
export const midSentence = (band: string) => (band === 'Your band' ? 'your band' : band);

export class SharedSongs {
  /** Shared songs on this device, oldest first. */
  list = $state.raw<SharedSong[]>([]);
  /** The live connection to the open shared song, if one is open. */
  conn = $state.raw<SharedConnection | null>(null);
  state = $state<ConnectionState | null>(null);
  members = $state.raw<Member[]>([]);
  online = $state.raw<string[]>([]);
  /** Member id → where their caret is in the open song. */
  carets = $state.raw<Record<string, Presence>>({});
  /** The open song's takes as the server lists them (null until they arrive, or with no takes on the server). */
  takes = $state.raw<TakeInfo[] | null>(null);
  /** The open song's notes pinned to bars (docs/22#notes), oldest first. */
  notes = $state.raw<NoteInfo[]>([]);
  /** The bar (id) whose notes the band's panel was opened for, marked there. */
  notesFocus = $state.raw<{ bar: string } | null>(null);
  /** A note that is being written or changed, kept while another panel is open. `bar` counts from 1. */
  noteDraft = $state<{ song: string; bar: number; track: string; text: string } | null>(null);
  noteEdit = $state<{ id: string; text: string } | null>(null);
  /** The invite link to show in the Share window. */
  link = $state<string | null>(null);
  joinOpen = $state(false);
  /** The song of the band the Share window is about; without one it is the open song's. */
  about = $state.raw<SharedSong | null>(null);
  /** Who was in each band (room) when this device last heard. */
  people = $state.raw<Record<string, Member[]>>({});
  /** Bands the server couldn't be asked about the last time (`away`), or that don't know this device any more (`lost`). */
  reach = $state.raw<Record<string, 'away' | 'lost'>>({});
  /** Invite links made in this run of the app, by band: copying one twice doesn't make a second. */
  private readonly links = new Map<string, { link: string; at: number }>();
  /** An invite link the app was opened with (browser build), shown in the Join dialog. */
  pendingLink = $state('');
  busy = $state(false);
  error = $state<string | null>(null);
  /** What would fix the last error: signing in, or Bands (docs/29). */
  errorNeeds = $state<'signIn' | 'bands' | null>(null);
  /** The server's answer behind `error`; 0 when there was none. */
  errorStatus = 0;
  /** The open song's room has open invites (owner only). */
  invites = $state.raw<OpenInvite[] | null>(null);
  /** The open song's recordings against the band's quota; null until loaded or on an older server. */
  usage = $state.raw<RoomUsage | null>(null);
  /** The open song's room is read-only: its owner's Bands has ended. */
  readOnly = $state(false);
  /** Offline: when the next try to reconnect is due, and edits made before the drop not yet sent. */
  retryAt = $state<number | null>(null);
  unsent = $state(0);
  /** Own edits the server hasn't confirmed, to the open song and to songs left while they were on their way. */
  get unsentEdits(): number {
    return (this.conn?.unsent.length ?? 0) + this.leftUnsent.count;
  }
  /** Why the open song's connection ended ('gone'), in words. */
  why = $state<string | null>(null);
  /** The band's recordings quota is full: a take couldn't be shared (server 507). */
  quotaFull = $state(false);
  /** The open song's editing sessions (History dialog), newest first, with names. */
  sessions = $state.raw<(HistorySession & { name: string; color: string })[]>([]);
  private cacheTimer: ReturnType<typeof setTimeout> | null = null;
  private cacheNext: { id: string; song: Song } | null = null;
  private sentAt: string | null = null;
  /** Edits of songs left before the server had them. */
  private readonly leftUnsent = new Unsent();

  constructor(
    private readonly app: App,
    private readonly store: KeyValueStore,
  ) {
    // A new name or colour goes to every room this device is in.
    $effect.root(() => {
      let first = true;
      let timer: ReturnType<typeof setTimeout> | null = null;
      $effect(() => {
        const { name, color } = app.settings.profile;
        void name;
        void color;
        if (first) return void (first = false);
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => void this.syncProfile(), 1500);
      });
    });
    // The network is gone: say so now, not when a ping goes unanswered. It is back: reconnect now
    // rather than at the end of the backoff.
    if (typeof window !== 'undefined') {
      window.addEventListener('offline', () => {
        this.leftUnsent.networkLost();
        this.conn?.networkLost();
      });
      window.addEventListener('online', () => this.reconnectNow());
      // The library's "changed" markers: on coming back to the app, and every few minutes.
      window.addEventListener('focus', () => void this.checkChanges());
      setInterval(() => void this.checkChanges(), CHANGES_MS);
    }
    // Tell bandmates where our caret is (Edit mode in the open shared song), at most every 100 ms.
    // The caret is read when the window closes, so a move made inside the window is never lost.
    const ownCaret = () =>
      app.editing && app.place === 'song' && app.current?.source === 'shared' && this.state === 'online' ? app.editCaret : null;
    const presence = latestEvery(PRESENCE_MS, () => this.sendPresence(ownCaret()));
    $effect.root(() => {
      $effect(() => {
        void ownCaret();
        void app.editSelection;
        void app.songData;
        presence.poke();
      });
    });
  }

  private sendPresence(caret: Caret | null, force = false): void {
    const song = this.app.songData;
    const c = this.app.editCaret ?? caret;
    let at: Presence | null = caret && c && song && this.app.editing && this.app.place === 'song' ? anchorOf(song, c) : null;
    // A selection goes along as its other end, so bandmates see what is selected, not only the caret.
    const sel = this.app.editSelection;
    if (at && c && song && sel && sel.trackId === c.trackId) {
      const end = c.bar === sel.from.bar && c.beat === sel.from.beat ? sel.to : sel.from;
      const e = end.bar !== c.bar || end.beat !== c.beat ? anchorOf(song, { ...c, bar: end.bar, beat: end.beat }) : null;
      if (e) at = { ...at, to: { barId: e.barId, unit: e.unit } };
    }
    const key = JSON.stringify(at);
    if (!force && key === this.sentAt) return;
    this.sentAt = key;
    this.conn?.presence(at);
  }

  /** Bandmates' carets in the open song, where they are now, with their selection when they have one. */
  bandCarets(song: Song): { member: Member; caret: Caret; range: Range | null }[] {
    const out: { member: Member; caret: Caret; range: Range | null }[] = [];
    for (const [id, at] of Object.entries(this.carets)) {
      const member = this.members.find((m) => m.id === id);
      if (!member || id === this.myId) continue;
      const caret = caretAt(song, at);
      if (caret) out.push({ member, caret, range: at.to ? rangeTo(song, caret, at.to) : null });
    }
    return out;
  }

  /** The written bar a bandmate online is working in, or null when they aren't editing. */
  barOf(id: string): number | null {
    const song = this.app.songData;
    const at = this.carets[id];
    return (song && at ? caretAt(song, at)?.bar : undefined) ?? null;
  }
  /** The same in words: "Verse, bar 5". */
  whereIs(id: string): string | null {
    const bar = this.barOf(id);
    return bar === null ? null : placeOf(this.app.songData!, bar);
  }

  /** This device's member id in the open room (another device of the same account keeps its first id). */
  get myId(): string {
    return this.conn?.shared.me ?? this.app.settings.profile.id;
  }

  async load(): Promise<void> {
    await Promise.all([this.store.load?.(INDEX), this.store.load?.(PEOPLE)]);
    const v = this.store.get(INDEX);
    const people = this.store.get(PEOPLE);
    if (people && typeof people === 'object') this.people = people as Record<string, Member[]>;
    this.list = Array.isArray(v) ? (v as SharedSong[]).filter((s) => s && typeof s.id === 'string' && typeof s.key === 'string') : [];
    if (this.list.length) setTimeout(() => void this.checkChanges(true), 2000);
  }

  private save(): void {
    this.store.set(INDEX, this.list);
  }

  /** The bands' songs, for the lists. */
  entries(): SongEntry[] {
    return this.list.map((s) => ({
      id: s.id,
      title: s.title,
      ...(s.artist ? { artist: s.artist } : {}),
      tags: [],
      author: 'user',
      format: 'json',
      source: 'shared',
      addedAt: s.addedAt,
      ...(s.copy ? { stamp: s.copy } : {}),
    }));
  }

  byId(id: string): SharedSong | undefined {
    return this.list.find((s) => s.id === id);
  }

  /** The last version of a shared song seen on this device, as Song JSON text. */
  async cached(id: string): Promise<string | null> {
    await this.store.load?.(cacheKey(id));
    const v = this.store.get(cacheKey(id));
    return typeof v === 'string' ? v : null;
  }

  /** The offline copy with its stamp, for the song's summary. A copy from before there were stamps gets one. */
  async stampedCopy(entry: SongEntry): Promise<{ entry: SongEntry; data: string } | null> {
    const stored = await this.cached(entry.id);
    // The version the stamp is of may still be waiting to be written.
    const data = this.cacheNext?.id === entry.id ? JSON.stringify(this.cacheNext.song) : stored;
    const s = this.byId(entry.id);
    if (data === null || !s) return null;
    if (!s.copy) this.update(s.id, { copy: randomId(8) });
    return { entry: { ...entry, stamp: this.byId(s.id)!.copy! }, data };
  }

  /** The song last given to `copyIs`: leaving a song hands over the one that is there already. */
  private copied: Song | null = null;

  /** The offline copy is, or is about to be, `song`: it gets a new stamp and a new summary. */
  private copyIs(id: string, song: Song): void {
    if (this.copied === song || !this.byId(id)) return;
    this.copied = song;
    const copy = randomId(8);
    this.list = this.list.map((x) => (x.id === id ? { ...x, copy } : x));
    this.app.summaries.changed(id, { song, stamp: copy });
  }

  /** Keep `song` as the offline copy now. */
  private putCopy(id: string, song: Song): void {
    this.copyIs(id, song);
    this.store.set(cacheKey(id), JSON.stringify(compact(song)));
    this.save();
  }

  private writeCache(id: string, song: Song): void {
    this.copyIs(id, song);
    const s = this.byId(id);
    if (s && (s.title !== song.meta.title || s.artist !== song.meta.artist)) {
      this.update(id, { title: song.meta.title, artist: song.meta.artist });
      void this.app.refreshLibrary();
    }
    if (this.cacheNext && this.cacheNext.id !== id) this.flushCache();
    if (this.cacheTimer) clearTimeout(this.cacheTimer);
    this.cacheNext = { id, song };
    this.cacheTimer = setTimeout(() => this.flushCache(), CACHE_DELAY_MS);
  }

  /** Write the offline copy that is waiting (the app closes, the song is left, or the connection dropped). */
  flushCache(): void {
    const next = this.cacheNext;
    this.cacheNext = null;
    if (this.cacheTimer) clearTimeout(this.cacheTimer);
    this.cacheTimer = null;
    if (!next || !this.byId(next.id)) return;
    this.putCopy(next.id, next.song);
  }

  // ── The band's other songs, and what changed (library) ──────────────────

  /** The open song is on screen: what it is now counts as seen. */
  shown(): void {
    this.news = false;
    const c = this.conn;
    if (c?.doc) this.seenAt(c.shared.id, c.doc.seq);
  }

  /** The open song changed while it was only loaded behind a page: that is news until the song is on screen (`shown`). */
  private news = false;

  /** This device has shown the song at `seq`. Saved with the cache, not on every batch. */
  private seenAt(id: string, seq: number): void {
    const x = this.byId(id);
    if (!x || (x.seen === seq && x.latest === seq)) return;
    this.list = this.list.map((r) => (r.id === id ? { ...r, seen: seq, latest: Math.max(seq, r.latest ?? 0) } : r));
  }

  /** Added to the band and not opened here yet. */
  isNew(x: SharedSong): boolean {
    return x.seen === undefined && x.latest !== undefined;
  }

  /** Changed by someone since this device last showed it. */
  isChanged(x: SharedSong): boolean {
    return x.seen !== undefined && x.latest !== undefined && x.latest > x.seen;
  }

  /** On connecting: the room's songs with their newest versions. New ones are added here. */
  private async roomSongs(base: SharedSong, songs: { id: string; seq: number }[]): Promise<void> {
    const fresh: SharedSong[] = [];
    for (const { id: song, seq } of songs) {
      const known = this.list.find((x) => x.room === base.room && x.song === song);
      if (!known) fresh.push(sibling(base, song, seq));
      else if (known.id !== this.conn?.shared.id && (known.latest ?? -1) < seq)
        this.update(known.id, { latest: seq, ...(known.seen === undefined && known.latest === undefined ? { seen: seq } : {}) });
    }
    if (!fresh.length) return;
    this.add(fresh);
    await this.fillTitles(fresh);
    await this.app.refreshLibrary();
  }

  /** A bandmate added a song to the band (or removed one) while this device is connected. */
  private async roomSongChanged(base: SharedSong, song: string, removed: boolean): Promise<void> {
    const known = this.list.find((x) => x.room === base.room && x.song === song);
    if (removed) {
      if (!known || this.leaving.has(known.id)) return;
      const kept = await this.copy(known.id, '(from shared)', false);
      // The copy here is the last one: when it can't be kept as a song, it stays where it is.
      if (kept === false) return;
      this.forget(known.id);
      this.app.notify(`“${known.title}” was removed from the band.${kept ? ' Your last copy is among your own songs.' : ''}`);
      return;
    }
    // Our own song, added from this device: its record is on the way (addToBand), with no news to tell.
    if (known || this.ownAdds.has(song)) return;
    const rec = sibling(base, song, 0);
    this.add([rec]);
    await this.fillTitles([rec]);
    await this.app.refreshLibrary();
    const title = this.byId(rec.id)?.title;
    this.app.notify(title && title !== UNTITLED ? `New in your band: “${title}”.` : 'A new song was added to your band.');
  }

  /** Titles (and a copy to show offline) for songs this device hasn't opened: their newest keys. */
  private async fillTitles(records: SharedSong[]): Promise<void> {
    for (const r of records) {
      try {
        const { keys } = await keysAt(r, r.latest ?? 0);
        const song = flatten(new Map(Object.entries(keys)));
        this.update(r.id, { title: song.meta.title, ...(song.meta.artist ? { artist: song.meta.artist } : {}) });
        if (!(await this.cached(r.id))) this.putCopy(r.id, song);
      } catch (e) {
        console.warn('shared: no title for a band song yet', e);
      }
    }
  }

  private setPeople(room: string, members: Member[]): void {
    if (JSON.stringify(this.people[room]) === JSON.stringify(members)) return;
    this.people = { ...this.people, [room]: members };
    this.store.set(PEOPLE, this.people);
  }

  private setReach(room: string, how: 'away' | 'lost' | null): void {
    if ((this.reach[room] ?? null) === how) return;
    const { [room]: _was, ...rest } = this.reach;
    this.reach = how ? { ...rest, [room]: how } : rest;
  }

  private checkedAt = 0;
  /** Songs this device is adding to a band right now: the room's "song added" for them is ours. */
  private readonly ownAdds = new Set<string>();

  /**
   * Who changed the songs not open here, and whether they changed since this device showed them
   * (the library's marker). One call per room, or one per song on an older server; at most every
   * 2 minutes. With `room` only that band is asked, also about the song open here.
   */
  async checkChanges(force = false, room?: string): Promise<void> {
    if (!force && Date.now() - this.checkedAt < 120_000) return;
    if (!room) this.checkedAt = Date.now();
    const rooms = new Map<string, SharedSong[]>();
    for (const x of this.list) {
      if (room ? x.room !== room : x.id === this.conn?.shared.id) continue;
      const k = `${x.server} ${x.room} ${x.key}`;
      rooms.set(k, [...(rooms.get(k) ?? []), x]);
    }
    let changed = false;
    for (const records of rooms.values()) {
      try {
        const r = await songHeads(records[0]!);
        if (!r) changed = (await this.checkBySong(records)) || changed;
        else {
          this.setPeople(records[0]!.room, r.members);
          // The open one too, now that the answer is here.
          for (const x of this.list) {
            if (x.room !== records[0]!.room) continue;
            const h = r.songs.find((y) => y.id === x.song);
            if (h?.user !== undefined && h.at !== undefined)
              changed = this.changedTo(x.id, { seq: h.seq, user: h.user, agent: h.agent, at: h.at }, r.members) || changed;
          }
        }
        this.setReach(records[0]!.room, null);
      } catch (e) {
        // Offline, or no longer in it: the markers stay as they were.
        this.setReach(records[0]!.room, e instanceof ShareError && [401, 403, 404].includes(e.status) ? 'lost' : 'away');
      }
    }
    if (changed) await this.app.refreshLibrary();
  }

  /** The same from a server without the songs list: the newest editing session of each song. */
  private async checkBySong(records: SharedSong[]): Promise<boolean> {
    let changed = false;
    for (const x of records) {
      try {
        const { sessions, members } = await historyOf(x);
        const last = sessions[0];
        this.setPeople(x.room, members);
        if (last) changed = this.changedTo(x.id, { seq: last.to, user: last.user, agent: last.agent, at: last.end }, members) || changed;
      } catch {
        /* this one's marker stays as it was */
      }
    }
    return changed;
  }

  /** Note a song's newest version and who made it. False when that was known already. */
  private changedTo(id: string, last: { seq: number; user: string; agent?: 'claude'; at: number }, members: Member[]): boolean {
    // As it is now: it may have been opened, or removed, while the server answered.
    const x = this.byId(id);
    if (!x) return false;
    // The open one: its version is known better here than the server's answer says.
    if (id === this.conn?.shared.id) return this.changedNow(id, last, members);
    const patch: Partial<SharedSong> = { latest: Math.max(last.seq, x.latest ?? 0), ...this.byWhom(x, last, members) };
    // A record from before this was tracked: what is there now counts as seen.
    if (x.seen === undefined && x.latest === undefined) patch.seen = patch.latest!;
    if (patch.latest === x.latest && patch.changedBy === x.changedBy && patch.changedAt === x.changedAt) return false;
    this.update(id, patch);
    return true;
  }

  private byWhom(x: SharedSong, last: { user: string; agent?: 'claude'; at: number }, members: Member[]) {
    const mine = last.user === (x.me ?? this.app.settings.profile.id);
    const name = mine ? 'You' : (members.find((m) => m.id === last.user)?.name ?? 'Someone who left');
    return { changedBy: last.agent === 'claude' ? `Claude (for ${name})` : name, changedById: last.user, changedAt: last.at };
  }

  /** The open song has a change. Saved with the cache, not on every batch. */
  private changedNow(id: string, last: { user: string; agent?: 'claude'; at: number }, members: Member[]): boolean {
    const x = this.byId(id);
    if (!x || last.at < (x.changedAt ?? 0)) return false;
    const by = this.byWhom(x, last, members);
    if (x.changedBy === by.changedBy && last.at - (x.changedAt ?? 0) < SAME_NEWS_MS) return false;
    this.list = this.list.map((r) => (r.id === id ? { ...r, ...by } : r));
    return true;
  }

  /** The live song when `id` is the connected one (newer than the cache). */
  live(id: string): Song | null {
    return this.conn?.shared.id === id ? (this.conn.doc?.song ?? null) : null;
  }

  // ── The open shared song ────────────────────────────────────────────────

  /** Connect to a shared song that was just opened (its cached copy is showing, if any). */
  connect(id: string): void {
    if (this.conn?.shared.id === id && this.state !== 'gone') return;
    this.disconnect();
    const s = this.byId(id);
    if (!s) return;
    const app = this.app;
    this.state = 'connecting';
    // The notes last heard, to tell a bandmate's new note from the list sent on connecting.
    let notesSeen: NoteInfo[] | null = null;
    const unsent = this.leftUnsent.take(id);
    const hooks: ConnectionHooks = {
      song: (song, remote) => {
        if (this.conn?.shared.id !== id) return;
        this.writeCache(id, song);
        // On screen is seen: the list's "changed" marker goes.
        const seq = this.conn?.doc?.seq;
        const known = this.byId(id);
        if (seq !== undefined && known && app.place !== 'song' && seq > (known.seen ?? -1)) {
          this.news = true;
          if (seq > (known.latest ?? -1)) this.list = this.list.map((r) => (r.id === id ? { ...r, latest: seq } : r));
        } else if (seq !== undefined) this.seenAt(id, seq);
        if (remote) app.applySharedSong(song);
      },
      author: (last) => {
        if (this.conn?.shared.id !== id) return;
        if (last) this.changedNow(id, last, this.members);
        // A first copy doesn't say who made it.
        else void this.checkChanges(true, s.room);
      },
      state: (st, why) => {
        if (this.conn?.shared.id !== id) return;
        this.state = st;
        this.readOnly = !!this.conn?.readOnly;
        if (st === 'online') this.setReach(s.room, null);
        this.retryAt = this.conn?.retryAt ?? null;
        this.unsent = st === 'offline' ? (this.conn?.unsent.length ?? 0) : 0;
        this.why = st === 'gone' ? (why ?? null) : null;
        if (st !== 'online') this.carets = {};
        // With the edits still waiting to be sent: the copy on this device may be all that is left of them.
        const live = this.conn?.doc;
        if ((st === 'offline' || st === 'gone') && live) {
          this.writeCache(id, live.song);
          this.flushCache();
        }
        if (st === 'online') this.sentAt = null;
        if (st === 'gone') void this.lostAccess(id, why);
        else app.sharedStateChanged(st, why);
      },
      members: (members, online) => {
        const fresh = online.some((m) => !this.online.includes(m));
        this.members = distinctColors(members);
        this.setPeople(s.room, members);
        this.online = online;
        // Someone came online: they haven't seen our caret yet.
        if (fresh && this.sentAt && this.sentAt !== 'null') this.sendPresence(app.editCaret, true);
        this.readOnly = !!this.conn?.readOnly;
        const me = members.find((m) => m.id === (s.me ?? app.settings.profile.id));
        if (me && me.role !== s.role) for (const x of this.list) if (x.room === s.room) this.update(x.id, { role: me.role });
        // The band in the navigation: its owner, and how many are in it.
        const owner = members.find((m) => m.role === 'owner');
        if (owner) {
          const band = {
            owner: owner.id === (s.me ?? app.settings.profile.id) ? '' : owner.name || 'Bandmate',
            color: owner.color,
            members: members.length,
          };
          for (const x of this.list) if (x.room === s.room && JSON.stringify(x.band) !== JSON.stringify(band)) this.update(x.id, { band });
        }
      },
      roomSongs: (songs) => void this.roomSongs(s, songs),
      roomSong: (song, removed) => void this.roomSongChanged(s, song, removed),
      presence: (member, at) => {
        const { [member]: _old, ...rest } = this.carets;
        this.carets = at ? { ...rest, [member]: at } : rest;
      },
      notice: (m) => app.notify(m),
      takes: (list) => {
        if (this.conn?.shared.id !== id) return;
        this.takes = list;
        void app.rec?.remoteTakes(list);
      },
      notes: (list) => {
        if (this.conn?.shared.id !== id) return;
        this.announceNotes(notesSeen, list);
        notesSeen = list;
        this.notes = list;
      },
    };
    this.conn = new SharedConnection(s, app.settings.profile, hooks, undefined, unsent);
  }

  /** Reconnect the open song now (Try now, or the network came back). */
  reconnectNow(): void {
    this.leftUnsent.reconnectNow();
    this.conn?.reconnectNow();
  }

  disconnect(): void {
    // Everything up to here was on screen, our own edits too (the server's ack moves seq on without a
    // new song): leaving the song marks it seen, so it doesn't show as changed by us.
    const c = this.conn;
    if (c?.doc && this.byId(c.shared.id)) {
      if (!this.news) this.seenAt(c.shared.id, c.doc.seq);
      this.writeCache(c.shared.id, c.doc.song);
      this.flushCache();
    }
    if (c) this.leftUnsent.release(c);
    this.news = false;
    this.conn = null;
    this.state = null;
    this.members = [];
    this.online = [];
    this.carets = {};
    this.takes = null;
    this.notes = [];
    if (this.app.panel === 'band') this.app.closePanel();
    this.sessions = [];
    this.retryAt = null;
    this.unsent = 0;
    this.why = null;
    this.quotaFull = false;
    this.invites = null;
    this.readOnly = false;
  }

  // ── Notes on bars (docs/22#notes) ─────────────────────────────────────

  /** Open notes (not resolved) of the open song. */
  get openNotes(): NoteInfo[] {
    return this.notes.filter((n) => !n.resolved);
  }

  /** The band's panel, at the notes of a bar. */
  showNotes(barId: string | null = null): void {
    this.app.openPanel('band');
    this.notesFocus = barId === null ? null : { bar: barId };
  }

  /** The band's panel is to open its form for a new note (Note on this bar…). */
  notesCompose = $state(false);

  /** A bandmate's new note on the open song: say who and where, with Show. Not for the list at connect. */
  private announceNotes(before: NoteInfo[] | null, list: NoteInfo[]): void {
    // The panel shows it, unless Focus hides the panel.
    if (!before || (this.app.panel === 'band' && !this.app.practiceMode)) return;
    const known = new Set(before.map((n) => n.id));
    const fresh = list.filter((n) => !known.has(n.id) && n.by !== this.myId && !n.resolved);
    const n = fresh.at(-1);
    const song = this.app.songData;
    if (!n || !song) return;
    const written = writtenIndexesOf(song, n.bar)[0];
    const who = this.who(n.by).name;
    const quote = n.text.length > 60 ? `${n.text.slice(0, 59)}…` : n.text;
    const where = written === undefined ? '' : ` on bar ${written + 1}`;
    this.app.notify(`${n.agent === 'claude' ? `Claude (for ${who})` : who} left a note${where}: “${quote}”`, {
      label: 'Show',
      run: () => (this.app.showSong(), this.showNotes(n.bar)),
    });
  }

  /** A member's name and colour, also for someone who has left. */
  who(id: string): { name: string; color: string } {
    const m = this.members.find((x) => x.id === id);
    if (id === this.myId) return { name: 'You', color: m?.color ?? this.app.settings.profile.color };
    return m ? { name: m.name || 'Bandmate', color: m.color } : { name: 'Someone who left', color: 'var(--key2)' };
  }

  /** Whose initial the avatar has: your own name, though it says "You" beside it. */
  avatarName(id: string): string {
    const name = this.members.find((x) => x.id === id)?.name || (id === this.myId ? this.app.settings.profile.name : '');
    return name || (id === this.myId ? 'You' : this.who(id).name);
  }

  private sendNote(ok: boolean | undefined): boolean {
    if (!ok) this.app.notify('Notes need a connection to the sync server. Try again when you’re online.');
    return !!ok;
  }

  /** Pins a note to a written bar (and a track, or the whole bar). */
  addNote(written: number, trackId: string | null, text: string, agent?: 'claude'): boolean {
    const song = this.app.songData;
    const bar = song ? barIdAt(song, written) : null;
    if (!bar || !text.trim()) return false;
    const note: NoteEdit = { id: randomId(12), bar, text: text.trim() };
    if (trackId) note.track = trackId;
    if (agent) note.agent = agent;
    return this.sendNote(this.conn?.note(note));
  }

  /** The open song's notes for Claude (runtime/shared, docs/09): bars as numbers, names instead of ids. */
  notesForClaude(
    song: Song,
  ): { id: string; bar: number | null; track?: string; text: string; by: string; claude?: true; resolved?: true }[] {
    return this.notes.map((n) => {
      const i = writtenIndexesOf(song, n.bar)[0];
      return {
        id: n.id,
        bar: i === undefined ? null : i + 1,
        ...(n.track ? { track: n.track } : {}),
        text: n.text,
        by: this.who(n.by).name,
        ...(n.agent === 'claude' ? { claude: true as const } : {}),
        ...(n.resolved ? { resolved: true as const } : {}),
      };
    });
  }

  editNote(id: string, text: string): boolean {
    return this.sendNote(this.conn?.note({ id, text }));
  }

  resolveNote(id: string, resolved: boolean): boolean {
    return this.sendNote(this.conn?.note({ id, resolved }));
  }

  deleteNote(id: string): boolean {
    return this.sendNote(this.conn?.deleteNote(id));
  }

  /** True while the open shared song can be edited (online, editor role, current app). */
  get editable(): boolean {
    return !!this.conn?.editable && this.state === 'online';
  }

  /** Why the open shared song can't be edited right now, or null. */
  get blocker(): string | null {
    if (!this.conn) return 'This shared song isn’t connected.';
    if (this.state !== 'online') return 'Shared songs can be edited only while online. Make a copy to edit it offline.';
    if (!this.conn.canEdit)
      return this.conn.you?.role === 'viewer'
        ? 'You can listen to this shared song but not edit it.'
        : this.conn.readOnly
          ? 'This band’s room is read-only until its owner renews Bands. You can still play it or make a copy.'
          : `Update ${PRODUCT_NAME} to edit this shared song.`;
    return null;
  }

  /** Why the band's server can't be asked about a song now, in a few words, or undefined when it can. */
  outOfReach(id: string): string | undefined {
    const s = this.byId(id);
    if (!s) return undefined;
    if (this.shutOut(s.room)) return 'you aren’t in this band now';
    const open = this.conn?.shared.id === id;
    if (open ? this.state !== 'online' && this.state !== 'connecting' : !!this.reach[s.room] || !navigator.onLine)
      return 'needs a connection';
    return undefined;
  }
  /** Why it can't be edited now: the short form of `blocker`, for any song of a band. */
  whyNotEdit(id: string): string | undefined {
    const far = this.outOfReach(id);
    if (far) return far;
    if (this.byId(id)?.role === 'viewer') return 'you can only listen';
    if (this.conn?.shared.id !== id || this.state !== 'online' || this.conn.canEdit) return undefined;
    return this.conn.readOnly ? 'the band’s plan has ended' : 'needs a newer version';
  }
  /** The open song's connection is there, or isn't coming for now. At once for a song without a band. */
  async settled(): Promise<void> {
    const until = Date.now() + 8000;
    while (this.state === 'connecting' && Date.now() < until) await new Promise((done) => setTimeout(done, 50));
  }

  private update(id: string, patch: Partial<SharedSong>): void {
    this.list = this.list.map((x) => (x.id === id ? { ...x, ...patch } : x));
    this.save();
  }

  private add(added: SharedSong[]): void {
    // The band's name on this device goes for its new songs too.
    const records = added.map((r) => {
      const called = this.list.find((x) => x.room === r.room)?.called;
      return called ? { ...r, called } : r;
    });
    const known = new Set(this.list.map((s) => s.id));
    // A known song gets its new key and role; its title (new records have none yet) and markers stay.
    const merged = this.list.map((s) => {
      const r = records.find((x) => x.id === s.id);
      return r ? { ...s, ...r, title: r.title === UNTITLED ? s.title : r.title, addedAt: s.addedAt } : s;
    });
    this.list = [...merged, ...records.filter((r) => !known.has(r.id))];
    this.save();
  }

  // ── Share, join, invite, copy, leave ──────────────────────────────

  /**
   * Make a song from the library shared: it moves to Shared songs (the library copy goes to the
   * trash, so it can be brought back) and the Share window shows its invite link.
   */
  async makeShared(entry: SongEntry, song: Song): Promise<void> {
    this.busy = true;
    this.fail(null);
    try {
      const { shared, link } = await createShared(
        this.app.settings.sharing.server,
        this.app.settings.profile,
        song,
        this.app.settings.sharing.createToken || undefined,
        await this.app.account.session(),
      );
      this.add([shared]);
      this.putCopy(shared.id, song);
      await this.app.moveToShared(entry, shared.id);
      this.madeLink(shared.room, link);
      this.inBand(shared.id, `“${song.meta.title}” is your band’s song now. Send them the link.`);
      this.link = link;
    } catch (e) {
      // The Share window shows it, with what is needed (signing in, Bands).
      this.fail(e, 'Couldn’t share the song');
    } finally {
      this.busy = false;
    }
  }

  /** The Share window opens for a song: of a band's, that band is what it is about. */
  asked(id: string): void {
    this.fail(null);
    this.link = null;
    this.about = this.byId(id) ?? null;
    // A purchase made since the certificate was last fetched shows at once.
    if (this.app.account.status === 'signedIn') void this.app.account.refresh(true);
  }

  /** Start a band with a song in the library: it explains sharing before anything is sent. */
  start(entry: SongEntry): void {
    this.app.openShare(entry, { card: 'band', start: true });
  }

  /** The song the Share window walked into a band is there: the window goes on with the band's song, or a message says so. */
  private inBand(id: string, done: string): void {
    const entry = this.entries().find((e) => e.id === id);
    if (this.app.share && entry) this.app.openShare(entry, { card: 'band', done });
    else this.app.notify(done);
  }

  /** Put a song of the user's in a band (`room`), or start a new one with it. */
  async shareSong(e: SongEntry, room?: string): Promise<void> {
    this.fail(null);
    const open = this.app.current?.id === e.id && this.app.songData;
    const stored = open ? null : await this.app.library.read(e.id);
    const text = stored?.entry.format === 'json' && (typeof stored.data === 'string' ? stored.data : new TextDecoder().decode(stored.data));
    const song = open ? this.app.songData! : text ? validate(text).song : undefined;
    if (!song) {
      this.error = `Only ${PRODUCT_NAME} songs (Song JSON) can be shared. Open it and save it as a ${PRODUCT_NAME} song first.`;
      return;
    }
    if (room) await this.addToBand(e, song, room);
    else await this.makeShared(e, song);
  }

  /** Every band this device is in, the one it owns first: for the navigation and the filters. `color` is its owner's. */
  readonly rooms = $derived.by((): Band[] => {
    const out = new Map<string, Band>();
    for (const x of this.list) {
      if (out.has(x.room)) continue;
      const own = isOwn(x);
      const color = own ? this.app.settings.profile.color : (x.band?.color ?? '');
      out.set(x.room, { room: x.room, name: bandName(x), own, color, members: x.band?.members ?? 0, role: x.role, base: x });
    }
    return [...out.values()].sort((a, b) => Number(b.own) - Number(a.own));
  });

  /** The last change to each song of a band, the latest first. */
  changes(room: string): BandChange[] {
    return this.list
      .flatMap((x) =>
        x.room === room && x.changedBy && x.changedAt
          ? [{ id: x.id, title: x.title, who: x.changedBy, at: x.changedAt, ...(x.changedById ? { by: x.changedById } : {}) }]
          : [],
      )
      .sort((a, b) => b.at - a.at);
  }

  /** Who is in a band: as the open song's connection says, else as last heard. This device's user first, then the owner. */
  peopleIn(band: Band): (Member & { you: boolean })[] {
    const me = band.base.me ?? this.app.settings.profile.id;
    const live = this.conn?.shared.room === band.room && this.members.length;
    return (live ? this.members : distinctColors(this.people[band.room] ?? []))
      .map((m) => ({ ...m, you: m.id === me }))
      .sort((a, b) => Number(b.you) - Number(a.you) || Number(b.role === 'owner') - Number(a.role === 'owner'));
  }

  /** What to call a band on this device; empty for its owner's name again. */
  rename(room: string, name: string): void {
    const called = name.trim().slice(0, 40) || undefined;
    this.list = this.list.map((x) => (x.room === room ? { ...x, called } : x));
    this.save();
  }

  /**
   * The bands this device can add songs to: one per room where it is an owner or editor, with a
   * name for the choice ("Mikko’s band", or "Your band" for one it owns).
   */
  get bands(): { room: string; name: string; songs: number; base: SharedSong }[] {
    const out = new Map<string, { room: string; name: string; songs: number; base: SharedSong }>();
    for (const x of this.list) {
      const b = out.get(x.room);
      if (b) b.songs++;
      else if (x.role === 'owner' || x.role === 'editor') out.set(x.room, { room: x.room, name: bandName(x), songs: 1, base: x });
    }
    return [...out.values()];
  }

  /**
   * Add a song from the library to a band this device is already in: same invite link, same
   * bandmates, nothing new to sign up for. The song moves to Shared songs.
   */
  async addToBand(entry: SongEntry, song: Song, room: string): Promise<void> {
    const band = this.bands.find((b) => b.room === room);
    if (!band) return;
    this.busy = true;
    this.fail(null);
    try {
      const songId = randomId(12);
      this.ownAdds.add(songId);
      const rec = await addToRoom(band.base, song, songId);
      this.add([rec]);
      this.putCopy(rec.id, song);
      await this.app.moveToShared(entry, rec.id);
      this.inBand(rec.id, `“${rec.title}” is in ${midSentence(band.name)} now. Bandmates see it among the band’s songs.`);
    } catch (e) {
      this.fail(e, 'Couldn’t add the song to the band');
    } finally {
      this.busy = false;
    }
  }

  /** The Share window for a band: its people and its open links, without a new link. */
  manage(id: string): void {
    this.about = this.byId(id) ?? null;
    this.fail(null);
    this.link = null;
    this.app.share = { entry: null, card: 'band' };
    if (this.about && this.conn?.shared.room !== this.about.room) void this.checkChanges(true, this.about.room);
  }

  /** The song the Share window goes by. */
  private get target(): SharedSong | undefined {
    return this.about ? (this.byId(this.about.id) ?? this.about) : this.conn?.shared;
  }
  /** The band of the Share window is the open song's: what its connection says goes for it. */
  get targetOpen(): boolean {
    return !!this.conn && this.target?.room === this.conn.shared.room;
  }
  /** The people in the Share window's band, and which of them is this device's user. */
  get targetPeople(): Member[] {
    return this.targetOpen && this.members.length ? this.members : distinctColors(this.people[this.target?.room ?? ''] ?? []);
  }
  get targetMe(): string {
    return this.target?.me ?? this.app.settings.profile.id;
  }

  /** The server doesn't let this device into a band any more. */
  shutOut(room: string): boolean {
    return this.reach[room] === 'lost' || (this.state === 'gone' && this.conn?.shared.room === room);
  }

  /** Whether the server would make this user an invite link: listeners can't invite. */
  mayInvite(s: Pick<SharedSong, 'room' | 'role'>): boolean {
    return s.role !== 'viewer' && !this.shutOut(s.room);
  }

  private madeLink(room: string, link: string): void {
    this.links.set(room, { link, at: Date.now() });
  }

  /**
   * The link made before still works as a new one would: just made, or on the server's list with all its uses and its
   * week ahead. Only the owner may see that list; anyone else goes by the link's age.
   */
  private async stillNew(s: SharedSong, made: { link: string; at: number }): Promise<boolean> {
    if (Date.now() - made.at < LINK_JUST_MADE_MS) return true;
    if (s.role !== 'owner') return Date.now() - made.at < LINK_UNASKED_MS;
    const [id, open] = await Promise.all([inviteIdOf(made.link), listInvites(s)]);
    return open.some((i) => i.id === id && i.uses >= LINK_USES && i.expires > Date.now() + LINK_AHEAD_MS);
  }

  /** An invite link to copy: a new one, or the one made before in this run of the app when it is as good. */
  async linkTo(room: string): Promise<string> {
    const s = this.list.find((x) => x.room === room);
    if (!s) throw new ShareError('This band isn’t on this device any more.');
    const made = this.links.get(room);
    if (made && (await this.stillNew(s, made))) return made.link;
    const link = await newInvite(s, this.app.settings.profile.name);
    this.madeLink(room, link);
    return link;
  }

  /**
   * Copy an invite link to a band. The Share window shows it when it is open, and opens with it when the clipboard is closed, to
   * copy by hand. True when it was copied.
   */
  async copyInvite({ id, room }: Pick<SharedSong, 'id' | 'room'>): Promise<boolean> {
    const link = this.linkTo(room);
    const inWindow = !!this.app.share;
    this.fail(null);
    let copied = false;
    try {
      // Safari lets a page write to the clipboard only as part of the click itself: it gets the promise.
      if (typeof ClipboardItem === 'function' && navigator.clipboard.write)
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': link.then((t) => new Blob([t], { type: 'text/plain' })) })]);
      else await navigator.clipboard.writeText(await link);
      copied = true;
      if (!inWindow) this.app.notify('Invite link copied. It works for a week, for up to 10 people.');
    } catch {
      // What the server said, or the clipboard: the link is there to copy by hand.
    }
    try {
      const made = await link;
      if (inWindow ? this.app.share : !copied) {
        if (!inWindow) this.manage(id);
        this.link = made;
      }
    } catch (e) {
      this.fail(e, 'Couldn’t make a link');
      if (!inWindow) this.app.notify(this.error!);
    }
    return copied;
  }

  /** A fresh invite link for a band, shown in the Share window. */
  async invite(id: string): Promise<void> {
    if (!this.byId(id)) return;
    this.manage(id);
    await this.newLink(id);
  }

  async newLink(id: string): Promise<void> {
    const s = this.byId(id);
    if (!s) return;
    this.error = null;
    this.busy = true;
    try {
      this.link = await newInvite(s, this.app.settings.profile.name);
      this.madeLink(s.room, this.link);
      await this.loadInvites();
    } catch (e) {
      this.error = e instanceof ShareError ? e.message : String(e);
    } finally {
      this.busy = false;
    }
  }

  /** Join with an invite link (pasted, or opened in the browser build). Opens the song. */
  async join(text: string): Promise<boolean> {
    const inv = parseInvite(text);
    if (!inv) {
      this.error = `That isn’t a ${PRODUCT_NAME} invite link.`;
      return false;
    }
    this.busy = true;
    this.fail(null);
    try {
      const records = await joinShared(inv, this.app.settings.profile, await this.app.account.session());
      if (!records.length) throw new ShareError('There’s nothing shared in this link any more.');
      this.add(records);
      await this.app.refreshLibrary();
      const first = this.app.entries.find((e) => e.id === records[0]!.id);
      if (first) await this.app.open(first);
      this.joinOpen = false;
      // What now: whose band this is, and where editing and notes are.
      const songs = records.length > 1 ? ` (${records.length} songs)` : '';
      const band = `You’re in ${inv.from ? `${inv.from}’s band` : 'the band'}${songs}.`;
      // A phone plays and takes notes; it has no Edit mode and no Band button.
      if (this.app.smallScreen) {
        this.app.notify(`${band} Press play to hear the song, or leave a note on a bar. ${SMALL_SCREEN_EDIT}`, {
          label: 'Add a note',
          run: () => this.app.noteHere(),
        });
        // It sits over the top of a phone's screen: it goes when something there needs reading.
        this.app.yieldingToast = this.app.toast;
      } else
        this.app.notify(`${band} Press Edit to change the tab together, or Note to pin a note to a bar.`, {
          label: 'Who’s here',
          run: () => (this.app.showSong(), this.app.openPanel('band')),
        });
      // The band's other songs: their titles, so the library lists them by name.
      void this.fillTitles(records.slice(1)).then(() => this.app.refreshLibrary());
      return true;
    } catch (e) {
      this.fail(e, 'Couldn’t join');
      return false;
    } finally {
      this.busy = false;
    }
  }

  /**
   * Put a copy of a shared song in the personal library (editable offline, never merged back), with
   * the takes and backing tracks on this device. Null when there is nothing here to copy, false when
   * the library couldn't take it.
   */
  async copy(id: string, suffix = '(copy)', open = true): Promise<boolean | null> {
    const text = this.conn?.shared.id === id && this.conn.doc ? JSON.stringify(compact(this.conn.doc.song)) : await this.cached(id);
    const song = text ? validate(text).song : undefined;
    if (!song) {
      if (open) this.app.notify('There’s no copy of this song on this device yet. Open it while online first.');
      return null;
    }
    const { id: _id, revision: _r, updatedBy: _u, editedBy: _e, ...meta } = song.meta;
    const stripped = { ...song, meta: { ...meta, title: `${song.meta.title} ${suffix}`.slice(0, 120), author: 'user' as const } };
    const clean = { ...stripped, sections: stripped.sections.map((s) => ({ ...s, bars: s.bars.map(({ id: _b, ...bar }) => bar) })) };
    return this.app.addSong(clean, 'Couldn’t copy the song', { audioFrom: id, open });
  }

  private fail(e: unknown, what = ''): void {
    if (e === null) {
      this.error = null;
      this.errorNeeds = null;
      return;
    }
    this.errorStatus = e instanceof ShareError ? e.status : 0;
    this.error = e instanceof ShareError ? e.message : `${what}: ${String(e)}`;
    this.errorNeeds = e instanceof ShareError ? (e.status === 401 ? 'signIn' : e.status === 402 ? 'bands' : null) : null;
  }

  // ── Accounts (docs/29) ────────────────────────────────────────────────

  /**
   * After signing in: tie this device's rooms to the account, and get a key for every room the
   * account is in that this device doesn't know yet. Returns how many songs were added.
   */
  async fromAccount(): Promise<number> {
    const session = await this.app.account.session();
    if (!session) return 0;
    const profile = this.app.settings.profile;
    const rooms = new Map(this.list.filter((s) => s.server === session.server).map((s) => [s.room, s]));
    for (const s of rooms.values()) await linkShared(s, session).catch(() => {}); // someone else's account, or already tied
    let added = 0;
    try {
      for (const r of await accountRooms(session)) {
        if (rooms.has(r.room)) continue;
        const records = await deviceShared(session, r.room, profile).catch(() => [] as SharedSong[]);
        added += records.length;
        this.add(records);
        await this.fillTitles(records);
      }
    } catch (e) {
      this.app.notify(e instanceof ShareError ? e.message : String(e));
      return added;
    }
    // Signed in from the Join dialog: back to it, with the link still there.
    if (this.pendingLink) this.joinOpen = true;
    if (added) {
      await this.app.refreshLibrary();
      this.app.notify(added === 1 ? 'Got 1 shared song from your account.' : `Got ${added} shared songs from your account.`);
    }
    return added;
  }

  /**
   * The server shut this device out of a song. Signed in, it asks for a new key first (signed
   * out everywhere, or a key from before accounts). When it really is gone (removed, or the
   * room was deleted), the last copy here becomes a personal song (docs/29 §6).
   */
  private async lostAccess(id: string, why?: string): Promise<void> {
    const s = this.byId(id);
    if (!s || this.leaving.has(id)) return;
    const session = await this.app.account.session();
    if (session?.server === s.server) {
      try {
        const records = await deviceShared(session, s.room, this.app.settings.profile);
        if (records.some((r) => r.id === id)) {
          this.add(records);
          if (this.conn?.shared.id === id) {
            this.disconnect();
            this.connect(id);
          }
          return;
        }
      } catch (e) {
        // 404: no longer a member (or no such room); anything else, leave it as it is.
        if (!(e instanceof ShareError && e.status === 404)) return this.gone(why);
      }
    } else if (why && /^Unknown device/.test(why)) {
      // Signed out: it may only need a sign-in, so keep it.
      return this.gone('This device lost its key for this song. Sign in to get back in.');
    }
    const kept = await this.copy(id, '(from shared)');
    // Not saved (a full disk, say): the last copy stays in Shared songs, to copy when there is room.
    if (kept === false)
      return this.gone(
        'You’re no longer in this band. Your last copy couldn’t be saved as a song of your own yet: make a copy to keep it.',
      );
    this.forget(id);
    this.app.notify(
      kept
        ? `You’re no longer in the band for “${s.title}”: the owner removed you or stopped sharing it. Your last copy is open, and kept among your own songs.`
        : (why ?? 'This song is no longer shared with you.'),
    );
  }

  /** How much of the band's recording quota is used (any member). Quietly empty on a server without it. */
  async loadUsage(): Promise<void> {
    const s = this.target;
    this.usage = null;
    if (!s) return;
    try {
      this.usage = await roomUsage(s);
    } catch {
      this.usage = null;
    }
  }

  /** Shut out, for a reason the banner shows (the last copy stays here, read-only). */
  private gone(why?: string): void {
    this.why = why ?? null;
    this.app.sharedStateChanged('gone', why);
  }

  /** The room's open invites (owner only). */
  async loadInvites(): Promise<void> {
    const s = this.target;
    if (!s || s.role !== 'owner') return void (this.invites = null);
    try {
      this.invites = await listInvites(s);
    } catch (e) {
      this.invites = null;
      this.app.notify(e instanceof ShareError ? e.message : String(e));
    }
  }

  async revokeInvite(inviteId: string): Promise<void> {
    const s = this.target;
    if (!s) return;
    try {
      this.links.delete(s.room);
      this.invites = await revokeInvite(s, inviteId);
      // The link on show no longer works: don't leave it there to copy.
      if (this.link && (await inviteIdOf(this.link)) === inviteId) this.link = null;
    } catch (e) {
      this.app.notify(e instanceof ShareError ? e.message : String(e));
    }
  }

  /** The open links of a band this user owns, for Settings; with `revoke`, without that one. Throws when the server can't be asked. */
  async linksOf(s: SharedSong, revoke?: string): Promise<OpenInvite[]> {
    if (!revoke) return listInvites(s);
    this.links.delete(s.room);
    return revokeInvite(s, revoke);
  }

  /** The owner hands the room (all its songs) to another member, and becomes an editor. */
  async transfer(memberId: string): Promise<boolean> {
    const s = this.target;
    if (!s) return false;
    try {
      const members = await transferRoom(s, memberId);
      if (this.targetOpen) this.members = members;
      this.setPeople(s.room, members);
      const owner = members.find((m) => m.role === 'owner');
      if (owner)
        for (const x of this.list)
          if (x.room === s.room)
            this.update(x.id, { band: { owner: owner.name || 'Bandmate', color: owner.color, members: members.length } });
      for (const x of this.list) if (x.room === s.room) this.update(x.id, { role: 'editor' });
      this.invites = null;
      return true;
    } catch (e) {
      this.app.notify(e instanceof ShareError ? e.message : String(e));
      return false;
    }
  }

  /** Songs being left from this device: the server's "gone" for them is no news. */
  private readonly leaving = new Set<string>();

  /** Songs of the same band on this device. */
  roomSize(id: string): number {
    const room = this.byId(id)?.room;
    return this.list.filter((x) => x.room === room).length;
  }

  /**
   * Leave the band of a shared song: its songs go from this device. The owner deletes just this song,
   * for everyone, and the band's room with its last one.
   */
  async leave(id: string): Promise<void> {
    const s = this.byId(id);
    if (!s) return;
    const owner = s.role === 'owner';
    const gone = owner ? [id] : this.list.filter((x) => x.room === s.room).map((x) => x.id);
    for (const x of gone) this.leaving.add(x);
    try {
      // A bandmate may have added songs this device hasn't heard of: the server knows.
      const others = owner && ((await songHeads(s))?.songs.some((x) => x.id !== s.song) ?? this.roomSize(id) > 1);
      await leaveShared(s, this.app.settings.profile, others);
      for (const x of gone) this.forget(x);
    } catch (e) {
      // Already gone on the server (deleted, or we were removed): forget it here anyway.
      if (e instanceof ShareError && /No such room|Unknown device/.test(e.message)) for (const x of gone) this.forget(x);
      else this.app.notify(e instanceof ShareError ? e.message : String(e));
    } finally {
      for (const x of gone) this.leaving.delete(x);
    }
  }

  /** The owner deletes a band for everyone. False when that failed; it was said why. */
  async deleteBand(room: string): Promise<boolean> {
    const songs = this.list.filter((x) => x.room === room);
    if (!songs[0]) return true;
    for (const x of songs) this.leaving.add(x.id);
    try {
      await deleteRoom(songs[0]);
    } catch (e) {
      if (!(e instanceof ShareError && e.status === 404)) {
        this.app.notify(e instanceof ShareError ? e.message : String(e));
        return false;
      }
    } finally {
      for (const x of songs) this.leaving.delete(x.id);
    }
    for (const x of songs) this.forget(x.id);
    return true;
  }

  /** Remove a shared song from this device only. */
  forget(id: string): void {
    const room = this.byId(id)?.room;
    if (this.conn?.shared.id === id) this.disconnect();
    this.leftUnsent.take(id);
    this.list = this.list.filter((x) => x.id !== id);
    this.save();
    if (room && !this.list.some((x) => x.room === room)) {
      const { [room]: _gone, ...rest } = this.people;
      this.people = rest;
      this.store.set(PEOPLE, rest);
      this.links.delete(room);
      this.setReach(room, null);
    }
    this.store.set(cacheKey(id), null);
    void this.app.sharedForgotten(id);
  }

  // ── Profile, members, history (docs/22, L5) ─────────────────────────────

  private async syncProfile(): Promise<void> {
    const rooms = new Map(this.list.map((s) => [`${s.server} ${s.room}`, s]));
    for (const s of rooms.values()) await renameMe(s, this.app.settings.profile).catch((e) => console.warn('profile sync failed', e));
  }

  /** The owner removes a bandmate: their devices lose access at once. */
  async removeMember(memberId: string): Promise<void> {
    const s = this.target;
    if (!s) return;
    try {
      await removeMember(s, memberId);
      this.links.delete(s.room);
      this.setPeople(
        s.room,
        (this.people[s.room] ?? []).filter((m) => m.id !== memberId),
      );
      // The server closed the open links with it: none is left here to copy.
      this.link = null;
      if (this.invites?.length)
        this.app.notify('Removed. The band’s open invite links stopped working too: make a new one for anyone still to join.');
      await this.loadInvites();
    } catch (e) {
      this.app.notify(e instanceof ShareError ? e.message : String(e));
    }
  }

  /** Recent band activity in the open song (the band's panel), newest first. */
  get activity(): ActivityItem[] {
    return activityOf({
      song: this.app.songData,
      sessions: this.sessions,
      takes: this.takes ?? [],
      notes: this.notes,
      who: (id) => this.who(id),
    });
  }

  /** Refresh the editing sessions for the activity list, quietly (it is a glance, not a task). */
  async loadActivity(): Promise<void> {
    const s = this.conn?.shared;
    if (!s || this.state !== 'online') return;
    try {
      const { sessions, members } = await historyOf(s);
      const byId = new Map(members.map((m) => [m.id, m]));
      this.sessions = sessions.map((x) => {
        const m = this.members.find((y) => y.id === x.user) ?? byId.get(x.user);
        return { ...x, name: m?.name ?? 'Someone who left', color: m?.color ?? '#888888' };
      });
    } catch {
      /* the list keeps what it had */
    }
  }

  /** Load the open shared song's editing sessions. */
  async loadHistory(): Promise<boolean> {
    const s = this.conn?.shared;
    if (!s) return false;
    try {
      const { sessions, members } = await historyOf(s);
      const byId = new Map(members.map((m) => [m.id, m]));
      this.sessions = sessions.map((x) => {
        const m = byId.get(x.user);
        const name = m?.name ?? 'Someone who left';
        return { ...x, name: x.agent === 'claude' ? `Claude (for ${name})` : name, color: m?.color ?? '#888888' };
      });
      return true;
    } catch (e) {
      this.app.notify(e instanceof ShareError ? e.message : String(e));
      return false;
    }
  }

  /** The open song as it was right after batch `seq` (0: as it was shared). Throws when the server doesn't have it any more. */
  async songAt(seq: number): Promise<Song> {
    if (!this.conn) throw new ShareError('This shared song isn’t connected.');
    const { keys } = await keysAt(this.conn.shared, seq);
    return flatten(new Map(Object.entries(keys)));
  }

  /**
   * Bring the song back to how it was right after batch `seq`, as a new edit everyone gets
   * (so it shows in the history too and can itself be restored away).
   */
  async restore(seq: number): Promise<boolean> {
    const s = this.conn?.shared;
    const conn = this.conn;
    if (!s || !conn?.editable) {
      this.app.notify(this.blocker ?? 'Not connected.');
      return false;
    }
    try {
      const song = await this.songAt(seq);
      const sent = conn.edit(song);
      if (sent === 'tooBig') return false; // the connection said why
      if (!sent) {
        this.app.notify('That version is the same as now.');
        return false;
      }
      const live = conn.doc?.song;
      if (live) this.app.applySharedSong(live);
      await this.loadHistory();
      this.app.notify('Restored. Everyone sees it now.');
      return true;
    } catch (e) {
      this.app.notify(e instanceof ShareError ? e.message : `Couldn’t restore: ${String(e)}`);
      return false;
    }
  }
}
