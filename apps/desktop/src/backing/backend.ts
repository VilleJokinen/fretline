/**
 * What backing tracks need from the platform (docs/26): the desktop's Rust shell
 * (platform/tauri.ts TauriBacking) or the browser (B7).
 */
import type { ChunkSink } from '../library/zip.ts';
import { MAX_BACKING_BYTES, MAX_BACKING_MS, backingExt, formatBytes, formatDuration, type ImportedFile } from './clips.ts';
import { PRODUCT_NAME } from '../product.ts';

/** A file to import: a path on disk (desktop file picker) or a File (dropped or picked in a browser). */
export type BackingSource = { path: string; name: string } | { file: Blob; name: string };

export interface BackingBackend {
  /** Desktop file picker; absent where the browser's own input is used. */
  pickFile?(): Promise<{ path: string; name: string } | null>;
  /** Copy the source into the song's backing folder. Returns a token for finish/cancel. */
  stage(songId: string, src: BackingSource, onProgress?: (fraction: number) => void): Promise<string>;
  /** Decode the staged file to check it and keep it. Throws BackingImportError. */
  finish(token: string, keepPartial: boolean): Promise<ImportedFile>;
  cancel(token: string): Promise<void>;
  read(songId: string, file: string): Promise<Uint8Array | null>;
  /** Write clips.json. */
  writeIndex(songId: string, text: string): Promise<void>;
  delete(songId: string, file: string): Promise<void>;
  /** Write a backing file (audio or peaks) under its own name, in pieces: bundle import. */
  openWrite(songId: string, file: string): Promise<ChunkSink>;
  /** Size in bytes of each file in the song's backing folder. */
  sizes(songId: string): Promise<Record<string, number>>;
  /**
   * Decode a stored clip file into an AudioBuffer at the file's own rate (Web Audio resamples
   * on playback). `frames` (from clips.json) sizes it up front, so audio is never held twice.
   */
  decode(songId: string, file: string, frames: number, onProgress?: (fraction: number) => void): Promise<AudioBuffer>;
}

export type ImportErrorCode = 'unsupported' | 'too-large' | 'too-long' | 'damaged' | 'failed';

/** Why an import failed, as the Rust side (backing::ImportError) or the browser reports it. */
export class BackingImportError extends Error {
  constructor(
    readonly code: ImportErrorCode,
    readonly detail: string,
    readonly bytes?: number,
    readonly ms?: number,
    readonly atMs?: number,
  ) {
    super(detail);
  }

  /** From a rejected Tauri command: a JSON error, or any other message. */
  static from(e: unknown): BackingImportError {
    if (e instanceof BackingImportError) return e;
    const text = e instanceof Error ? e.message : String(e);
    try {
      const j = JSON.parse(text) as { code?: string; detail?: string; bytes?: number; ms?: number; atMs?: number };
      const codes: ImportErrorCode[] = ['unsupported', 'too-large', 'too-long', 'damaged', 'failed'];
      if (j && codes.includes(j.code as ImportErrorCode))
        return new BackingImportError(j.code as ImportErrorCode, j.detail ?? '', j.bytes, j.ms, j.atMs);
    } catch {
      // Not JSON: a plain failure.
    }
    return new BackingImportError('failed', text);
  }
}

/** The import dialog's text for an error: title and body (docs/26, the mock's error cards). */
export function describeImportError(e: BackingImportError, fileName: string): { title: string; body: string } {
  const ext = fileName.includes('.') ? fileName.split('.').pop()!.toUpperCase() : '';
  switch (e.code) {
    case 'unsupported':
      return {
        title: `“${fileName}” can't be imported`,
        body: `${ext && !backingExt(fileName) ? `${ext} isn't supported. ` : e.detail ? `${capital(e.detail)}. ` : ''}${PRODUCT_NAME} reads MP3, WAV, FLAC, OGG (Vorbis) and M4A (AAC). Convert it with any audio converter, or re-export it from your player, then import it again. DRM-protected files (some store downloads) can't be read either.`,
      };
    case 'too-large':
    case 'too-long': {
      const what = e.code === 'too-large' && e.bytes ? formatBytes(e.bytes) : e.ms ? `${formatDuration(e.ms)} min` : '';
      return {
        title: `“${fileName}” is too big`,
        body: `${what ? `${what}. ` : ''}Backing tracks are limited to ${formatBytes(MAX_BACKING_BYTES)} and ${MAX_BACKING_MS / 60_000} minutes per file, because the whole file is decoded into memory to play in sync (about 21 MB per minute). Cut out the part you play along to (Audacity or similar) and import that.`,
      };
    }
    case 'damaged':
      return {
        title: `Couldn't read “${fileName}”`,
        body: `The file is damaged, or only partly downloaded. Nothing was added to the song.${e.atMs !== undefined ? ` Decode error at ${formatDuration(e.atMs)}${e.detail ? ` (${e.detail})` : ''}.` : ''}`,
      };
    default:
      return { title: `Couldn't import “${fileName}”`, body: e.detail || 'Something went wrong. Nothing was added to the song.' };
  }
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Waveform peaks: min/max pairs (−1 … 1) of the mono mix, one per `framesPerPeak` frames. */
export interface Peaks {
  framesPerPeak: number;
  /** Interleaved min, max as −127 … 127. */
  data: Int8Array;
}

/** Parse a `.peaks` file (backing.rs Peaks::finish). Null if it isn't one. */
export function parsePeaks(bytes: Uint8Array | null): Peaks | null {
  if (!bytes || bytes.length < 16) return null;
  const magic = String.fromCharCode(...bytes.subarray(0, 4));
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (magic !== 'FLPK' || dv.getUint32(4, true) !== 1) return null;
  const framesPerPeak = dv.getUint32(8, true);
  const count = dv.getUint32(12, true);
  if (!framesPerPeak || bytes.length < 16 + count * 2) return null;
  return { framesPerPeak, data: new Int8Array(bytes.buffer, bytes.byteOffset + 16, count * 2) };
}

/** Peaks of decoded audio (the browser computes them itself; same format as Rust's). */
export function computePeaks(channels: Float32Array[], framesPerPeak = 256): Peaks {
  const n = channels[0]?.length ?? 0;
  const count = Math.ceil(n / framesPerPeak);
  const data = new Int8Array(count * 2);
  const q = (v: number) => Math.round(Math.max(-1, Math.min(1, v)) * 127);
  for (let p = 0; p < count; p++) {
    let lo = Infinity;
    let hi = -Infinity;
    const end = Math.min(n, (p + 1) * framesPerPeak);
    for (let i = p * framesPerPeak; i < end; i++) {
      let v = 0;
      for (const ch of channels) v += ch[i]!;
      v /= channels.length;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    data[p * 2] = q(lo);
    data[p * 2 + 1] = q(hi);
  }
  return { framesPerPeak, data };
}

/** Encode peaks as a `.peaks` file. */
export function encodePeaks(p: Peaks): Uint8Array {
  const out = new Uint8Array(16 + p.data.length);
  out.set([0x46, 0x4c, 0x50, 0x4b]);
  const dv = new DataView(out.buffer);
  dv.setUint32(4, 1, true);
  dv.setUint32(8, p.framesPerPeak, true);
  dv.setUint32(12, p.data.length / 2, true);
  out.set(new Uint8Array(p.data.buffer, p.data.byteOffset, p.data.length), 16);
  return out;
}
