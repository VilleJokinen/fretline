/**
 * Writes packages/fixtures/import/three-section-song.gp: a Guitar Pro 7 file
 * exported by alphaTab from a valid Song JSON fixture. Used to exercise the
 * app's GP import path without shipping third-party files.
 *
 *   bun packages/fixtures/scripts/generate-gp.ts
 */
import * as alphaTab from '@coderline/alphatab';
import { toAlphaTex, validate } from '../../song-core/src/index.ts';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const result = validate(readFileSync(join(root, 'valid/claude-m0-three-section-song.json'), 'utf8'));
if (!result.ok || !result.song) throw new Error('fixture does not validate');

const settings = new alphaTab.Settings();
const importer = new alphaTab.importer.AlphaTexImporter();
importer.initFromString(toAlphaTex(result.song).tex, settings);
const score = importer.readScore();

const bytes = new alphaTab.exporter.Gp7Exporter().export(score, settings);
mkdirSync(join(root, 'import'), { recursive: true });
writeFileSync(join(root, 'import/three-section-song.gp'), bytes);
console.log(`wrote import/three-section-song.gp (${bytes.length} bytes, ${score.tracks.length} tracks)`);
