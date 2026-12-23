/**
 * Import check (docs/01 principle 2: nothing invalid enters the library).
 * Song JSON goes through the validator; GP, MusicXML and alphaTex are parsed
 * once by alphaTab. Also returns the title stored in the file, so an import is
 * listed under its real name right away instead of after its first open.
 */
import { validate } from '@fretline/song-core';
import { formatOf } from './library.ts';
import { PRODUCT_NAME } from '../product.ts';
import { readZip } from './zip.ts';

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
 * reads the files one after another from the start, ignoring the zip's directory: so this walks
 * them the same way, and refuses one the directory doesn't list.
 */
async function unpackProblem(bytes: Uint8Array): Promise<'large' | 'damaged' | null> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (at: number) => (at + 4 <= bytes.length ? view.getUint32(at, true) : 0);
  if (u32(0) !== LOCAL_HEADER) return null;
  try {
    const listed = new Map((await readZip(bytes, 1000, true)).map((e) => [e.offset, e]));
    let total = 0;
    let at = 0;
    while (u32(at) === LOCAL_HEADER) {
      const entry = listed.get(at);
      if (!entry) return 'damaged';
      if (entry.size > MAX_UNPACKED - total) return 'large';
      // Unpacks no further than the size the directory gives, which the line above let through.
      total += (await entry.read(entry.size)).length;
      // alphaTab reads a stored file by the size in its own header.
      if (view.getUint16(at + 8, true) === 0 && u32(at + 22) !== entry.size) return 'damaged';
      const described = view.getUint16(at + 6, true) & 8;
      at += 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true) + entry.packedSize;
      // The optional sizes after the data, with or without their signature.
      if (described) at += u32(at) === 0x08074b50 ? 16 : 12;
    }
    return null;
  } catch {
    return 'damaged';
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

export async function checkImport(name: string, bytes: Uint8Array): Promise<ImportCheck> {
  const format = formatOf(name);
  if (!format)
    return { ok: false, reason: `${PRODUCT_NAME} opens Guitar Pro (.gp, .gp3–.gp5, .gpx), MusicXML and alphaTex files, and its own songs` };
  if (!bytes.length) return { ok: false, reason: 'the file is empty' };
  if (format === 'json') {
    const result = validate(new TextDecoder().decode(bytes));
    const errors = result.diagnostics.filter((d) => d.severity === 'error');
    if (result.ok && result.song) return { ok: true };
    const first = errors[0];
    const more = errors.length > 1 ? ` (and ${errors.length - 1} more)` : '';
    return { ok: false, reason: first ? `${first.message}${more}` : 'not a valid Song JSON file' };
  }
  // Not for alphaTex: it is read as text, never unzipped.
  const zipProblem = format === 'atex' ? null : await unpackProblem(bytes);
  if (zipProblem === 'large')
    return { ok: false, reason: `it unpacks to more than ${MAX_UNPACKED / (1024 * 1024)} MB, far more than a song holds` };
  const unreadable: ImportCheck = {
    ok: false,
    reason: `not ${KIND[format]} ${PRODUCT_NAME} can read. It may be damaged: open it in the program it came from and save it again`,
  };
  if (zipProblem === 'damaged') return unreadable;
  if (format === 'musicxml' && (await hasHugeCount(bytes)))
    return { ok: false, reason: 'damaged: it asks for more strings or staves than any instrument has' };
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
