import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as site from '../../site/src/site.config.ts';
import { PRODUCT_NAME, PUBLIC_NAME, WORKING_NAME } from '../../../product-name.ts';
import { DOCUMENTS, nameProblem, replaceName, SHIPPED_FILES } from '../scripts/rename.ts';

const ROOT = join(import.meta.dir, '../../..');
const read = (f: string) => readFileSync(join(ROOT, f), 'utf8');

describe('files that cannot import the product name', () => {
  test('tauri.conf.json (window, installers, file association; the Rust side reads productName)', () => {
    const conf = JSON.parse(read('apps/desktop/src-tauri/tauri.conf.json'));
    expect(conf.productName).toBe(PRODUCT_NAME);
    expect(conf.app.windows.map((w: { title: string }) => w.title)).toEqual([PRODUCT_NAME]);
    expect(conf.bundle.fileAssociations).toHaveLength(1);
    expect(conf.bundle.fileAssociations[0].name).toBe(`${PRODUCT_NAME} song`);
    expect(conf.bundle.fileAssociations[0].description).toBe(`${PRODUCT_NAME} song bundle`);
  });

  test('the web page, the web manifest and the macOS microphone text', () => {
    expect(read('apps/desktop/index.html')).toContain(`<title>${PRODUCT_NAME}</title>`);
    const manifest = JSON.parse(read('apps/desktop/public/manifest.webmanifest'));
    expect([manifest.name, manifest.short_name]).toEqual([PRODUCT_NAME, PRODUCT_NAME]);
    expect(read('apps/desktop/src-tauri/Info.plist')).toContain(`<string>${PRODUCT_NAME} records your instrument`);
  });

  test('every file the rename script changes exists', () => {
    expect([...SHIPPED_FILES, ...DOCUMENTS].filter((f) => !existsSync(join(ROOT, f)))).toEqual([]);
  });
});

test('the website shows a placeholder until the app has its final name', () => {
  expect(site.WORKING_NAME).toBe(WORKING_NAME);
  expect(PUBLIC_NAME).toBe(PRODUCT_NAME === WORKING_NAME ? null : PRODUCT_NAME);
  expect(site.PRODUCT_NAME).toBe(PUBLIC_NAME ?? 'Product');
});

test('a name must be safe as a folder, a file name and a registry key', () => {
  expect(nameProblem(PRODUCT_NAME)).toBeNull();
  for (const ok of ['Testname', 'Test Name', 'Test-Name 2']) expect(nameProblem(ok)).toBeNull();
  for (const bad of ['', ' Testname', 'Testname ', 'Test  Name', 'Test/Name', 'Test & Name', 'Test’s', 'Tëst', '2Test', 'T'.repeat(31)])
    expect(nameProblem(bad)).not.toBeNull();
});

test('renaming changes whole words only, never an identifier', () => {
  const text = 'Fretline’s Fretline_0.1.0.exe, .fretline, fretline://song, FRETLINE_HOME, Fretlines';
  expect(replaceName(text, 'Fretline', 'Test Name')).toBe(
    'Test Name’s Test Name_0.1.0.exe, .fretline, fretline://song, FRETLINE_HOME, Fretlines',
  );
});
