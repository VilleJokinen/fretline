/**
 * Backing tracks of the open song (docs/26): clips.json, import, decoded audio and playback.
 * The view (components/BackingView.svelte) and the transport read this; App wires it to the player.
 */
import type { App } from '../app.svelte.ts';
import {
  BackingImportError,
  computePeaks,
  describeImportError,
  parsePeaks,
  type BackingBackend,
  type BackingSource,
  type Peaks,
} from './backend.ts';
import {
  addClip,
  audibleClips,
  clipFromImport,
  emptyClips,
  parseClips,
  removeClip,
  serializeClips,
  updateClip,
  type Clip,
  type ClipPatch,
  type ClipsFile,
} from './clips.ts';
import { BackingPlayer, type ClipVoice } from './player.ts';

const INDEX = 'clips.json';

export type ImportStep = 'copy' | 'decode' | 'load';

export interface ImportState {
  name: string;
  step: ImportStep;
  /** 0–1 within the step, when known. */
  progress: number;
  error: { title: string; body: string; canKeepPartial: boolean; keepMs?: number } | null;
}

interface Pending {
  token: string;
  name: string;
}

interface DeletedClip {
  songId: string;
  clip: Clip;
  index: number;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class BackingSession {
  clips = $state.raw<ClipsFile>(emptyClips());
  selected = $state<string | null>(null);
  importing = $state<ImportState | null>(null);
  /** Clips whose audio is being decoded (id → 0–1). */
  loading = $state<Record<string, number>>({});
  message = $state('');
  /** Bumped when peaks or decoded audio change (they are kept outside Svelte's state). */
  version = $state(0);
  readonly player = new BackingPlayer();
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly peaks = new Map<string, Peaks>();
  private readonly decoding = new Map<string, Promise<void>>();
  /** Which decode of a clip is current: a clip muted mid-decode drops its result. */
  private readonly decodeGens = new Map<string, number>();
  private decodeGen = 0;
  private songId: string | null = null;
  private loadSeq = 0;
  private pending: Pending | null = null;
  private cancelled = false;
  private saveTimer = 0;
  private saveChain: Promise<void> = Promise.resolve();
  private readonly deleted = new Set<DeletedClip>();

  constructor(
    private readonly app: App,
    readonly backend: BackingBackend,
  ) {}

  /** The open song can have backing tracks: a library or shared song with a score. */
  get available(): boolean {
    const cur = this.app.current;
    return !!cur && cur.source !== 'builtin' && !!this.app.score;
  }

  get list(): Clip[] {
    return this.clips.clips;
  }

  get selectedClip(): Clip | null {
    return this.list.find((c) => c.id === this.selected) ?? null;
  }

  peaksOf(id: string): Peaks | null {
    void this.version;
    return this.peaks.get(id) ?? null;
  }

  isLoaded(id: string): boolean {
    void this.version;
    return this.buffers.has(id);
  }

  /** Decoded audio of a clip (for export and Mark beat), or null if it isn't loaded. */
  bufferOf(id: string): AudioBuffer | null {
    return this.buffers.get(id) ?? null;
  }

  // ── Loading ────────────────────────────────────────────────────────────

  /** The song's score is loaded: read its clips and decode the audible ones. */
  async songLoaded(): Promise<void> {
    const cur = this.app.current;
    const id = cur && cur.source !== 'builtin' ? cur.id : null;
    const seq = ++this.loadSeq;
    if (id !== this.songId) {
      await this.flushSave();
      void this.flushDeletes();
      this.buffers.clear();
      this.peaks.clear();
      this.decoding.clear();
      this.decodeGens.clear();
      this.clips = emptyClips();
      this.selected = null;
      this.message = '';
      this.loading = {};
      this.version++;
    }
    this.songId = id;
    this.player.songEndMs = this.app.timeline?.totalMs ?? Infinity;
    if (!id) return this.apply();
    try {
      const bytes = await this.backend.read(id, INDEX);
      if (seq !== this.loadSeq) return;
      this.clips = parseClips(bytes ? new TextDecoder().decode(bytes) : null);
    } catch (e) {
      console.error('reading clips failed', e);
      this.clips = emptyClips();
    }
    await Promise.all(this.list.map((c) => this.loadPeaks(id, c)));
    if (seq !== this.loadSeq) return;
    this.version++;
    this.apply();
  }

  private async loadPeaks(songId: string, c: Clip): Promise<void> {
    if (this.peaks.has(c.id) || !c.peaks) return;
    try {
      const p = parsePeaks(await this.backend.read(songId, c.peaks));
      if (p && songId === this.songId) this.peaks.set(c.id, p);
    } catch (e) {
      console.error(`reading peaks of ${c.name} failed`, e);
    }
  }

  /** Decode a clip's audio if it isn't loaded or loading. */
  private ensureDecoded(c: Clip): Promise<void> {
    const songId = this.songId;
    if (!songId || this.buffers.has(c.id)) return Promise.resolve();
    const running = this.decoding.get(c.id);
    if (running) return running;
    const gen = ++this.decodeGen;
    this.decodeGens.set(c.id, gen);
    const current = () => this.decodeGens.get(c.id) === gen;
    const job = (async () => {
      this.loading = { ...this.loading, [c.id]: 0 };
      try {
        const buf = await this.backend.decode(songId, c.file, c.frames, (f) => {
          if (c.id in this.loading) this.loading = { ...this.loading, [c.id]: f };
        });
        if (songId !== this.songId || !current()) return;
        this.buffers.set(c.id, buf);
        if (!this.peaks.has(c.id)) {
          const chans = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
          this.peaks.set(c.id, computePeaks(chans));
        }
      } catch (e) {
        if (songId === this.songId) this.message = `Couldn't load ${c.name}: ${errText(e)}`;
      } finally {
        if (current()) {
          this.decoding.delete(c.id);
          this.decodeGens.delete(c.id);
        }
        const { [c.id]: _, ...rest } = this.loading;
        this.loading = rest;
        this.version++;
      }
      this.apply();
    })();
    this.decoding.set(c.id, job);
    return job;
  }

  /**
   * Push the audible clips to the player. Clips that can't be heard (muted, or another clip
   * soloed) drop their decoded audio: a 15 min clip is about 300 MB (docs/26#verdict).
   */
  apply(): void {
    const audible = new Set(audibleClips(this.list).map((c) => c.id));
    for (const id of [...this.buffers.keys()]) if (!audible.has(id)) this.buffers.delete(id);
    for (const id of [...this.decoding.keys()])
      if (!audible.has(id)) {
        this.decoding.delete(id);
        this.decodeGens.delete(id);
      }
    const voices: ClipVoice[] = [];
    for (const c of this.list) {
      if (!audible.has(c.id)) continue;
      const buffer = this.buffers.get(c.id);
      if (buffer) voices.push({ clip: c, buffer });
      else void this.ensureDecoded(c);
    }
    this.player.songEndMs = this.app.timeline?.totalMs ?? Infinity;
    this.player.setVoices(voices);
    this.player.silent = this.app.speed !== 1;
  }

  // ── Import ─────────────────────────────────────────────────────────────

  /** Desktop: pick a file with the OS dialog, then import it. */
  async pickAndImport(): Promise<void> {
    const src = await this.backend.pickFile?.();
    if (src) await this.importSource(src);
  }

  async importSource(src: BackingSource): Promise<void> {
    const songId = this.songId;
    if (!songId || !this.available) return this.app.notify('Open a song from your library to add a backing track.');
    if (this.importing && !this.importing.error) return this.app.notify('Another file is being imported.');
    this.cancelled = false;
    this.importing = { name: src.name, step: 'copy', progress: 0, error: null };
    let token: string;
    try {
      token = await this.backend.stage(songId, src, (f) => this.progress('copy', f));
    } catch (e) {
      return this.failed(BackingImportError.from(e), src.name, null);
    }
    if (this.cancelled || songId !== this.songId) {
      void this.backend.cancel(token);
      return;
    }
    this.pending = { token, name: src.name };
    await this.finish(false);
  }

  private progress(step: ImportStep, f: number): void {
    if (this.importing && !this.importing.error) this.importing = { ...this.importing, step, progress: f };
  }

  /** After a damaged-file error: keep the part that could be read. */
  keepPartial(): Promise<void> {
    return this.finish(true);
  }

  private async finish(keepPartial: boolean): Promise<void> {
    const p = this.pending;
    const songId = this.songId;
    if (!p || !songId) return;
    this.importing = { name: p.name, step: 'decode', progress: 0, error: null };
    let file;
    try {
      file = await this.backend.finish(p.token, keepPartial);
    } catch (e) {
      return this.failed(BackingImportError.from(e), p.name, p);
    }
    this.pending = null;
    if (songId !== this.songId) return;
    const clip = clipFromImport(file, p.name);
    this.clips = addClip(this.clips, clip);
    this.selected = clip.id;
    await this.save();
    await this.loadPeaks(songId, clip);
    this.version++;
    if (this.cancelled) {
      this.importing = null;
      return this.apply();
    }
    this.importing = { name: p.name, step: 'load', progress: 0, error: null };
    this.apply();
    await this.decoding.get(clip.id);
    if (this.importing?.name === p.name && !this.importing.error) this.importing = null;
  }

  private failed(e: BackingImportError, name: string, pending: Pending | null): void {
    const canKeepPartial = e.code === 'damaged' && !!pending && !!e.atMs && e.atMs > 0;
    // Only a damaged file stays staged (for Keep the first m:ss).
    if (pending && !canKeepPartial) void this.backend.cancel(pending.token);
    this.pending = canKeepPartial ? pending : null;
    if (this.cancelled) {
      this.importing = null;
      return;
    }
    const keepMs = canKeepPartial ? e.atMs : undefined;
    this.importing = {
      name,
      step: 'copy',
      progress: 0,
      error: { ...describeImportError(e, name), canKeepPartial, ...(keepMs ? { keepMs } : {}) },
    };
  }

  /** Close the importing card or error (cancels a running import where it can). */
  closeImport(): void {
    this.cancelled = true;
    if (this.pending) void this.backend.cancel(this.pending.token);
    this.pending = null;
    this.importing = null;
  }

  // ── Editing ────────────────────────────────────────────────────────────

  /** Change a clip and save (saving is debounced, so dragging doesn't write on every move). */
  update(id: string, patch: ClipPatch): void {
    const before = this.list.find((c) => c.id === id);
    if (!before) return;
    this.clips = updateClip(this.clips, id, patch);
    this.apply();
    this.scheduleSave();
  }

  select(id: string | null): void {
    this.selected = id;
  }

  /** Remove a clip; its files stay until the Undo toast is gone. */
  async remove(id: string): Promise<void> {
    const songId = this.songId;
    const index = this.list.findIndex((c) => c.id === id);
    const clip = this.list[index];
    if (!songId || !clip) return;
    this.clips = removeClip(this.clips, id);
    if (this.selected === id) this.selected = null;
    this.buffers.delete(id);
    this.decoding.delete(id);
    this.decodeGens.delete(id);
    this.apply();
    await this.save();
    const gone: DeletedClip = { songId, clip, index };
    this.deleted.add(gone);
    this.app.notify(`Removed ${clip.name}`, {
      label: 'Undo',
      run: () => void this.undoRemove(gone),
      dismiss: () => void this.purge(gone),
    });
  }

  private async undoRemove(gone: DeletedClip): Promise<void> {
    if (!this.deleted.delete(gone) || gone.songId !== this.songId) return;
    const clips = [...this.list];
    clips.splice(Math.min(gone.index, clips.length), 0, gone.clip);
    this.clips = { ...this.clips, clips };
    this.selected = gone.clip.id;
    await this.save();
    this.apply();
  }

  private async purge(gone: DeletedClip): Promise<void> {
    if (!this.deleted.delete(gone)) return;
    await Promise.all(
      [gone.clip.file, gone.clip.peaks]
        .filter(Boolean)
        .map((f) => this.backend.delete(gone.songId, f).catch((e) => console.error('deleting backing audio failed', e))),
    );
  }

  /** The app is closing or the song changed: delete what is still waiting for Undo. */
  async flushDeletes(): Promise<void> {
    await Promise.all([...this.deleted].map((d) => this.purge(d)));
  }

  private scheduleSave(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.save(), 400);
  }

  async flushSave(): Promise<void> {
    if (!this.saveTimer) return this.saveChain;
    clearTimeout(this.saveTimer);
    this.saveTimer = 0;
    return this.save();
  }

  private save(): Promise<void> {
    clearTimeout(this.saveTimer);
    this.saveTimer = 0;
    const songId = this.songId;
    if (!songId) return Promise.resolve();
    const text = serializeClips(this.clips);
    this.saveChain = this.saveChain.then(() =>
      this.backend.writeIndex(songId, text).catch((e) => {
        this.message = `Couldn't save the backing tracks: ${errText(e)}`;
      }),
    );
    return this.saveChain;
  }
}
