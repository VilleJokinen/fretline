/**
 * Export a song as a standard file (docs/03#exported-formats): Guitar Pro, MIDI, alphaTex, or the
 * song's own file. Everything happens on this device, from what the library (or the last copy of a
 * shared song) holds: no server, no account, no plan. alphaTab loads on demand.
 */
import { compact, stripBarIds, toAlphaTex, validate } from '@fretline/song-core';
import { titleFileName } from './bundle.ts';
import type { SongEntry, SongFormat } from './library.ts';
import { PRODUCT_NAME } from '../product.ts';

export type ExportKind = 'gp' | 'midi' | 'atex' | 'original';

/** Said in the Export dialog and in Settings → About and updates; the site says the same in its own words. */
export const EXPORT_PROMISE =
  'Every song you can open here exports as a standard Guitar Pro or MIDI file. That happens on this device: it needs no account, no plan and no server.';

export interface ExportOption {
  kind: ExportKind;
  label: string;
  /** With the dot. */
  ext: string;
  /** What it is for. */
  about: string;
  /** What this format can't hold; shown before exporting. */
  loses?: string;
}

const FALLBACK_EXT: Record<SongFormat, string> = { json: '.json', atex: '.atex', gp: '.gp', musicxml: '.musicxml' };

/** The extension of the song's stored file. */
function storedExt(entry: Pick<SongEntry, 'format' | 'fileName'>): string {
  const dot = entry.fileName?.lastIndexOf('.') ?? -1;
  return dot > 0 ? entry.fileName!.slice(dot).toLowerCase() : FALLBACK_EXT[entry.format];
}

const NOT_IN_TABS = 'tags, difficulty, key, practice notes and drum flams';

/** What a song can be exported as, best for other programs first. */
export function exportOptions(entry: Pick<SongEntry, 'format' | 'fileName'>): ExportOption[] {
  const own = entry.format === 'json';
  const ext = storedExt(entry);
  const out: ExportOption[] = [];
  // A .gp file is already what this would write; the original keeps more.
  if (ext !== '.gp')
    out.push({
      kind: 'gp',
      label: 'Guitar Pro',
      ext: '.gp',
      about: 'The tab with tunings, techniques, tempos and repeats, for Guitar Pro 7 and later and other tab programs.',
      loses: `Detailed bend curves are simplified${own ? `, and ${NOT_IN_TABS} are left out` : ''}.`,
    });
  out.push({
    kind: 'midi',
    label: 'MIDI',
    ext: '.mid',
    about: 'The notes as they play, one track each, for a DAW or notation program.',
    loses: 'MIDI has no tab: strings, frets, technique marks, sections and repeat signs are lost.',
  });
  if (own)
    out.push({
      kind: 'atex',
      label: 'alphaTex',
      ext: '.atex',
      about: 'The tab as readable text, for alphaTab and programs built on it.',
      loses: `${NOT_IN_TABS[0]!.toUpperCase()}${NOT_IN_TABS.slice(1)} are left out.`,
    });
  const original: ExportOption = {
    kind: 'original',
    label: own ? 'Song JSON' : 'Original file',
    ext,
    about: own
      ? `Everything in the song, as ${PRODUCT_NAME} stores it. The format is documented and plain text.`
      : 'The file you imported, unchanged.',
  };
  // The first one is preselected: for a .gp file that is the tab itself, not MIDI, which has none.
  return ext === '.gp' ? [original, ...out] : [...out, original];
}

export interface ExportedSong {
  fileName: string;
  bytes: Uint8Array;
  /** What this particular song lost, for the message after exporting. */
  warnings: string[];
}

async function parseScore(format: SongFormat, data: Uint8Array) {
  const alphaTab = await import('@coderline/alphatab');
  const settings = new alphaTab.Settings();
  settings.core.logLevel = alphaTab.LogLevel.None;
  if (format !== 'json' && format !== 'atex') return alphaTab.importer.ScoreLoader.loadScoreFromBytes(data, settings);
  const importer = new alphaTab.importer.AlphaTexImporter();
  importer.initFromString(format === 'json' ? texOf(data) : new TextDecoder().decode(data), settings);
  return importer.readScore();
}

function songOf(data: Uint8Array) {
  const { song, diagnostics } = validate(new TextDecoder().decode(data));
  if (!song) throw new Error(`the song has an error (${diagnostics[0]?.message ?? 'not valid Song JSON'}). Export it as Song JSON instead`);
  return song;
}
const texOf = (data: Uint8Array) => toAlphaTex(songOf(data)).tex;

/** Build the export in memory. `data` is the song as the library stores it. */
export async function buildSongExport(entry: SongEntry, data: string | Uint8Array, kind: ExportKind): Promise<ExportedSong> {
  const option = exportOptions(entry).find((o) => o.kind === kind);
  if (!option) throw new Error(`this song can't be exported as ${kind}`);
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const fileName = titleFileName(entry.title, option.ext);
  if (kind === 'original') {
    if (entry.source !== 'shared') return { fileName, bytes, warnings: [] };
    // Bar ids only mean something inside the shared song.
    const song = compact(stripBarIds(songOf(bytes)));
    return { fileName, bytes: new TextEncoder().encode(JSON.stringify(song, null, 2) + '\n'), warnings: [] };
  }
  if (kind === 'atex') return { fileName, bytes: new TextEncoder().encode(texOf(bytes)), warnings: [] };
  const score = await parseScore(entry.format, bytes);
  // The library's title and artist: an imported file can be renamed without touching it.
  score.title = entry.title;
  if (entry.artist) score.artist = entry.artist;
  const { exportGuitarPro, exportMidi } = await import('@fretline/song-core/export-score');
  return { fileName, ...(kind === 'gp' ? exportGuitarPro(score) : exportMidi(score)) };
}
