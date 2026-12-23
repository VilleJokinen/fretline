/**
 * Song bundles (`.fretline`, docs/09#song-bundles): one file to share a song with,
 * optionally, its recorded takes. A zip holding
 *
 *   bundle.json               { format: "fretline.bundle", version: 1, song: {...}, takes }
 *   song.json | source.<ext>  the song file exactly as stored in the library
 *   recordings/takes.json     (optional) the takes index, offsets included
 *   recordings/<take>.wav     (optional) the audio of every take in takes.json
 *   backing/clips.json        (optional) backing tracks (docs/26): clips, offsets, levels
 *   backing/<clip>.<ext>      (optional) each clip's audio as imported, and its .peaks
 *
 * Reading is defensive: only the names above are ever read, nothing is written
 * to disk by path, a path that tries to leave the folder rejects the bundle,
 * and sizes are capped before and during decompression.
 */
import { formatOf } from './library.ts';
import { parseTakes, isTakeFileName, serializeTakes, type TakesFile } from '../recording/takes.ts';
import { bytesSource, readZip, writeZip, type ByteSource, type ZipInput } from './zip.ts';
import { isClipFileName, isPeaksFileName, MAX_BACKING_BYTES, parseClips, serializeClips, type ClipsFile } from '../backing/clips.ts';
import { PRODUCT_NAME } from '../product.ts';

export const BUNDLE_EXT = '.fretline';
export const BUNDLE_FORMAT = 'fretline.bundle';
export const BUNDLE_VERSION = 1;

const MiB = 1024 * 1024;
export const LIMITS = {
  /** The bundle file itself. */
  bundle: 2048 * MiB,
  song: 32 * MiB,
  take: 512 * MiB,
  /** All entries together, uncompressed. */
  total: 2048 * MiB,
  takes: 200,
  entries: 1000,
  /** A backing clip's audio (docs/26), and its peaks cache. */
  backingFile: MAX_BACKING_BYTES,
  peaks: 16 * MiB,
  clips: 100,
};

export interface BundleSong {
  /** `song.json`, or `source.<ext>` for GP, MusicXML and alphaTex songs. */
  fileName: string;
  bytes: Uint8Array;
  title: string;
  artist?: string;
  tags?: string[];
}

export interface BundleContent {
  song: BundleSong;
  /** null: the bundle carries no takes. */
  takes: TakesFile | null;
  /** Take file name → WAV bytes, for every take in `takes`. */
  audio: Map<string, Uint8Array>;
  /** Backing clips and their files (audio and peaks), when the bundle has some. */
  backing?: { clips: ClipsFile; files: Map<string, Uint8Array> } | null;
}

/** Every file a song's backing clips use: audio and peaks, once each. */
export function backingFiles(clips: ClipsFile): string[] {
  return [...new Set(clips.clips.flatMap((c) => (c.peaks ? [c.file, c.peaks] : [c.file])))];
}

/** A file to import that is read in pieces (a `File`, or a path the OS opened). */
export type NamedSource = ByteSource & { name: string };

export const isBundleName = (name: string) => name.toLowerCase().endsWith(BUNDLE_EXT);

/** The song file name inside a bundle for a library song of this stored file name. */
export function songFileName(storedName: string): string {
  const format = formatOf(storedName);
  if (!format) throw new Error(`unsupported song file ${storedName}`);
  if (format === 'json') return 'song.json';
  return `source${storedName.slice(storedName.lastIndexOf('.')).toLowerCase()}`;
}

/** Every take file `takes` refers to, once each. */
export function takeFiles(takes: TakesFile): string[] {
  return [...new Set(Object.values(takes.tracks).flatMap((t) => t.takes.map((k) => k.file)))];
}

/** `<title>.fretline` with characters file systems reject replaced. */
export const bundleFileName = (title: string): string => titleFileName(title, BUNDLE_EXT);

/** `<title><ext>` with characters file systems reject replaced. */
export function titleFileName(title: string, ext: string): string {
  const base = title
    .replace(/[\p{Cc}<>:"/\\|?*]/gu, '_')
    .slice(0, 80)
    .trim()
    .replace(/[. ]+$/, '');
  return `${base && !/^\.+$/.test(base) ? base : 'Untitled'}${ext}`;
}

/** What a bundle without a title is called. */
const UNTITLED_BUNDLE = 'Untitled song';

/**
 * The name to give a song just imported from a bundle, or null to leave it. A file that isn't Song
 * JSON has only the bundle's. Song JSON has its own title, but a bundle from a browser build up to
 * v0.13.0 can hold a song renamed outside its file: the name the sharer saw is the bundle's.
 */
export function nameFromBundle(
  song: BundleSong,
  entry: { format: string; title: string; artist?: string },
): { title: string; artist?: string } | null {
  if (entry.format !== 'json') return song.title !== entry.title || song.artist ? { title: song.title, artist: song.artist } : null;
  if (song.title === UNTITLED_BUNDLE || song.title === entry.title.trim().slice(0, 120).trim()) return null;
  return { title: song.title, artist: entry.artist };
}

/** bundle.json's content. */
export function bundleManifest(song: BundleSong, takeCount: number, now = new Date(), backingCount = 0) {
  return {
    format: BUNDLE_FORMAT,
    version: BUNDLE_VERSION,
    exportedAt: now.toISOString(),
    song: {
      file: songFileName(song.fileName),
      title: song.title,
      ...(song.artist ? { artist: song.artist } : {}),
      ...(song.tags?.length ? { tags: song.tags } : {}),
    },
    takes: takeCount,
    ...(backingCount ? { backing: backingCount } : {}),
  };
}

export const manifestText = (m: ReturnType<typeof bundleManifest>) => JSON.stringify(m, null, 2) + '\n';

/**
 * Build a whole bundle in memory. Only for small bundles (the browser build, tests): the
 * desktop app has the Rust side stream the zip from the files on disk instead
 * (LibraryBackend.shareBundle), because takes add up to gigabytes.
 */
export function buildBundle(c: BundleContent, now = new Date()): Uint8Array {
  const enc = new TextEncoder();
  const fileName = songFileName(c.song.fileName);
  const files = c.takes ? takeFiles(c.takes) : [];
  for (const f of files) if (!c.audio.has(f)) throw new Error(`the audio of a take (${f}) is missing`);
  const entries: ZipInput[] = [
    { name: 'bundle.json', data: enc.encode(manifestText(bundleManifest(c.song, files.length, now, c.backing?.clips.clips.length ?? 0))) },
    { name: fileName, data: c.song.bytes },
  ];
  if (c.takes && files.length) {
    entries.push({ name: 'recordings/takes.json', data: enc.encode(serializeTakes(c.takes)) });
    for (const f of files) entries.push({ name: `recordings/${f}`, data: c.audio.get(f)! });
  }
  if (c.backing?.clips.clips.length) {
    entries.push({ name: 'backing/clips.json', data: enc.encode(serializeClips(c.backing.clips)) });
    for (const f of backingFiles(c.backing.clips)) {
      const data = c.backing.files.get(f);
      if (data) entries.push({ name: `backing/${f}`, data });
      else if (!isPeaksFileName(f)) throw new Error(`a backing track's file (${f}) is missing`);
    }
  }
  return writeZip(entries, now);
}

/** A name that could reach outside the folder it is unpacked into, on any OS. */
function unsafePath(name: string): boolean {
  return (
    name.includes('\\') ||
    name.includes('\0') ||
    name.startsWith('/') ||
    /^[A-Za-z]:/.test(name) ||
    name.split('/').some((seg) => seg === '..' || seg === '.')
  );
}

const isWav = (b: Uint8Array) =>
  b.length >= 12 && String.fromCharCode(...b.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...b.subarray(8, 12)) === 'WAVE';

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** A bundle that has been checked but whose take audio is still in the file. */
export interface OpenedBundle {
  song: BundleSong;
  /** null: the bundle carries no takes. */
  takes: TakesFile | null;
  /** The audio files `takes` names, in a fixed order. */
  files: string[];
  /** Read one take's WAV (checked). Only this one is held in memory; the caller drops it after use. */
  readAudio(file: string): Promise<Uint8Array>;
  /** Backing clips (docs/26), null when there are none. Clips whose audio is missing are left out. */
  backing: ClipsFile | null;
  /** The backing files `backing` names (audio and the peaks that are there). */
  backingFiles: string[];
  /**
   * Hand a take's (`recording`) or backing file's bytes to `onChunk` in pieces, checked at the
   * end (see ZipEntry.stream). For files too big to read whole.
   */
  stream(kind: 'recording' | 'backing', file: string, onChunk: (bytes: Uint8Array) => Promise<void>): Promise<void>;
}

/**
 * Check a bundle and read its song and takes index. The audio stays in the source and is
 * read one take at a time through `readAudio`, so a bundle of many gigabytes imports in
 * the memory of its largest take. Throws an Error with a message for the user when it
 * can't be imported.
 */
export async function openBundle(input: Uint8Array | ByteSource): Promise<OpenedBundle> {
  const src = input instanceof Uint8Array ? bytesSource(input) : input;
  if (src.size > LIMITS.bundle) throw new Error('the bundle is larger than 2 GB');
  const entries = await readZip(src, LIMITS.entries);
  const bad = entries.find((e) => unsafePath(e.name));
  if (bad) throw new Error(`unsafe file path in the bundle: ${bad.name}`);
  const total = entries.reduce((n, e) => n + e.size, 0);
  if (total > LIMITS.total) throw new Error('the bundle unpacks to more than 2 GB');
  const byName = new Map(entries.map((e) => [e.name, e]));
  if (byName.size !== entries.length) throw new Error('the bundle has duplicate files');

  const manifestEntry = byName.get('bundle.json');
  if (!manifestEntry) throw new Error(`not a ${PRODUCT_NAME} song bundle (bundle.json is missing)`);
  let manifest: unknown;
  try {
    manifest = JSON.parse(new TextDecoder().decode(await manifestEntry.read(MiB)));
  } catch (e) {
    throw new Error(e instanceof SyntaxError ? 'bundle.json is not valid JSON' : (e as Error).message, { cause: e });
  }
  if (!isObj(manifest) || manifest.format !== BUNDLE_FORMAT) throw new Error(`not a ${PRODUCT_NAME} song bundle`);
  if (typeof manifest.version !== 'number' || manifest.version > BUNDLE_VERSION)
    throw new Error(`the bundle was made by a newer ${PRODUCT_NAME}; update the app to import it`);
  const meta = isObj(manifest.song) ? manifest.song : {};

  // The song: exactly one song.json or source.<known ext> at the top level.
  const songs = entries.filter(
    (e) => e.name === 'song.json' || (/^source\.[A-Za-z0-9]{1,10}$/.test(e.name) && formatOf(e.name) && formatOf(e.name) !== 'json'),
  );
  if (songs.length === 0) throw new Error('the bundle has no song file');
  if (songs.length > 1) throw new Error('the bundle has more than one song file');
  const songEntry = songs[0]!;
  const songBytes = await songEntry.read(LIMITS.song);
  const str = (x: unknown, max: number) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, max) : undefined);
  const song: BundleSong = {
    fileName: songEntry.name,
    bytes: songBytes,
    title: str(meta.title, 120) ?? UNTITLED_BUNDLE,
    artist: str(meta.artist, 120),
    tags: Array.isArray(meta.tags) ? meta.tags.filter((t): t is string => typeof t === 'string').slice(0, 50) : undefined,
  };

  // Backing clips: only files clips.json names; a clip whose audio is missing is dropped, a
  // missing peaks file is drawn again from the audio.
  let backing: ClipsFile | null = null;
  let backingNames: string[] = [];
  const clipsEntry = byName.get('backing/clips.json');
  if (clipsEntry) {
    const parsed = parseClips(new TextDecoder().decode(await clipsEntry.read(4 * MiB)));
    const clips = parsed.clips
      .filter((c) => isClipFileName(c.file) && byName.has(`backing/${c.file}`))
      .map((c) => (c.peaks && byName.has(`backing/${c.peaks}`) ? c : { ...c, peaks: '' }));
    if (clips.length > LIMITS.clips) throw new Error(`too many backing tracks in the bundle (${clips.length})`);
    if (clips.length) {
      backing = { version: 1, clips };
      backingNames = backingFiles(backing);
    }
  }
  const stream = async (kind: 'recording' | 'backing', f: string, onChunk: (bytes: Uint8Array) => Promise<void>) => {
    const ok = kind === 'recording' ? files.includes(f) : backingNames.includes(f);
    const e = ok ? byName.get(`${kind === 'recording' ? 'recordings' : 'backing'}/${f}`) : undefined;
    if (!e) throw new Error(`${f} is missing from the bundle`);
    const limit = kind === 'recording' ? LIMITS.take : isPeaksFileName(f) ? LIMITS.peaks : LIMITS.backingFile;
    await e.stream(limit, onChunk);
  };

  // Takes: only files takes.json names are read; anything else in recordings/ is ignored.
  const index = byName.get('recordings/takes.json');
  let files: string[] = [];
  if (!index)
    return {
      song,
      takes: null,
      files,
      readAudio: () => Promise.reject(new Error('the bundle has no takes')),
      backing,
      backingFiles: backingNames,
      stream,
    };
  const takes = parseTakes(new TextDecoder().decode(await index.read(4 * MiB)));
  files = takeFiles(takes);
  if (files.length > LIMITS.takes) throw new Error(`too many takes in the bundle (${files.length})`);
  for (const f of files)
    if (!isTakeFileName(f) || !byName.has(`recordings/${f}`)) throw new Error(`the audio of a take (${f}) is missing from the bundle`);
  return {
    song,
    takes: files.length ? takes : null,
    files,
    backing,
    backingFiles: backingNames,
    stream,
    async readAudio(f) {
      const e = files.includes(f) ? byName.get(`recordings/${f}`) : undefined;
      if (!e) throw new Error(`the audio of a take (${f}) is missing from the bundle`);
      const wav = await e.read(LIMITS.take);
      if (!isWav(wav)) throw new Error(`${f} is not a WAV file`);
      return wav;
    },
  };
}

/** Unpack a whole bundle into memory (small bundles, tests). The app imports through `openBundle`. */
export async function readBundle(input: Uint8Array | ByteSource): Promise<BundleContent> {
  const b = await openBundle(input);
  const audio = new Map<string, Uint8Array>();
  for (const f of b.files) audio.set(f, await b.readAudio(f));
  let backing: BundleContent['backing'] = null;
  if (b.backing) {
    const files = new Map<string, Uint8Array>();
    for (const f of b.backingFiles) {
      const parts: Uint8Array[] = [];
      await b.stream('backing', f, async (bytes) => void parts.push(bytes.slice()));
      files.set(f, concat(parts));
    }
    backing = { clips: b.backing, files };
  }
  return { song: b.song, takes: b.takes, audio, backing };
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** File name for the import check and the library: the title with the song file's extension. */
export function importName(song: BundleSong): string {
  const ext = song.fileName.slice(song.fileName.lastIndexOf('.'));
  return bundleFileName(song.title).slice(0, -BUNDLE_EXT.length) + ext;
}
