/**
 * Import check (docs/01 principle 2: nothing invalid enters the library).
 * Song JSON goes through the validator; GP, MusicXML and alphaTex are parsed
 * once by alphaTab. Also returns the title stored in the file, so an import is
 * listed under its real name right away instead of after its first open.
 */
import { validate } from '@fretline/song-core';
import { formatOf } from './library.ts';
import { LIMITS } from './bundle.ts';
import { PRODUCT_NAME } from '../product.ts';
import { inflate, readZip } from './zip.ts';

export type ImportCheck = { ok: true; title?: string; artist?: string } | { ok: false; reason: string };

const KIND: Record<'atex' | 'gp' | 'musicxml', string> = {
  atex: 'an alphaTex file',
  gp: 'a Guitar Pro file',
  musicxml: 'a MusicXML file',
};

/** What a zipped song (`.gp`, `.mxl`) may unpack to, all its files together. */
export const MAX_UNPACKED = 128 * 1024 * 1024;

const LOCAL_HEADER = 0x04034b50;

/**
 * alphaTab unpacks every file of a zip before it looks at any, with a limit per file but none on how
 * many, so what they add up to is counted first. It goes by the file's content, not its name, and
 * reads the files one after another from the start by their own headers, so this walks them the same
 * way. Where the walk can't follow, alphaTab decides as long as the rest of the file is too small to
 * unpack past the limit, whatever is in it; else the file is refused.
 */
async function unpackProblem(bytes: Uint8Array): Promise<'large' | 'damaged' | null> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (at: number) => (at + 4 <= bytes.length ? view.getUint32(at, true) : 0);
  let total = 0;
  let at = 0;
  // Deflate makes at most 1032 bytes of one.
  const cannotFollow = () => ((bytes.length - at) * 1032 <= MAX_UNPACKED - total ? null : 'damaged');
  let listed: Map<number, number> | undefined;
  while (u32(at) === LOCAL_HEADER) {
    if (at + 30 > bytes.length) return cannotFollow();
    const described = view.getUint16(at + 6, true) & 8;
    const method = view.getUint16(at + 8, true);
    // alphaTab stops at a method it doesn't know.
    if (method !== 0 && method !== 8) return null;
    const nameLength = view.getInt16(at + 26, true);
    const extraLength = view.getInt16(at + 28, true);
    if (nameLength < 0 || extraLength < 0) return cannotFollow();
    const start = at + 30 + nameLength + extraLength;
    // alphaTab reads a stored file by its unpacked size.
    let length: number | undefined = u32(at + (method === 0 ? 22 : 18));
    // Packed, with the size written after the data: only the zip's directory says where it ends.
    if (method === 8 && described) {
      listed ??= await packedSizes(bytes);
      length = listed.get(at);
    }
    if (length === undefined || start + length > bytes.length) return cannotFollow();
    if (method === 0) total += length;
    else {
      try {
        total += (await inflate(bytes.subarray(start, start + length), MAX_UNPACKED - total)).length;
      } catch (e) {
        return /too large/.test((e as Error).message) ? 'large' : cannotFollow();
      }
    }
    if (total > MAX_UNPACKED) return 'large';
    at = start + length;
    // The optional sizes after the data, with or without their signature.
    if (described) at += u32(at) === 0x08074b50 ? 16 : 12;
  }
  return null;
}

/** Packed size by where each file starts, from the zip's directory; empty when it can't be read. */
async function packedSizes(bytes: Uint8Array): Promise<Map<number, number>> {
  try {
    return new Map((await readZip(bytes, 0xffff, true)).map((e) => [e.offset, e.packedSize]));
  } catch {
    return new Map();
  }
}

/**
 * alphaTab makes one thing per string or staff the file asks for while it reads, so a damaged
 * count of thousands of millions freezes it: that has to be seen before the file is read.
 */
const HUGE_COUNT = /<(staff-lines|staves)>\s*\+?(?!0*(?:[1-5]?[0-9]|6[0-4])\s*<)\d/;

async function hasHugeCount(bytes: Uint8Array): Promise<boolean> {
  const huge = (b: Uint8Array) => HUGE_COUNT.test(new TextDecoder(b[0] === 0xff || b[0] === 0xfe ? 'utf-16' : 'utf-8').decode(b));
  // A .mxl file is a zip with the XML inside.
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return huge(bytes);
  try {
    for (const e of await readZip(bytes)) if (huge(await e.read(64 * 1024 * 1024))) return true;
  } catch {
    /* alphaTab's own reader decides whether it is a file it can open */
  }
  return false;
}

/** Why a song file of this size is not imported, or null. Ask before reading the file into memory. */
export function songTooLarge(size: number): string | null {
  if (size <= LIMITS.song) return null;
  const mb = (n: number) => Math.ceil(n / (1024 * 1024));
  return `the file is ${mb(size)} MB, and a song file can be at most ${mb(LIMITS.song)} MB`;
}

/**
 * Whether alphaTab can be given the file at all: `large` unpacks to too much, `damaged` can't be
 * followed, `counts` asks for more strings or staves than fit in memory.
 */
export async function fileProblem(format: 'atex' | 'gp' | 'musicxml', bytes: Uint8Array): Promise<'large' | 'damaged' | 'counts' | null> {
  // Not for alphaTex: it is read as text, never unzipped.
  const zip = format === 'atex' ? null : await unpackProblem(bytes);
  return zip ?? (format === 'musicxml' && (await hasHugeCount(bytes)) ? 'counts' : null);
}

export async function checkImport(name: string, bytes: Uint8Array): Promise<ImportCheck> {
  const format = formatOf(name);
  if (!format)
    return { ok: false, reason: `${PRODUCT_NAME} opens Guitar Pro (.gp, .gp3–.gp5, .gpx), MusicXML and alphaTex files, and its own songs` };
  if (!bytes.length) return { ok: false, reason: 'the file is empty' };
  const tooLarge = songTooLarge(bytes.length);
  if (tooLarge) return { ok: false, reason: tooLarge };
  if (format === 'json') {
    const result = validate(new TextDecoder().decode(bytes));
    const errors = result.diagnostics.filter((d) => d.severity === 'error');
    if (result.ok && result.song) return { ok: true };
    const first = errors[0];
    const more = errors.length > 1 ? ` (and ${errors.length - 1} more)` : '';
    return { ok: false, reason: first ? `${first.message}${more}` : 'not a valid Song JSON file' };
  }
  const problem = await fileProblem(format, bytes);
  if (problem === 'large')
    return { ok: false, reason: `it unpacks to more than ${MAX_UNPACKED / (1024 * 1024)} MB, far more than a song holds` };
  const unreadable: ImportCheck = {
    ok: false,
    reason: `not ${KIND[format]} ${PRODUCT_NAME} can read. It may be damaged: open it in the program it came from and save it again`,
  };
  if (problem === 'damaged') return unreadable;
  if (problem === 'counts') return { ok: false, reason: 'damaged: it asks for more strings or staves than any instrument has' };
  // alphaTab is loaded lazily (it is large); an import opens the song right after anyway.
  const { inspectFile, TooLongError, DamagedError } = await import('../player/AlphaTabPlayer.ts');
  try {
    const info = inspectFile(format, bytes);
    return { ok: true, title: info.title || undefined, artist: info.artist || undefined };
  } catch (e) {
    if (e instanceof TooLongError || e instanceof DamagedError) return { ok: false, reason: e.message };
    console.warn(`Import check failed for ${name}:`, e);
    return unreadable;
  }
}
