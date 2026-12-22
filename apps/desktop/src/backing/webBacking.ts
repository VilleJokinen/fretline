/**
 * Browser build of backing tracks (docs/26 B7): files live in IndexedDB as Blobs, decoding is
 * the browser's own `decodeAudioData` and peaks are computed here. The desktop app does this in
 * Rust (platform/tauri.ts TauriBacking).
 *
 * Differences from the desktop: the file is held whole in memory while it is decoded, the
 * decoded audio is at DECODE_RATE (the browser resamples), a damaged file can't be partly kept,
 * and site data can be evicted by the browser (we ask for persistent storage on first import).
 */
import type { ChunkSink } from '../library/zip.ts';
import { BackingImportError, computePeaks, encodePeaks, type BackingBackend, type BackingSource } from './backend.ts';
import { MAX_BACKING_BYTES, MAX_BACKING_MS, backingExt, isClipFileName, isPeaksFileName, type ImportedFile } from './clips.ts';

const DB = 'fretline-backing';
const STORE = 'files';
/** Rate clips are decoded at, on import and for playback alike, so `frames` always matches. */
export const DECODE_RATE = 48_000;

const CODECS: Record<string, string> = {
  mp3: 'mp3',
  wav: 'pcm',
  flac: 'flac',
  ogg: 'vorbis',
  oga: 'vorbis',
  m4a: 'aac',
  mp4: 'aac',
  aac: 'aac',
};

function idb<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(STORE, mode);
      const req = run(tx.objectStore(STORE));
      tx.oncomplete = () => {
        open.result.close();
        resolve(req.result);
      };
      tx.onerror = tx.onabort = () => {
        open.result.close();
        reject(tx.error);
      };
    };
  });
}

const key = (songId: string, file: string) => `${songId}/${file}`;

/** A sortable, unique id in the same alphabet as the desktop's ULIDs. */
function newId(): string {
  const A = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let t = Date.now();
  let time = '';
  for (let i = 0; i < 10; i++, t = Math.floor(t / 32)) time = A[t % 32]! + time;
  const rand = crypto.getRandomValues(new Uint8Array(16));
  return time + Array.from(rand, (b) => A[b % 32]).join('');
}

async function decodeBlob(blob: Blob): Promise<AudioBuffer> {
  const bytes = await blob.arrayBuffer();
  return new OfflineAudioContext(1, 1, DECODE_RATE).decodeAudioData(bytes);
}

export class WebBacking implements BackingBackend {
  private staged = new Map<string, { songId: string; file: Blob; ext: string }>();
  private persisted = false;

  async stage(songId: string, src: BackingSource, onProgress?: (fraction: number) => void): Promise<string> {
    if (!('file' in src)) throw new BackingImportError('failed', 'the browser can only import files you pick or drop');
    const ext = backingExt(src.name);
    if (!ext) throw new BackingImportError('unsupported', '');
    if (src.file.size > MAX_BACKING_BYTES) throw new BackingImportError('too-large', '', src.file.size);
    const token = newId();
    this.staged.set(token, { songId, file: src.file, ext });
    onProgress?.(1);
    return token;
  }

  async finish(token: string): Promise<ImportedFile> {
    const s = this.staged.get(token);
    if (!s) throw new BackingImportError('failed', 'the import was cancelled');
    this.staged.delete(token);
    let buf: AudioBuffer;
    try {
      buf = await decodeBlob(s.file);
    } catch (e) {
      // Safari has no Ogg Vorbis decoder and reports it as a damaged file: say what is really wrong.
      if (s.ext === 'ogg' || s.ext === 'oga')
        throw new BackingImportError('unsupported', "this browser can't decode Ogg audio; convert it to MP3, M4A, FLAC or WAV");
      throw new BackingImportError(
        e instanceof DOMException && e.name === 'EncodingError' ? 'damaged' : 'unsupported',
        e instanceof Error ? e.message.replace(/\.$/, '') : '',
      );
    }
    const durationMs = (buf.length / buf.sampleRate) * 1000;
    if (durationMs > MAX_BACKING_MS) throw new BackingImportError('too-long', '', undefined, durationMs);
    if (!buf.length) throw new BackingImportError('damaged', 'no audio could be decoded');
    const channels = Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, i) => buf.getChannelData(i));
    const id = newId();
    const file = `${id}.${s.ext}`;
    const peaks = `${id}.peaks`;
    this.persist();
    await idb('readwrite', (st) => {
      st.put(encodePeaks(computePeaks(channels)), key(s.songId, peaks));
      return st.put(s.file, key(s.songId, file));
    });
    return {
      id,
      file,
      peaks,
      codec: CODECS[s.ext] ?? s.ext,
      sampleRate: buf.sampleRate,
      channels: channels.length,
      frames: buf.length,
      durationMs,
      bytes: s.file.size,
      partial: false,
    };
  }

  async cancel(token: string): Promise<void> {
    this.staged.delete(token);
  }

  async read(songId: string, file: string): Promise<Uint8Array | null> {
    const v = await idb<unknown>('readonly', (s) => s.get(key(songId, file)));
    if (v instanceof Blob) return new Uint8Array(await v.arrayBuffer());
    if (v instanceof Uint8Array) return v;
    return typeof v === 'string' ? new TextEncoder().encode(v) : null;
  }

  async writeIndex(songId: string, text: string): Promise<void> {
    JSON.parse(text);
    await idb('readwrite', (s) => s.put(text, key(songId, 'clips.json')));
  }

  async delete(songId: string, file: string): Promise<void> {
    await idb('readwrite', (s) => s.delete(key(songId, file)));
  }

  async openWrite(songId: string, file: string): Promise<ChunkSink> {
    if (!isClipFileName(file) && !isPeaksFileName(file)) throw new Error(`bad backing file name: ${file}`);
    const parts: Uint8Array[] = [];
    let size = 0;
    return {
      write: async (bytes) => {
        size += bytes.length;
        if (size > MAX_BACKING_BYTES) throw new Error(`${file} is larger than the backing track limit`);
        parts.push(bytes.slice());
      },
      close: async () => {
        this.persist();
        // A Blob keeps the parts out of the JS heap once IndexedDB has it.
        await idb('readwrite', (s) => s.put(new Blob(parts as BlobPart[]), key(songId, file)));
        parts.length = 0;
      },
      abort: async () => {
        parts.length = 0;
      },
    };
  }

  async sizes(songId: string): Promise<Record<string, number>> {
    const prefix = `${songId}/`;
    const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
    const keys = await idb('readonly', (s) => s.getAllKeys(range));
    const values = await idb('readonly', (s) => s.getAll(range));
    const out: Record<string, number> = {};
    keys.forEach((k, i) => {
      const v = values[i];
      out[String(k).slice(prefix.length)] = v instanceof Blob ? v.size : typeof v === 'string' ? v.length : 0;
    });
    return out;
  }

  async decode(songId: string, file: string, _frames: number, onProgress?: (fraction: number) => void): Promise<AudioBuffer> {
    const v = await idb<unknown>('readonly', (s) => s.get(key(songId, file)));
    if (!(v instanceof Blob)) throw new Error(`${file} is missing`);
    const buf = await decodeBlob(v);
    onProgress?.(1);
    return buf;
  }

  /** Ask once for storage the browser won't evict under pressure (it may say no). */
  private persist(): void {
    if (this.persisted) return;
    this.persisted = true;
    void navigator.storage?.persist?.().catch(() => false);
  }
}
