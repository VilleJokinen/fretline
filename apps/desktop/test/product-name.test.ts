import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as site from '../../site/src/site.config.ts';
import { PRODUCT_NAME, PUBLIC_NAME, WORKING_NAME } from '../../../product-name.ts';
import { DOCUMENTS, nameProblem, replaceName, SHIPPED_FILES } from '../scripts/rename.ts';

const ROOT = join(import.meta.dir, '../../..');
const read = (f: string) => readFileSync(join(ROOT, f), 'utf8');

// Installed copies know the app by its first name. A rename must not change what finds them
// (docs/37-renaming.md#installed-copies-windows); .github/workflows/installer-test.yml runs it.
describe('Windows installers replace a copy under the old name', () => {
  const windows = JSON.parse(read('apps/desktop/src-tauri/tauri.conf.json')).bundle.windows;

  test('the MSI upgrade code is the one Tauri made from the first name', () => {
    const DNS = Buffer.from('6ba7b8109dad11d180b400c04fd430c8', 'hex');
    const hash = createHash('sha1').update(DNS).update('Fretline.exe.app.x64').digest().subarray(0, 16);
    hash[6] = (hash[6]! & 0x0f) | 0x50;
    hash[8] = (hash[8]! & 0x3f) | 0x80;
    const uuid = hash.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
    expect(windows.wix.upgradeCode).toBe(uuid);
  });

  test('the MSI removes the shortcuts of the first name, and only under another one', () => {
    expect(windows.wix.componentGroupRefs).toEqual(['OldName']);
    const wxs = windows.wix.fragmentPaths.map((f: string) => read(`apps/desktop/src-tauri/${f}`)).join('');
    expect(wxs.match(/<Component /g)).toHaveLength(1);
    expect(wxs).toContain('<Condition><![CDATA[WIX_UPGRADE_DETECTED AND ProductName ~<> "Fretline"]]></Condition>');
    expect(wxs).toContain('<![CDATA[OLDNAMEDESKTOPSHORTCUT AND ProductName ~<> "Fretline"]]>');
  });

  test('the NSIS hook looks for the first name, and only under another one', () => {
    const hook = read(`apps/desktop/src-tauri/${windows.nsis.installerHooks}`);
    expect(hook).toContain('!define OLD_PRODUCT_NAME "Fretline"');
    // Everything inside each macro sits in the guard, so an ordinary update can't uninstall itself.
    const macros = [...hook.matchAll(/^!macro (\w+)\r?\n([\s\S]*?)^!macroend/gm)];
    expect(macros.map((m) => m[1])).toEqual(['NSIS_HOOK_PREINSTALL', 'NSIS_HOOK_POSTINSTALL']);
    for (const m of macros) {
      const lines = m[2]!.trim().split(/\r?\n/);
      expect(lines[0]).toBe('!if "${PRODUCTNAME}" != "${OLD_PRODUCT_NAME}"');
      expect(lines.at(-1)!.trim()).toBe('!endif');
      expect(lines.filter((l) => /^\s*!(if|else|endif)/.test(l))).toHaveLength(2);
    }
  });
});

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
