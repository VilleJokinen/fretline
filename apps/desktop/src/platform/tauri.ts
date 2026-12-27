/**
 * Desktop backends: the library lives in `<data dir>/library/`, settings and
 * view state in JSON files next to it (docs/09). All file access goes through
 * the Rust shell (src-tauri/src/lib.rs).
 */
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  entryFromMeta,
  loadBuiltins,
  type LibraryBackend,
  type ShareRequest,
  type Revision,
  type SongEntry,
  type SongFormat,
} from '../library/library.ts';
import type { NamedSource } from '../library/bundle.ts';
import type { StatsBackend } from '../practice/stats.ts';
import type { ConnectInfo, ExtensionResult } from '../runtime/connect.ts';
import {
  parseAudioCommand,
  parseControlCommand,
  parseOpenCommand,
  type AudioCommand,
  type ControlCommand,
  type OpenCommand,
  type RuntimeBridge,
  type RuntimeState,
} from '../runtime/runtime.ts';
import type { InputChannel, KeyValueStore } from '../settings/settings.ts';
import type { TokenStore } from '../account/account.svelte.ts';
import type { UpdateInfo, UpdateProgress } from '../runtime/updates.ts';
import type { SoundFontBackend, SoundFontFile } from '../player/soundfonts.ts';
import type {
  DeviceReport,
  InputDevice,
  InputFault,
  InputLevel,
  OpenedInput,
  RecorderBackend,
  RecordingInfo,
  SpoolEntry,
} from '../recording/backend.ts';
import { toFault } from '../recording/faults.ts';
import type { Activations } from '@fretline/song-core';
import { f32FromBytes } from '../recording/wav.ts';
import { BackingImportError, type BackingBackend, type BackingSource } from '../backing/backend.ts';
import type { ImportedFile } from '../backing/clips.ts';
import type { ChunkSink } from '../library/zip.ts';
import type { DesktopSnapshot, DiagnosticsBackend, LogLevel } from '../support/diagnostics.ts';

/** Write a song's take or backing file in pieces through the Rust shell (upload.rs). */
async function uploadSink(kind: 'recording' | 'backing', songId: string, file: string): Promise<ChunkSink> {
  const token = await invoke<string>('upload_begin', { kind, id: songId, file });
  return {
    write: (bytes) => invoke('upload_chunk', bytes, { headers: { 'x-token': token } }),
    close: () => invoke('upload_finish', { token }),
    abort: () => invoke('upload_cancel', { token }),
  };
}

export { isTauri };

interface RawEntry {
  id: string;
  file: string;
  format: SongFormat;
  meta: Record<string, unknown>;
  addedAt: number;
  modifiedAt: number;
  size: number;
}

const toEntry = (r: RawEntry): SongEntry => ({
  ...entryFromMeta(r.id, r.meta, r.format, 'imported', r.addedAt),
  fileName: r.file,
  // Size and date too: another program can change the file without giving it a new revision.
  stamp: `${typeof r.meta.revision === 'number' ? r.meta.revision : ''}:${r.size}:${r.modifiedAt}`,
});

export class TauriLibrary implements LibraryBackend {
  async list(): Promise<SongEntry[]> {
    const [raw, builtins] = await Promise.all([invoke<RawEntry[]>('library_list'), loadBuiltins()]);
    return [...raw.map(toEntry), ...[...builtins.values()].map((b) => b.entry)];
  }

  async read(id: string) {
    const builtin = (await loadBuiltins()).get(id);
    if (builtin) return { entry: builtin.entry, data: builtin.text };
    const raw = await invoke<RawEntry | null>('library_entry', { id });
    if (!raw) return null;
    const bytes = await invoke<ArrayBuffer>('library_read', { id });
    return { entry: toEntry(raw), data: new Uint8Array(bytes) };
  }

  async add(name: string, data: Uint8Array): Promise<SongEntry> {
    const raw = await invoke<RawEntry>('library_import', data, { headers: { 'x-file-name': encodeURIComponent(name) } });
    return toEntry(raw);
  }

  async remove(id: string): Promise<(() => Promise<void>) | undefined> {
    if (id.startsWith('builtin:')) return;
    const trashName = await invoke<string>('library_remove', { id });
    return () => invoke('library_restore', { id, trashName });
  }

  reveal(id: string): Promise<void> {
    return invoke('library_reveal', { id });
  }

  async rename(id: string, title: string, artist?: string): Promise<void> {
    await invoke('library_rename', { id, title, artist: artist ?? null });
  }

  async setInstrument(id: string, track: number, instrument: string): Promise<void> {
    await invoke('library_set_instrument', { id, track, instrument });
  }

  async stamp(id: string): Promise<string | undefined> {
    const raw = await invoke<RawEntry | null>('library_entry', { id });
    return raw ? toEntry(raw).stamp : undefined;
  }

  async history(id: string): Promise<Revision[]> {
    const rs = await invoke<{ revision: number; updatedAt: string | null; updatedBy: string | null; current: boolean }[]>(
      'library_history',
      { id },
    );
    return rs.map((r) => ({
      revision: r.revision,
      current: r.current,
      ...(r.updatedAt ? { updatedAt: r.updatedAt } : {}),
      ...(r.updatedBy === 'claude' || r.updatedBy === 'user' ? { updatedBy: r.updatedBy } : {}),
    }));
  }

  readRevision(id: string, revision: number): Promise<string> {
    return invoke<string>('library_read_revision', { id, revision });
  }

  async saveSong(id: string, json: string, baseRevision: number, squash: boolean): Promise<number> {
    try {
      return await invoke<number>('library_save_song', { id, json, baseRevision, squash });
    } catch (e) {
      // Tauri rejects with the command's error string; keep it as the message.
      throw e instanceof Error ? e : new Error(String(e));
    }
  }

  onChange(fn: (ids: string[]) => void): void {
    void listen<string[]>('library:changed', (e) => fn(e.payload));
  }

  shareBundle(r: ShareRequest): Promise<string> {
    return invoke<string>('share_bundle', {
      id: r.id,
      songName: r.songName,
      manifest: r.manifest,
      takesJson: r.takesJson,
      files: r.files,
      backingJson: r.backingJson ?? null,
      backingFiles: r.backingFiles ?? null,
      name: r.fileName,
      folder: r.folder,
    });
  }

  saveExport(fileName: string, bytes: Uint8Array, folder: string | null): Promise<string> {
    return invoke<string>('song_export_write', bytes, {
      headers: { 'x-file-name': encodeURIComponent(fileName), ...(folder ? { 'x-folder': encodeURIComponent(folder) } : {}) },
    });
  }
}

/** Synchronous reads from a cache; writes go through to disk in the background. */
export class TauriStore implements KeyValueStore {
  private cache = new Map<string, unknown>();
  private writes = new Map<string, Promise<boolean>>();

  static async create(preload: string[]): Promise<TauriStore> {
    const store = new TauriStore();
    await Promise.all(preload.map((k) => store.load(k)));
    return store;
  }

  async load(key: string): Promise<void> {
    if (this.cache.has(key)) return;
    this.cache.set(key, (await invoke<unknown>('kv_get', { key })) ?? undefined);
  }

  get(key: string): unknown {
    return this.cache.get(key);
  }

  set(key: string, value: unknown): void {
    this.cache.set(key, value);
    this.writes.set(
      key,
      invoke('kv_set', { key, value }).then(
        () => true,
        (e) => {
          console.error(`saving ${key} failed`, e);
          return false;
        },
      ),
    );
  }

  stored(key: string): Promise<boolean> {
    return this.writes.get(key) ?? Promise.resolve(true);
  }
}

/** The account's session token, in Windows Credential Manager (account.rs, docs/28 §5). */
export class TauriTokens implements TokenStore {
  async get(name: 'session' | 'revoke'): Promise<string | null> {
    return (await invoke<string | null>('account_secret_get', { name })) ?? null;
  }
  async set(name: 'session' | 'revoke', value: string | null): Promise<void> {
    await invoke('account_secret_set', { name, value });
  }
  /** The data export goes to a JSON file in Downloads/Fretline. */
  saveExport(text: string): Promise<string> {
    return invoke<string>('account_export_save', { text });
  }
  openPage(url: string): Promise<void> {
    return invoke('account_open_page', { url });
  }
}

/** Heartbeat state goes to the Rust shell, which writes runtime/app.json; MCP commands come back. */
export class TauriRuntime implements RuntimeBridge {
  private last = '';

  constructor(readonly opensSong = false) {}

  static async create(): Promise<TauriRuntime> {
    return new TauriRuntime(await invoke<boolean>('opens_song').catch(() => false));
  }

  onOpenFiles(fn: (files: NamedSource[]) => void): void {
    let busy = Promise.resolve();
    const take = () =>
      (busy = busy.then(async () => {
        const paths = await invoke<string[]>('open_files_take');
        const files: NamedSource[] = [];
        for (const path of paths) {
          try {
            // Read in pieces (a bundle with takes is gigabytes); only the size comes now.
            const size = await invoke<number>('open_file_size', { path });
            files.push({
              name: path.split(/[\\/]/).pop() || 'song.fretline',
              size,
              read: async (start, end) => new Uint8Array(await invoke<ArrayBuffer>('open_file_read', { path, start, end })),
            });
          } catch (e) {
            console.error(`reading ${path} failed`, e);
          }
        }
        if (files.length) fn(files);
      }));
    void listen('open-files', () => void take());
    void take();
  }

  report(state: RuntimeState): void {
    const key = JSON.stringify(state);
    if (key === this.last) return;
    this.last = key;
    invoke('runtime_report', { ui: state }).catch((e) => console.error('runtime_report failed', e));
  }

  connectInfo(): Promise<ConnectInfo> {
    return invoke<ConnectInfo>('mcp_info');
  }

  installServer(): Promise<ConnectInfo> {
    return invoke<ConnectInfo>('mcp_install');
  }

  openClaudeExtension(): Promise<ExtensionResult> {
    return invoke<ExtensionResult>('mcp_open_extension');
  }

  revealClaudeExtension(): Promise<void> {
    return invoke('mcp_reveal_extension');
  }

  checkForUpdate(): Promise<UpdateInfo | null> {
    return invoke<UpdateInfo | null>('update_check');
  }

  async downloadUpdate(onProgress: (p: UpdateProgress) => void): Promise<void> {
    const unlisten = await listen<UpdateProgress>('update:progress', (e) => onProgress(e.payload));
    try {
      await invoke('update_download');
    } finally {
      unlisten();
    }
  }

  installUpdate(): Promise<void> {
    return invoke('update_install');
  }

  sharedWrite(id: string, text: string): Promise<void> {
    return invoke('runtime_shared_write', { id, text });
  }

  sharedClear(): Promise<void> {
    return invoke('runtime_shared_clear');
  }

  onServerUpdated(fn: (version: string) => void): void {
    void listen<string>('mcp:updated', (e) => fn(e.payload));
  }

  onCommands(fn: (opens: OpenCommand[], audio: AudioCommand[], control: ControlCommand[]) => void): void {
    let busy = false;
    const take = async () => {
      if (busy) return;
      busy = true;
      try {
        const raw = await invoke<unknown[]>('runtime_take_commands');
        const opens = raw.map(parseOpenCommand).filter((c): c is OpenCommand => c !== null);
        const audio = raw.map(parseAudioCommand).filter((c): c is AudioCommand => c !== null);
        const control = raw.map(parseControlCommand).filter((c): c is ControlCommand => c !== null);
        if (opens.length || audio.length || control.length) fn(opens, audio, control);
      } catch (e) {
        console.error('runtime_take_commands failed', e);
      } finally {
        busy = false;
      }
    };
    void listen('runtime:commands', () => void take());
    void take();
  }
}

/** Practice logs in `<data dir>/stats/<id>.jsonl` (+ `.summary.json`), written by the Rust shell. */
export class TauriStats implements StatsBackend {
  append(songId: string, text: string): Promise<number> {
    return invoke<number>('stats_append', { id: songId, text });
  }
  read(songId: string): Promise<string> {
    return invoke<string>('stats_read', { id: songId });
  }
  readSummary(songId: string): Promise<string> {
    return invoke<string>('stats_read_summary', { id: songId });
  }
  compact(songId: string, summary: string, dropBytes: number): Promise<void> {
    return invoke('stats_compact', { id: songId, summary, dropBytes });
  }
  lastPracticed(): Promise<Record<string, number>> {
    return invoke<Record<string, number>>('stats_last_practiced');
  }
}

/** Ask `mayClose` before the main window closes: it saves what is left, and false keeps the window open. */
export async function beforeClose(mayClose: () => Promise<boolean>): Promise<void> {
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  await getCurrentWindow().onCloseRequested(async (event) => {
    const ok = await mayClose().catch((e: unknown) => {
      console.error(e);
      return true;
    });
    if (!ok) event.preventDefault();
  });
}

/** SoundFonts in `<data dir>/soundfonts/` (src-tauri/src/soundfonts.rs). */
export class TauriSoundFonts implements SoundFontBackend {
  list(): Promise<SoundFontFile[]> {
    return invoke<SoundFontFile[]>('soundfont_list');
  }
  async read(name: string): Promise<Uint8Array> {
    return new Uint8Array(await invoke<ArrayBuffer>('soundfont_read', { name }));
  }
  add(name: string, bytes: Uint8Array): Promise<string> {
    return invoke<string>('soundfont_import', bytes, { headers: { 'x-file-name': encodeURIComponent(name) } });
  }
  async remove(name: string): Promise<void> {
    await invoke('soundfont_remove', { name });
  }
  async downloadPack(onProgress: (fraction: number) => void): Promise<string> {
    const stop = await listen<[number, number]>('soundfont:progress', (e) => onProgress(e.payload[1] ? e.payload[0] / e.payload[1] : 0));
    try {
      return await invoke<string>('soundfont_download_pack');
    } finally {
      stop();
    }
  }
}

// ── Recording (docs/16) ──────────────────────────────────────────────────

/** Native input capture and the files of a song's recordings/ folder, through the Rust shell. */
export class TauriRecorder implements RecorderBackend {
  inputs(): Promise<InputDevice[]> {
    return invoke<InputDevice[]>('audio_inputs');
  }

  open(device: string | null, channel: InputChannel): Promise<OpenedInput> {
    return invoke<OpenedInput>('input_open', { device, channel: String(channel) });
  }

  close(): Promise<void> {
    return invoke('input_close');
  }

  clockNow(): Promise<number> {
    return invoke<number>('audio_clock_now');
  }

  begin(spoolId?: string): Promise<number> {
    return invoke<number>('record_begin', { spool: spoolId ?? null });
  }

  spoolMeta(id: string, meta: string): Promise<void> {
    return invoke('record_spool_meta', { id, meta });
  }

  spools(): Promise<SpoolEntry[]> {
    return invoke<SpoolEntry[]>('record_spools');
  }

  spoolRead(id: string): Promise<ArrayBuffer> {
    return invoke<ArrayBuffer>('record_spool_read', { id });
  }

  spoolDiscard(id: string): Promise<void> {
    return invoke('record_spool_discard', { id });
  }

  inputReport(): Promise<DeviceReport[]> {
    return invoke<DeviceReport[]>('record_input_report');
  }

  async faults(): Promise<InputFault[]> {
    return (await invoke<unknown[]>('record_faults')).map(toFault);
  }

  async end(): Promise<{ info: RecordingInfo; samples: ArrayBuffer }> {
    const info = await invoke<RecordingInfo>('record_end');
    const samples = await invoke<ArrayBuffer>('record_samples');
    return { info, samples };
  }

  async activations(audio: Float32Array): Promise<Activations> {
    const body = new Uint8Array(audio.buffer, audio.byteOffset, audio.byteLength);
    const buf = await invoke<ArrayBuffer>('transcribe_activations', body);
    const frames = new DataView(buf).getUint32(0, true);
    const all = f32FromBytes(new Uint8Array(buf, 4));
    const n = frames * 88;
    return { frames, note: all.subarray(0, n), onset: all.subarray(n, 2 * n) };
  }

  onLevel(fn: (l: InputLevel) => void): Promise<() => void> {
    return listen<InputLevel>('recorder:level', (e) => fn(e.payload));
  }

  onError(fn: (fault: InputFault) => void): Promise<() => void> {
    return listen<unknown>('recorder:error', (e) => fn(toFault(e.payload)));
  }

  /** A file in the song's recordings/ folder, or null if it doesn't exist. */
  async read(songId: string, file: string): Promise<Uint8Array | null> {
    try {
      return new Uint8Array(await invoke<ArrayBuffer>('recording_read', { id: songId, file }));
    } catch (e) {
      if (String(e) === 'not found') return null;
      throw e instanceof Error ? e : new Error(String(e));
    }
  }

  write(songId: string, file: string, bytes: Uint8Array): Promise<void> {
    return invoke('recording_write', bytes, { headers: { 'x-song-id': songId, 'x-file': file } });
  }

  async readTakeFlac(songId: string, file: string): Promise<Uint8Array | null> {
    try {
      return new Uint8Array(await invoke<ArrayBuffer>('recording_read_flac', { id: songId, file }));
    } catch (e) {
      if (String(e) === 'not found') return null;
      throw e instanceof Error ? e : new Error(String(e));
    }
  }

  writeTakeFlac(songId: string, file: string, flac: Uint8Array): Promise<void> {
    return invoke('recording_write_flac', flac, { headers: { 'x-song-id': songId, 'x-file': file } });
  }

  delete(songId: string, file: string): Promise<void> {
    return invoke('recording_delete', { id: songId, file });
  }

  openWrite(songId: string, file: string): Promise<ChunkSink> {
    return uploadSink('recording', songId, file);
  }

  sizes(songId: string): Promise<Record<string, number>> {
    return invoke<Record<string, number>>('recording_sizes', { id: songId });
  }

  exportDir(title: string, stamp: string, parent: string | null): Promise<string> {
    return invoke<string>('export_dir', { title, stamp, parent });
  }

  exportDefaultFolder(): Promise<string> {
    return invoke<string>('export_default_folder');
  }

  pickExportFolder(current: string | null): Promise<string | null> {
    return invoke<string | null>('export_pick_folder', { current });
  }

  exportWrite(dir: string, name: string, bytes: Uint8Array): Promise<string> {
    return invoke<string>('export_write', bytes, {
      headers: { 'x-dir': encodeURIComponent(dir), 'x-file-name': encodeURIComponent(name) },
    });
  }

  reveal(path: string): Promise<void> {
    return invoke('export_reveal', { path });
  }
}

/** Backing tracks (docs/26): files are copied, decoded and checked in Rust; decoded audio comes back in chunks. */
export class TauriBacking implements BackingBackend {
  async pickFile(): Promise<{ path: string; name: string } | null> {
    const path = await invoke<string | null>('backing_pick_file');
    return path ? { path, name: path.split(/[\\/]/).pop() || path } : null;
  }

  async stage(songId: string, src: BackingSource, onProgress?: (fraction: number) => void): Promise<string> {
    try {
      if ('path' in src) return await invoke<string>('backing_import_path', { id: songId, path: src.path });
      const token = await invoke<string>('backing_import_begin', { id: songId, name: src.name });
      const CHUNK = 4 << 20;
      try {
        for (let at = 0; at < src.file.size; at += CHUNK) {
          const bytes = new Uint8Array(await src.file.slice(at, at + CHUNK).arrayBuffer());
          await invoke('backing_import_chunk', bytes, { headers: { 'x-token': token } });
          onProgress?.(Math.min(1, (at + CHUNK) / src.file.size));
        }
      } catch (e) {
        void invoke('backing_import_cancel', { token });
        throw e;
      }
      return token;
    } catch (e) {
      throw BackingImportError.from(e);
    }
  }

  async finish(token: string, keepPartial: boolean): Promise<ImportedFile> {
    try {
      return await invoke<ImportedFile>('backing_import_finish', { token, keepPartial });
    } catch (e) {
      throw BackingImportError.from(e);
    }
  }

  cancel(token: string): Promise<void> {
    return invoke('backing_import_cancel', { token });
  }

  async read(songId: string, file: string): Promise<Uint8Array | null> {
    try {
      return new Uint8Array(await invoke<ArrayBuffer>('backing_read', { id: songId, file }));
    } catch (e) {
      if (String(e).includes('not found')) return null;
      throw e;
    }
  }

  openWrite(songId: string, file: string): Promise<ChunkSink> {
    return uploadSink('backing', songId, file);
  }

  writeIndex(songId: string, text: string): Promise<void> {
    return invoke('backing_write_index', new TextEncoder().encode(text), { headers: { 'x-song-id': songId } });
  }

  delete(songId: string, file: string): Promise<void> {
    return invoke('backing_delete', { id: songId, file });
  }

  sizes(songId: string): Promise<Record<string, number>> {
    return invoke<Record<string, number>>('backing_sizes', { id: songId });
  }

  async decode(songId: string, file: string, frames: number, onProgress?: (fraction: number) => void): Promise<AudioBuffer> {
    const { handle, sampleRate, channels } = await invoke<{ handle: number; sampleRate: number; channels: number }>('backing_open', {
      id: songId,
      file,
    });
    // Import decoded the same file with the same decoder, so `frames` is exact; extra frames are dropped.
    const length = Math.max(1, Math.round(frames));
    const out = new AudioBuffer({ length, sampleRate, numberOfChannels: channels });
    let at = 0;
    try {
      while (at < length) {
        const buf = await invoke<ArrayBuffer>('backing_stream_read', { handle, maxFrames: 1 << 20 });
        const n = new DataView(buf).getUint32(0, true);
        if (!n) break;
        const all = f32FromBytes(new Uint8Array(buf, 4));
        const take = Math.min(n, length - at);
        for (let c = 0; c < channels; c++) out.copyToChannel(all.subarray(c * n, c * n + take) as Float32Array<ArrayBuffer>, c, at);
        at += take;
        onProgress?.(at / length);
      }
    } finally {
      void invoke('backing_stream_close', { handle });
    }
    return out;
  }
}

/** Logs, crash log and the mail opener for Report a problem (diag.rs, docs/30). */
export class TauriDiagnostics implements DiagnosticsBackend {
  log(level: LogLevel, message: string): void {
    // Never console.error here: that would come straight back as another log line.
    invoke('diag_log', { level, message }).catch(() => {});
  }
  read(): Promise<DesktopSnapshot> {
    return invoke<DesktopSnapshot>('diag_read');
  }
  revealLogs(): Promise<void> {
    return invoke('diag_reveal_logs');
  }
  openMail(url: string): Promise<void> {
    return invoke('diag_open_mail', { url });
  }
}
