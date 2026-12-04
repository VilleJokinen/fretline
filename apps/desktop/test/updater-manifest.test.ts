import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildManifest, findInstallers } from '../scripts/updater-manifest.ts';

test('latest.json lists each signed installer and falls back to NSIS', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fretline-bundle-'));
  try {
    await mkdir(join(dir, 'nsis'));
    await mkdir(join(dir, 'msi'));
    await writeFile(join(dir, 'nsis/Fretline_0.2.0_x64-setup.exe'), 'exe');
    await writeFile(join(dir, 'nsis/Fretline_0.2.0_x64-setup.exe.sig'), 'NSIS-SIG\n');
    await writeFile(join(dir, 'msi/Fretline_0.2.0_x64_en-US.msi'), 'msi');
    await writeFile(join(dir, 'msi/Fretline_0.2.0_x64_en-US.msi.sig'), 'MSI-SIG');
    // Unsigned leftovers from another build are ignored.
    await writeFile(join(dir, 'msi/Fretline_0.1.0_x64_en-US.msi'), 'old');

    const installers = await findInstallers(dir, '0.2.0');
    const m = buildManifest('0.2.0', installers, '  notes  ', new Date('2026-12-04T15:00:00.123Z'));
    const base = 'https://github.com/VilleJokinen/fretline/releases/download/v0.2.0/';
    expect(m).toEqual({
      version: '0.2.0',
      notes: 'notes',
      pub_date: '2026-12-04T15:00:00Z',
      platforms: {
        'windows-x86_64-nsis': { url: `${base}Fretline_0.2.0_x64-setup.exe`, signature: 'NSIS-SIG' },
        'windows-x86_64-msi': { url: `${base}Fretline_0.2.0_x64_en-US.msi`, signature: 'MSI-SIG' },
        'windows-x86_64': { url: `${base}Fretline_0.2.0_x64-setup.exe`, signature: 'NSIS-SIG' },
      },
    });
    expect(await findInstallers(dir, '0.3.0')).toEqual([]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a release without signed installers has no manifest', () => {
  expect(() => buildManifest('0.2.0', [], undefined, new Date())).toThrow('no signed Windows installer');
});
