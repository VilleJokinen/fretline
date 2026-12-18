/**
 * Backing-track clips of a song: the `backing/clips.json` model (docs/26#model).
 * Pure functions on immutable data; the app writes the result back.
 */

export const MAX_BACKING_BYTES = 200 * 1024 * 1024;
export const MAX_BACKING_MS = 15 * 60 * 1000;
export const BACKING_EXTS = ['mp3', 'wav', 'flac', 'ogg', 'oga', 'm4a', 'mp4', 'aac'] as const;
export const VOLUME_MAX = 1.5;
export const GAIN_RANGE = [-24, 12] as const;
export const FADE_MAX_MS = 10_000;

export interface Clip {
  id: string;
  name: string;
  /** Audio file in the song's backing/ folder, copied untouched. */
  file: string;
  /** Waveform peaks file next to it. */
  peaks: string;
  codec: string;
  sampleRate: number;
  channels: number;
  frames: number;
  durationMs: number;
  bytes: number;
  addedAt: string;
  /** Song time (ms) of the file's first sample. Negative: the file starts before bar 1. */
  offsetMs: number;
  /** Cut from the start / end of the file (ms). Trimming doesn't move the audio. */
  trimInMs: number;
  trimOutMs: number;
  gainDb: number;
  /** Fade in and out (ms) at the edges of what plays. */
  fadeMs: number;
  /** Repeat the trimmed part to the end of the song (loops). */
  repeat: boolean;
  mute: boolean;
  solo: boolean;
  /** Mixer volume 0 … 1.5, like a track's. */
  volume: number;
  /** −1 (left) … 1 (right). */
  pan: number;
  /** Only the readable start of a damaged file was kept. */
  partial?: boolean;
  /** Tempo the user or auto-detect found in the file, for the grid readout (v2 uses it to stretch). */
  fileBpm?: number;
  /** File ms of the file's first beat (marked, tapped or detected): drags snap this point. */
  firstBeatMs?: number;
}

export interface ClipsFile {
  version: 1;
  clips: Clip[];
}

/** What a desktop or web import returns: the stored file and what decoding found. */
export interface ImportedFile {
  id: string;
  file: string;
  peaks: string;
  codec: string;
  sampleRate: number;
  channels: number;
  frames: number;
  durationMs: number;
  bytes: number;
  partial: boolean;
}

export const emptyClips = (): ClipsFile => ({ version: 1, clips: [] });

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isStr = (x: unknown): x is string => typeof x === 'string';
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const exts = BACKING_EXTS.join('|');
export const isClipFileName = (s: string) => new RegExp(`^[A-Za-z0-9_-]{1,64}\\.(${exts})$`).test(s);
export const isPeaksFileName = (s: string) => /^[A-Za-z0-9_-]{1,64}\.peaks$/.test(s);

/** The file's extension, lower case, if it is one Fretline imports. */
export function backingExt(name: string): string | null {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return name.includes('.') && (BACKING_EXTS as readonly string[]).includes(ext) ? ext : null;
}

function parseClip(x: unknown): Clip | null {
  if (!isObj(x) || !isStr(x.id) || !isStr(x.file) || !isClipFileName(x.file)) return null;
  if (!isNum(x.durationMs) || x.durationMs <= 0 || !isNum(x.sampleRate) || x.sampleRate <= 0) return null;
  const dur = x.durationMs;
  const trimInMs = isNum(x.trimInMs) ? clamp(x.trimInMs, 0, dur) : 0;
  const c: Clip = {
    id: x.id,
    name: isStr(x.name) && x.name.trim() ? x.name : 'Backing',
    file: x.file,
    peaks: isStr(x.peaks) && isPeaksFileName(x.peaks) ? x.peaks : '',
    codec: isStr(x.codec) ? x.codec : '',
    sampleRate: x.sampleRate,
    channels: x.channels === 1 ? 1 : 2,
    frames: isNum(x.frames) ? x.frames : Math.round((dur * x.sampleRate) / 1000),
    durationMs: dur,
    bytes: isNum(x.bytes) ? x.bytes : 0,
    addedAt: isStr(x.addedAt) ? x.addedAt : '',
    offsetMs: isNum(x.offsetMs) ? x.offsetMs : 0,
    trimInMs,
    trimOutMs: isNum(x.trimOutMs) ? clamp(x.trimOutMs, 0, dur - trimInMs) : 0,
    gainDb: isNum(x.gainDb) ? clamp(x.gainDb, ...GAIN_RANGE) : 0,
    fadeMs: isNum(x.fadeMs) ? clamp(x.fadeMs, 0, FADE_MAX_MS) : 0,
    repeat: x.repeat === true,
    mute: x.mute === true,
    solo: x.solo === true,
    volume: isNum(x.volume) ? clamp(x.volume, 0, VOLUME_MAX) : 1,
    pan: isNum(x.pan) ? clamp(x.pan, -1, 1) : 0,
  };
  if (x.partial === true) c.partial = true;
  if (isNum(x.fileBpm) && x.fileBpm > 0) c.fileBpm = x.fileBpm;
  if (isNum(x.firstBeatMs) && x.firstBeatMs >= 0 && x.firstBeatMs < dur) c.firstBeatMs = x.firstBeatMs;
  return c;
}

/** Read clips.json leniently: unknown or broken entries are dropped, never thrown on. */
export function parseClips(text: string | null | undefined): ClipsFile {
  if (!text) return emptyClips();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return emptyClips();
  }
  if (!isObj(raw) || !Array.isArray(raw.clips)) return emptyClips();
  const seen = new Set<string>();
  const clips = raw.clips.map(parseClip).filter((c): c is Clip => !!c && !seen.has(c.id) && !!seen.add(c.id));
  return { version: 1, clips };
}

export const serializeClips = (f: ClipsFile): string => JSON.stringify(f, null, 2) + '\n';

/** A clip for a file just imported, named after the file, starting at the song's start. */
export function clipFromImport(f: ImportedFile, fileName: string, now = new Date()): Clip {
  const base = fileName.replace(/^.*[\\/]/, '');
  const name = base.replace(/\.[^.]+$/, '').trim() || 'Backing';
  const c: Clip = {
    id: f.id,
    name,
    file: f.file,
    peaks: f.peaks,
    codec: f.codec,
    sampleRate: f.sampleRate,
    channels: f.channels,
    frames: f.frames,
    durationMs: f.durationMs,
    bytes: f.bytes,
    addedAt: now.toISOString().replace(/\.\d+Z$/, 'Z'),
    offsetMs: 0,
    trimInMs: 0,
    trimOutMs: 0,
    gainDb: 0,
    fadeMs: 0,
    repeat: false,
    mute: false,
    solo: false,
    volume: 1,
    pan: 0,
  };
  if (f.partial) c.partial = true;
  return c;
}

export function addClip(f: ClipsFile, c: Clip): ClipsFile {
  return { ...f, clips: [...f.clips, c] };
}

export function removeClip(f: ClipsFile, id: string): ClipsFile {
  return { ...f, clips: f.clips.filter((c) => c.id !== id) };
}

export type ClipPatch = Partial<
  Omit<Clip, 'id' | 'file' | 'peaks' | 'codec' | 'sampleRate' | 'channels' | 'frames' | 'durationMs' | 'bytes'>
>;

/** Change a clip; values are kept in range (trims inside the file, gain, fade, volume, pan). */
export function updateClip(f: ClipsFile, id: string, patch: ClipPatch): ClipsFile {
  return {
    ...f,
    clips: f.clips.map((c) => {
      if (c.id !== id) return c;
      const n = { ...c, ...patch };
      n.trimInMs = clamp(n.trimInMs, 0, n.durationMs - MIN_CLIP_MS);
      n.trimOutMs = clamp(n.trimOutMs, 0, n.durationMs - n.trimInMs - MIN_CLIP_MS);
      n.gainDb = clamp(n.gainDb, ...GAIN_RANGE);
      n.fadeMs = clamp(n.fadeMs, 0, FADE_MAX_MS);
      n.volume = clamp(n.volume, 0, VOLUME_MAX);
      n.pan = clamp(n.pan, -1, 1);
      n.name = n.name.trim() || c.name;
      return n;
    }),
  };
}

/** Shortest part of a file that trimming leaves. */
export const MIN_CLIP_MS = 50;

/** Clips that can be heard: not muted, and soloed if any clip is. */
export function audibleClips(clips: readonly Clip[]): Clip[] {
  const solo = clips.some((c) => c.solo);
  return clips.filter((c) => !c.mute && (!solo || c.solo));
}

/** Length (ms) of the part of the file that plays once. */
export const playedLength = (c: Clip): number => Math.max(0, c.durationMs - c.trimInMs - c.trimOutMs);

/**
 * Song-time span of a clip: from its first audible sample to its last, or to `songEndMs`
 * when it repeats. Parts before 0 exist but are never played.
 */
export function clipSpan(c: Clip, songEndMs: number): { startMs: number; endMs: number } {
  const startMs = c.offsetMs + c.trimInMs;
  const once = startMs + playedLength(c);
  return { startMs, endMs: c.repeat ? Math.max(once, songEndMs) : once };
}

/**
 * Where in the file (ms) the clip is at song time `songMs`, or null where it is silent.
 * Repeats wrap within the trimmed part.
 */
export function fileTimeAt(c: Clip, songMs: number, songEndMs: number): number | null {
  const { startMs, endMs } = clipSpan(c, songEndMs);
  if (songMs < startMs || songMs >= endMs) return null;
  const len = playedLength(c);
  if (len <= 0) return null;
  const into = songMs - startMs;
  return c.trimInMs + (c.repeat ? into % len : into);
}

/** Linear gain of a clip from its gain (dB) and mixer volume. */
export const clipGain = (c: Clip): number => Math.pow(10, c.gainDb / 20) * c.volume;

/** Total size of a song's backing audio. */
export const clipsBytes = (f: ClipsFile): number => f.clips.reduce((s, c) => s + c.bytes, 0);

/** Format a length in ms as m:ss. */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Bytes as "9.8 MB" / "1.4 GB". */
export function formatBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}
