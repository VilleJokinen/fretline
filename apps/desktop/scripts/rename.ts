// Changes the product's display name everywhere it can't be imported from product-name.ts.
//
//   bun run rename "New Name"
//
// Read docs/37-renaming.md first: installed copies need a migration in the same release. This script changes
// text only. It never touches identifiers (data folder, storage keys, file formats), and it leaves CHANGELOG.md
// alone, where the website swaps the working name by itself.

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRODUCT_NAME } from '../../../product-name.ts';

const ROOT = join(import.meta.dir, '../../..');

/** Files that ship the name but can't import it. apps/desktop/test/product-name.test.ts checks each against PRODUCT_NAME. */
export const SHIPPED_FILES = [
  'apps/desktop/index.html',
  'apps/desktop/public/manifest.webmanifest',
  'apps/desktop/src-tauri/tauri.conf.json',
  'apps/desktop/src-tauri/Info.plist',
];

/** Documents people outside the project read, and the two the MCP server hands to Claude (docs/03 and docs/13). */
export const DOCUMENTS = [
  'README.md',
  'CONTRIBUTING.md',
  '.github/ISSUE_TEMPLATE/bug_report.md',
  '.github/workflows/sound-pack.yml',
  'docs/README.md',
  'docs/03-song-format.md',
  'docs/13-authoring-guide.md',
  'docs/33-microsoft-store.md',
  'docs/35-pilot.md',
  'docs/setup-guide.md',
  ...readdirSync(join(ROOT, 'docs/help'))
    .filter((f) => f.endsWith('.md'))
    .map((f) => `docs/help/${f}`),
  'licenses/README.md',
];

/**
 * What is wrong with a name, or null. It becomes a folder (Downloads, the install folder), file names, a registry
 * key, XML and an HTTP header without escaping, so only plain letters, digits, spaces and hyphens are allowed.
 */
export function nameProblem(name: string): string | null {
  if (!/^[A-Za-z][A-Za-z0-9]*([ -][A-Za-z0-9]+)*$/.test(name))
    return 'use plain letters, digits and single spaces or hyphens, starting with a letter';
  if (name.length > 30) return 'at most 30 characters';
  return null;
}

/** Whole words only and case-sensitive, so `.fretline`, `fretline://` and `FRETLINE_HOME` never match. */
export function replaceName(text: string, from: string, to: string): string {
  return text.replace(new RegExp(`(?<![A-Za-z0-9])${from}(?![A-Za-z0-9])`, 'g'), () => to);
}

if (import.meta.main) {
  const name = process.argv[2] ?? '';
  const problem = nameProblem(name);
  if (problem) {
    console.error(`usage: bun run rename "New Name"\n${name ? `"${name}": ${problem}` : ''}`);
    process.exit(2);
  }
  const edit = (file: string, change: (text: string) => string) => {
    const path = join(ROOT, file);
    const before = readFileSync(path, 'utf8');
    const after = change(before);
    if (after === before) return;
    writeFileSync(path, after);
    console.log(`changed ${file}`);
  };
  edit('product-name.ts', (t) => t.replace(/^(export const PRODUCT_NAME: string = ').*(';)/m, (_, a: string, b: string) => a + name + b));
  for (const f of [...SHIPPED_FILES, ...DOCUMENTS]) edit(f, (t) => replaceName(t, PRODUCT_NAME, name));
  console.log(`\nThe name is now "${name}". Next: the checklist in docs/37-renaming.md.`);
}
