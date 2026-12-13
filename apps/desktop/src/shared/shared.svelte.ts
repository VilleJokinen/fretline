/**
 * Shared songs (docs/22): the Shared songs group in the library, making a song shared, joining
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
  randomId,
  type Song,
  type TakeInfo,
} from '@fretline/song-core';
import type { App } from '../app.svelte.ts';
import type { SongEntry } from '../library/library.ts';
import type { KeyValueStore } from '../settings/settings.ts';
import {
  historyOf,
  keysAt,
  removeMember,
  renameMe,
  type HistorySession,
  createShared,
  joinShared,
  leaveShared,
  newInvite,
  parseInvite,
  SharedConnection,
  ShareError,
  type ConnectionState,
  type SharedSong,
} from './client.ts';

const INDEX = 'shared';
const cacheKey = (id: string) => `shared.cache.${id}`;
/** How long after the last change the local copy is written. */
const CACHE_DELAY_MS = 3000;
/** Caret updates to bandmates, at most this often. */
const PRESENCE_MS = 100;

export const isSharedId = (id: string): boolean => id.startsWith('shared-');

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
  notesOpen = $state(false);
  /** The bar (id) whose notes the Notes dialog was opened for, highlighted there. */
  notesFocus = $state<string | null>(null);
  /** The invite link to show (Share dialog), and the dialogs. */
  link = $state<string | null>(null);
  shareOpen = $state(false);
  joinOpen = $state(false);
  /** An invite link the app was opened with (browser build), shown in the Join dialog. */
  pendingLink = $state('');
  busy = $state(false);
  error = $state<string | null>(null);
  /** The open song's editing sessions (History dialog), newest first, with names. */
  sessions = $state.raw<(HistorySession & { name: string; color: string })[]>([]);
  private cacheTimer: ReturnType<typeof setTimeout> | null = null;
  private sentAt: string | null = null;
  private presenceTimer: ReturnType<typeof setTimeout> | null = null;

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
    // Tell bandmates where our caret is (Edit mode in the open shared song), at most every 100 ms.
    $effect.root(() => {
      $effect(() => {
        const caret = app.editing && app.current?.source === 'shared' && this.state === 'online' ? app.editCaret : null;
        void app.songData;
        if (this.presenceTimer) return;
        this.presenceTimer = setTimeout(() => {
          this.presenceTimer = null;
          this.sendPresence(caret);
        }, PRESENCE_MS);
      });
    });
  }

  private sendPresence(caret: Caret | null, force = false): void {
    const song = this.app.songData;
    const at = caret && song && this.app.editing ? anchorOf(song, this.app.editCaret ?? caret) : null;
    const key = JSON.stringify(at);
    if (!force && key === this.sentAt) return;
    this.sentAt = key;
    this.conn?.presence(at);
  }

  /** Bandmates' carets in the open song, where they are now. */
  bandCarets(song: Song): { member: Member; caret: Caret }[] {
    const out: { member: Member; caret: Caret }[] = [];
    for (const [id, at] of Object.entries(this.carets)) {
      const member = this.members.find((m) => m.id === id);
      if (!member || id === this.app.settings.profile.id) continue;
      const caret = caretAt(song, at);
      if (caret) out.push({ member, caret });
    }
    return out;
  }

  async load(): Promise<void> {
    await this.store.load?.(INDEX);
    const v = this.store.get(INDEX);
    this.list = Array.isArray(v) ? (v as SharedSong[]).filter((s) => s && typeof s.id === 'string' && typeof s.key === 'string') : [];
  }

  private save(): void {
    this.store.set(INDEX, this.list);
  }

  /** Library entries for the Shared songs group. */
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

  private writeCache(id: string, song: Song): void {
    const s = this.byId(id);
    if (s && (s.title !== song.meta.title || s.artist !== song.meta.artist)) {
      this.update(id, { title: song.meta.title, artist: song.meta.artist });
      void this.app.refreshLibrary();
    }
    if (this.cacheTimer) clearTimeout(this.cacheTimer);
    this.cacheTimer = setTimeout(() => this.store.set(cacheKey(id), JSON.stringify(compact(song))), CACHE_DELAY_MS);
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
    this.conn = new SharedConnection(s, app.settings.profile, {
      song: (song, remote) => {
        if (this.conn?.shared.id !== id) return;
        this.writeCache(id, song);
        if (remote) app.applySharedSong(song);
      },
      state: (st, why) => {
        if (this.conn?.shared.id !== id) return;
        this.state = st;
        if (st !== 'online') this.carets = {};
        if (st === 'online') this.sentAt = null;
        app.sharedStateChanged(st, why);
      },
      members: (members, online) => {
        const fresh = online.some((m) => !this.online.includes(m));
        this.members = members;
        this.online = online;
        // Someone came online: they haven't seen our caret yet.
        if (fresh && this.sentAt && this.sentAt !== 'null') this.sendPresence(app.editCaret, true);
        const me = members.find((m) => m.id === app.settings.profile.id);
        if (me && me.role !== s.role) this.update(id, { role: me.role });
      },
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
        this.notes = list;
      },
    });
  }

  disconnect(): void {
    this.conn?.close();
    this.conn = null;
    this.state = null;
    this.members = [];
    this.online = [];
    this.carets = {};
    this.takes = null;
    this.notes = [];
    this.notesOpen = false;
  }

  // ── Notes on bars (docs/22#notes) ─────────────────────────────────────

  /** Open notes (not resolved) of the open song. */
  get openNotes(): NoteInfo[] {
    return this.notes.filter((n) => !n.resolved);
  }

  showNotes(barId: string | null = null): void {
    this.notesFocus = barId;
    this.notesOpen = true;
  }

  /** A member's name and colour, also for someone who has left. */
  who(id: string): { name: string; color: string } {
    const m = this.members.find((x) => x.id === id);
    if (id === this.app.settings.profile.id) return { name: 'You', color: m?.color ?? this.app.settings.profile.color };
    return m ? { name: m.name || 'Bandmate', color: m.color } : { name: 'Someone who left', color: 'var(--border)' };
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
        : 'Update Fretline to edit this shared song.';
    return null;
  }

  private update(id: string, patch: Partial<SharedSong>): void {
    this.list = this.list.map((x) => (x.id === id ? { ...x, ...patch } : x));
    this.save();
  }

  private add(records: SharedSong[]): void {
    const known = new Set(this.list.map((s) => s.id));
    this.list = [...this.list.map((s) => records.find((r) => r.id === s.id) ?? s), ...records.filter((r) => !known.has(r.id))];
    this.save();
  }

  // ── Make shared, join, invite, copy, leave ──────────────────────────────

  /**
   * Make a song from the library shared: it moves to Shared songs (the library copy goes to the
   * trash, so it can be brought back) and the Share dialog shows its invite link.
   */
  async makeShared(entry: SongEntry, song: Song): Promise<void> {
    this.busy = true;
    this.error = null;
    try {
      const { shared, link } = await createShared(
        this.app.settings.sharing.server,
        this.app.settings.profile,
        song,
        this.app.settings.sharing.createToken || undefined,
      );
      this.add([shared]);
      this.store.set(cacheKey(shared.id), JSON.stringify(compact(song)));
      await this.app.moveToShared(entry, shared.id);
      this.link = link;
      this.shareOpen = true;
    } catch (e) {
      this.error = e instanceof ShareError ? e.message : `Couldn’t share the song: ${String(e)}`;
      this.app.notify(this.error);
    } finally {
      this.busy = false;
    }
  }

  /** A fresh invite link for a shared song, shown in the Share dialog. */
  async invite(id: string): Promise<void> {
    const s = this.byId(id);
    if (!s) return;
    this.busy = true;
    this.error = null;
    this.link = null;
    this.shareOpen = true;
    try {
      this.link = await newInvite(s);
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
      this.error = 'That isn’t a Fretline invite link.';
      return false;
    }
    this.busy = true;
    this.error = null;
    try {
      const records = await joinShared(inv, this.app.settings.profile);
      if (!records.length) throw new ShareError('There’s nothing shared in this link any more.');
      this.add(records);
      await this.app.refreshLibrary();
      const first = this.app.entries.find((e) => e.id === records[0]!.id);
      if (first) await this.app.open(first);
      this.joinOpen = false;
      return true;
    } catch (e) {
      this.error = e instanceof ShareError ? e.message : `Couldn’t join: ${String(e)}`;
      return false;
    } finally {
      this.busy = false;
    }
  }

  /** Put a copy of a shared song in the personal library (editable offline, never merged back). */
  async copy(id: string): Promise<void> {
    const text = this.conn?.shared.id === id && this.conn.doc ? JSON.stringify(compact(this.conn.doc.song)) : await this.cached(id);
    const song = text ? validate(text).song : undefined;
    if (!song) return this.app.notify('There’s no copy of this song on this device yet. Open it while online first.');
    const { id: _id, revision: _r, updatedBy: _u, editedBy: _e, ...meta } = song.meta;
    const stripped = { ...song, meta: { ...meta, title: `${song.meta.title} (copy)`.slice(0, 120), author: 'user' as const } };
    const clean = { ...stripped, sections: stripped.sections.map((s) => ({ ...s, bars: s.bars.map(({ id: _b, ...bar }) => bar) })) };
    await this.app.addSong(clean, 'Couldn’t copy the song');
  }

  /** Leave a shared song (the owner deletes it for everyone). Removes it from this device. */
  async leave(id: string): Promise<void> {
    const s = this.byId(id);
    if (!s) return;
    try {
      await leaveShared(s, this.app.settings.profile);
    } catch (e) {
      // Already gone on the server (deleted, or we were removed): forget it here anyway.
      if (!(e instanceof ShareError) || !/No such room|Unknown device/.test(e.message)) {
        this.app.notify(e instanceof ShareError ? e.message : String(e));
        return;
      }
    }
    this.forget(id);
  }

  /** Remove a shared song from this device only. */
  forget(id: string): void {
    if (this.conn?.shared.id === id) this.disconnect();
    this.list = this.list.filter((x) => x.id !== id);
    this.save();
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
    const s = this.conn?.shared;
    if (!s) return;
    try {
      await removeMember(s, memberId);
    } catch (e) {
      this.app.notify(e instanceof ShareError ? e.message : String(e));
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

  /**
   * Bring the song back to how it was right after batch `seq`, as a new edit everyone gets
   * (so it shows in the history too and can itself be restored away).
   */
  async restore(seq: number): Promise<void> {
    const s = this.conn?.shared;
    const conn = this.conn;
    if (!s || !conn?.editable) return this.app.notify(this.blocker ?? 'Not connected.');
    try {
      const { keys } = await keysAt(s, seq);
      const song = flatten(new Map(Object.entries(keys)));
      if (!conn.edit(song)) return this.app.notify('That version is the same as now.');
      const live = conn.doc?.song;
      if (live) this.app.applySharedSong(live);
      await this.loadHistory();
      this.app.notify('Restored. Everyone sees it now.');
    } catch (e) {
      this.app.notify(e instanceof ShareError ? e.message : `Couldn’t restore: ${String(e)}`);
    }
  }
}
