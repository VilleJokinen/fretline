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
import { estimateTempo, firstBeat, markBeatOffset, monoSlice, nearestOnset, type TapResult } from './align.ts';
import { detectOnsets } from '../recording/onsets.ts';
import { resample } from '../recording/resample.ts';
import { TAKE_RATE } from '../recording/takes.ts';
import { nearestBeat } from './scale.ts';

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
  /** Song time of the new clip's first sample (a take copied to the clips). */
  offsetMs?: number;
}

interface DeletedClip {
  songId: string;
  clip: Clip;
  index: number;
}

const fmtMs = (ms: number) => `${ms >= 0 ? '+' : '−'}${Math.abs(Math.round(ms))} ms`;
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
  private undoStack: ClipsFile[] = [];
  private redoStack: ClipsFile[] = [];
  private lastUndoKey = '';
  private lastUndoAt = 0;
  /** A clip whose beat is being found (Auto-detect, Mark beat), or null. */
  detecting = $state<string | null>(null);
  /** Undo/Redo can run (for the buttons). */
  canUndo = $state(false);
  canRedo = $state(false);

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
      this.broken.clear();
      this.clips = emptyClips();
      this.undoStack = [];
      this.redoStack = [];
      this.syncUndo();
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
      this.unread = false;
    } catch (e) {
      if (seq !== this.loadSeq) return;
      console.error('reading clips failed', e);
      this.clips = emptyClips();
      this.unread = true;
      this.message = `Couldn’t read this song’s backing tracks: ${errText(e)}`;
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

  /**
   * Clips whose audio couldn't be decoded. Not tried again until the song is reopened, the clip is
   * muted and unmuted, or an export needs it: `apply` runs after every try, so it would never stop.
   */
  private readonly broken = new Set<string>();

  /** Decode a clip's audio if it isn't loaded or loading. */
  private ensureDecoded(c: Clip): Promise<void> {
    const songId = this.songId;
    if (!songId || this.buffers.has(c.id)) return Promise.resolve();
    const running = this.decoding.get(c.id);
    if (running) return running;
    this.broken.delete(c.id);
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
        if (songId === this.songId) {
          this.message = `Couldn't load ${c.name}: ${errText(e)}`;
          if (current()) this.broken.add(c.id);
        }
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
    for (const id of [...this.broken]) if (!audible.has(id)) this.broken.delete(id);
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
      else if (!this.broken.has(c.id)) void this.ensureDecoded(c);
    }
    this.player.songEndMs = this.app.timeline?.totalMs ?? Infinity;
    this.player.setVoices(voices);
    this.player.silent = this.app.speed !== 1;
  }

  /** The audible clips with their audio, decoding any still loading (for export). */
  async exportVoices(): Promise<ClipVoice[]> {
    const audible = audibleClips(this.list);
    await Promise.all(audible.map((c) => this.ensureDecoded(c)));
    return audible.flatMap((c) => {
      const buffer = this.buffers.get(c.id);
      return buffer ? [{ clip: c, buffer }] : [];
    });
  }

  // ── Import ─────────────────────────────────────────────────────────────

  /** Desktop: pick a file with the OS dialog, then import it. */
  async pickAndImport(): Promise<void> {
    const src = await this.backend.pickFile?.();
    if (src) await this.importSource(src);
  }

  async importSource(src: BackingSource, offsetMs?: number): Promise<void> {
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
    this.pending = { token, name: src.name, ...(offsetMs !== undefined ? { offsetMs } : {}) };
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
    if (this.unread) {
      // The song's other clips are still unknown: try them again, or this one would replace them all.
      try {
        const bytes = await this.backend.read(songId, INDEX);
        if (songId !== this.songId) return;
        this.clips = parseClips(bytes ? new TextDecoder().decode(bytes) : null);
        this.unread = false;
      } catch (e) {
        return this.failed(BackingImportError.from(e), p.name, null);
      }
    }
    const clip = clipFromImport(file, p.name);
    if (p.offsetMs !== undefined) clip.offsetMs = p.offsetMs;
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

  /**
   * Change a clip and save (saving is debounced, so dragging doesn't write on every move).
   * Changes with the same `undoKey` within 1.5 s are one Undo step (a drag, a run of nudges).
   */
  update(id: string, patch: ClipPatch, undoKey: string | false = `${id}:${Object.keys(patch).sort().join()}`): void {
    const before = this.list.find((c) => c.id === id);
    if (!before) return;
    if (undoKey !== false) this.record(undoKey);
    this.clips = updateClip(this.clips, id, patch);
    this.apply();
    this.scheduleSave();
  }

  /** Remember the clips as they are before a change, for Undo. */
  record(key: string): void {
    const now = Date.now();
    if (key && key === this.lastUndoKey && now - this.lastUndoAt < 1500) {
      this.lastUndoAt = now;
      return;
    }
    this.lastUndoKey = key;
    this.lastUndoAt = now;
    this.undoStack.push(this.clips);
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack = [];
    this.syncUndo();
  }

  private syncUndo(): void {
    this.canUndo = this.undoStack.length > 0;
    this.canRedo = this.redoStack.length > 0;
  }

  /** Undo the last change to the clips' alignment, trims or levels (not imports or removals). */
  undo(): void {
    this.step(this.undoStack, this.redoStack);
  }

  redo(): void {
    this.step(this.redoStack, this.undoStack);
  }

  private step(from: ClipsFile[], to: ClipsFile[]): void {
    const prev = from.pop();
    if (!prev) return;
    // Only clips that still exist come back: Undo never resurrects a removed file.
    const ids = new Set(this.list.map((c) => c.id));
    to.push(this.clips);
    this.clips = { ...prev, clips: prev.clips.filter((c) => ids.has(c.id)) };
    this.lastUndoKey = '';
    this.syncUndo();
    this.apply();
    this.scheduleSave();
  }

  // ── Alignment (B4) ─────────────────────────────────────────────────────

  /** Onsets of a clip's audio between file ms `fromMs` and `toMs` (times in file ms). */
  private onsetsOf(id: string, fromMs: number, toMs: number) {
    const buf = this.buffers.get(id);
    if (!buf) return null;
    const x = monoSlice(buf, fromMs, toMs);
    return detectOnsets(x, buf.sampleRate).map((o) => ({ ...o, ms: o.ms + Math.max(0, fromMs) }));
  }

  /**
   * A clip's audio as a take (docs/27 M5): the trimmed part with its gain, mono at 48 kHz, starting
   * where it plays. Repeats and fades are left out. Null when it can't be decoded.
   */
  async takeAudio(id: string): Promise<{ samples: Float32Array; startMs: number } | null> {
    const c = this.clips.clips.find((x) => x.id === id);
    if (!c) return null;
    const buf = await this.audioOf(c);
    if (!buf) return null;
    let startMs = c.offsetMs + c.trimInMs;
    let fromMs = c.trimInMs;
    // A take can't start before the song: drop what plays before bar 1.
    if (startMs < 0) {
      fromMs -= startMs;
      startMs = 0;
    }
    const x = resample(monoSlice(buf, fromMs, c.durationMs - c.trimOutMs), buf.sampleRate, TAKE_RATE);
    const g = 10 ** (c.gainDb / 20);
    if (g !== 1) for (let i = 0; i < x.length; i++) x[i]! *= g;
    return { samples: x, startMs };
  }

  /** Wait for a clip's audio (decoding it if needed, e.g. while muted). */
  private async audioOf(c: Clip): Promise<AudioBuffer | null> {
    if (!this.buffers.has(c.id)) await this.ensureDecoded(c);
    return this.buffers.get(c.id) ?? null;
  }

  /**
   * Mark beat: the hit nearest to file ms `fileMs` goes on the nearest beat of the grid.
   * Without decoded audio the clicked spot itself is used.
   */
  async markBeat(id: string, fileMs: number, step: 'beat' | 'half' | 'bar' = 'beat'): Promise<void> {
    const c = this.list.find((x) => x.id === id);
    const tl = this.app.timeline;
    if (!c || !tl) return;
    this.detecting = id;
    try {
      await this.audioOf(c);
      const hit = nearestOnset(this.onsetsOf(id, fileMs - 250, fileMs + 250) ?? [], fileMs, 120);
      const at = hit?.ms ?? fileMs;
      const offsetMs = markBeatOffset(c, at, tl, step);
      const firstBeatMs = c.firstBeatMs === undefined || at < c.firstBeatMs ? at : c.firstBeatMs;
      this.update(id, { offsetMs, firstBeatMs }, `${id}:mark:${Date.now()}`);
      this.app.notify(`Moved ${c.name} by ${fmtMs(offsetMs - c.offsetMs)} to put that hit on the beat`);
    } finally {
      this.detecting = null;
    }
  }

  /**
   * Auto-detect: find the file's first beat (and a tempo estimate) and put that beat on bar 1,
   * or on the nearest bar line when the clip was already moved.
   */
  async autoDetect(id: string): Promise<void> {
    const c = this.list.find((x) => x.id === id);
    const tl = this.app.timeline;
    if (!c || !tl?.bars.length) return;
    this.detecting = id;
    try {
      const buf = await this.audioOf(c);
      if (!buf) return void (this.message = `Couldn't load ${c.name} to analyse it.`);
      // Let the "Finding the beat…" state paint before the analysis blocks the thread.
      await new Promise((r) => setTimeout(r, 30));
      const from = c.trimInMs;
      const onsets = this.onsetsOf(id, from, Math.min(c.durationMs - c.trimOutMs, from + 90_000)) ?? [];
      const beat = firstBeat(onsets);
      if (beat === null) return this.app.notify(`No clear beat found in ${c.name}. Use Mark beat or Tap along instead.`);
      const tempo = estimateTempo(onsets);
      const target = c.offsetMs === 0 ? tl.bars[0]!.startMs : nearestBeat(tl, c.offsetMs + beat, 'bar');
      const patch: ClipPatch = { offsetMs: target - beat, firstBeatMs: beat };
      if (tempo && tempo.confidence >= 0.4) patch.fileBpm = Math.round(tempo.bpm * 10) / 10;
      this.update(id, patch, `${id}:auto:${Date.now()}`);
      this.app.notify(
        `First beat at ${fmtMs(beat)} into the file${patch.fileBpm ? `, about ${patch.fileBpm} BPM` : ''}. Check it by ear; Mark beat or Tap along to fine-tune.`,
      );
    } finally {
      this.detecting = null;
    }
  }

  /** Apply a Tap along result. */
  applyTaps(id: string, r: TapResult): void {
    const c = this.list.find((x) => x.id === id);
    if (!c) return;
    const patch: ClipPatch = { offsetMs: c.offsetMs + r.shiftMs };
    if (Number.isFinite(r.bpm)) patch.fileBpm = Math.round(r.bpm * 10) / 10;
    this.update(id, patch, `${id}:tap:${Date.now()}`);
    this.app.notify(`Moved ${c.name} by ${fmtMs(r.shiftMs)} from your taps (they agreed within ${Math.round(r.spreadMs)} ms)`);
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

  /** The open song's clips.json is there but couldn't be read: saving the empty list would lose its clips. */
  private unread = false;

  private save(): Promise<void> {
    clearTimeout(this.saveTimer);
    this.saveTimer = 0;
    const songId = this.songId;
    if (!songId || this.unread) return Promise.resolve();
    const text = serializeClips(this.clips);
    this.saveChain = this.saveChain.then(() =>
      this.backend.writeIndex(songId, text).catch((e) => {
        this.message = `Couldn't save the backing tracks: ${errText(e)}`;
      }),
    );
    return this.saveChain;
  }
}
