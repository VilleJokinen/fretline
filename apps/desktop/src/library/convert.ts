/**
 * Turn an imported Guitar Pro, MusicXML or alphaTex song into Song JSON, so it can be
 * edited (docs/03#imports). alphaTab and the converter load on demand.
 */
import type { ImportResult } from '@fretline/song-core/import-score';
import type { SongFormat } from './library.ts';

export async function convertToSong(format: Exclude<SongFormat, 'json'>, bytes: Uint8Array, title: string): Promise<ImportResult> {
  const alphaTab = await import('@coderline/alphatab');
  const { scoreToSong } = await import('@fretline/song-core/import-score');
  const settings = new alphaTab.Settings();
  settings.core.logLevel = alphaTab.LogLevel.None;
  let score;
  if (format === 'atex') {
    const importer = new alphaTab.importer.AlphaTexImporter();
    importer.initFromString(new TextDecoder().decode(bytes), settings);
    score = importer.readScore();
  } else {
    score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
  }
  return scoreToSong(score, { title });
}
