/**
 * Import check (docs/01 principle 2: nothing invalid enters the library).
 * Song JSON goes through the validator; GP, MusicXML and alphaTex are parsed
 * once by alphaTab. Also returns the title stored in the file, so an import is
 * listed under its real name right away instead of after its first open.
 */
import { validate } from '@fretline/song-core';
import { formatOf } from './library.ts';
import { PRODUCT_NAME } from '../product.ts';

export type ImportCheck = { ok: true; title?: string; artist?: string } | { ok: false; reason: string };

const KIND: Record<'atex' | 'gp' | 'musicxml', string> = {
  atex: 'an alphaTex file',
  gp: 'a Guitar Pro file',
  musicxml: 'a MusicXML file',
};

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
  // alphaTab is loaded lazily (it is large); an import opens the song right after anyway.
  const { inspectFile, TooLongError, DamagedError } = await import('../player/AlphaTabPlayer.ts');
  try {
    const info = inspectFile(format, bytes);
    return { ok: true, title: info.title || undefined, artist: info.artist || undefined };
  } catch (e) {
    if (e instanceof TooLongError || e instanceof DamagedError) return { ok: false, reason: e.message };
    console.warn(`Import check failed for ${name}:`, e);
    return {
      ok: false,
      reason: `not ${KIND[format]} ${PRODUCT_NAME} can read. It may be damaged: open it in the program it came from and save it again`,
    };
  }
}
