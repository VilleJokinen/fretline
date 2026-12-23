import { Glob } from 'bun';
import { readFileSync } from 'node:fs';
import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { assetUrls, checkConfig, DOWNLOADS, latestJsonUrls, releaseBases } from '../scripts/downloads.ts';

const github = { primary: null, github: 'VilleJokinen/fretline' };
const own = { primary: 'https://dl.example.com', github: 'VilleJokinen/fretline' };

test('downloads.json is valid', () => {
  expect(() => checkConfig(DOWNLOADS)).not.toThrow();
});

test('without an own host everything comes from GitHub Releases', () => {
  expect(releaseBases(github)).toEqual(['https://github.com/VilleJokinen/fretline/releases/download']);
  expect(assetUrls('v1.0.0', 'Fretline 1.0.0.exe', github)).toEqual([
    'https://github.com/VilleJokinen/fretline/releases/download/v1.0.0/Fretline%201.0.0.exe',
  ]);
  expect(latestJsonUrls(github)).toEqual(['https://github.com/VilleJokinen/fretline/releases/latest/download/latest.json']);
});

test('the own host comes first and GitHub stays as the fallback', () => {
  expect(assetUrls('soundfont-x', 'a.sf2', own)).toEqual([
    'https://dl.example.com/releases/soundfont-x/a.sf2',
    'https://github.com/VilleJokinen/fretline/releases/download/soundfont-x/a.sf2',
  ]);
  expect(latestJsonUrls(own)).toEqual([
    'https://dl.example.com/latest.json',
    'https://github.com/VilleJokinen/fretline/releases/latest/download/latest.json',
  ]);
});

test('a bad primary is refused', () => {
  expect(() => checkConfig({ ...own, primary: 'http://dl.example.com' })).toThrow('https');
  expect(() => checkConfig({ ...own, primary: 'https://dl.example.com/' })).toThrow('end with');
  expect(() => checkConfig({ ...own, github: 'nope' })).toThrow('owner/repo');
});

// The Rust shell sets the updater's endpoints from downloads.json at runtime; tauri.conf.json keeps the same
// list so the plugin's own config never disagrees with it.
test('tauri.conf.json lists the same updater endpoints', async () => {
  const conf = JSON.parse(await readFile(join(import.meta.dir, '../src-tauri/tauri.conf.json'), 'utf8'));
  expect(conf.plugins.updater.endpoints).toEqual(latestJsonUrls());
});

// An address typed into the code would stay on GitHub when downloads.json moves. The About screen's
// links to the source and release notes are pages a person opens, not downloads.
test('no code outside the download config names a GitHub release address', () => {
  const root = join(import.meta.dir, '..');
  const allowed = ['src-tauri/src/downloads.rs', 'src/components/AboutSection.svelte'];
  const found: string[] = [];
  for (const file of new Glob('{src,src-tauri/src}/**/*.{ts,svelte,rs}').scanSync(root)) {
    const path = file.replaceAll('\\', '/');
    if (allowed.includes(path)) continue;
    if (/github\.com\/VilleJokinen|githubusercontent|\/releases\/(latest\/)?download/i.test(readFileSync(join(root, path), 'utf8')))
      found.push(path);
  }
  expect(found).toEqual([]);
});
