import { expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PRODUCT_NAME } from '../../../product-name.ts';
import { buildManifest, findInstallers } from '../scripts/updater-manifest.ts';

const github = { primary: null, github: 'VilleJokinen/fretline' };
const base = 'https://github.com/VilleJokinen/fretline/releases/download/v0.2.0/';

/** A `.sig` file as `tauri build` writes it: base64 of a minisign signature whose trusted comment names the version. */
const sig = (label: string, version = '0.2.0') =>
  Buffer.from(`untrusted comment: ${label}\ntrusted comment: timestamp:1\tfile:x\tversion:${version}\n`).toString('base64');

/** `.sig` files get `sig()` of their text, for the version in their name. */
async function sigDir(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'fretline-sigs-'));
  for (const [name, body] of Object.entries(files)) {
    const signed = name.endsWith('.sig') ? `${sig(body.trim(), name.match(/_(\d+\.\d+\.\d+)_/)![1])}\n` : body;
    await writeFile(join(dir, name), signed);
  }
  return dir;
}

test('latest.json lists each signed installer and falls back to NSIS', async () => {
  const dir = await sigDir({
    [`${PRODUCT_NAME}_0.2.0_x64-setup.exe.sig`]: 'NSIS-SIG\n',
    [`${PRODUCT_NAME}_0.2.0_x64_en-US.msi.sig`]: 'MSI-SIG',
    [`${PRODUCT_NAME}_0.2.0_universal.app.tar.gz.sig`]: 'MAC-SIG',
    [`${PRODUCT_NAME}_0.2.0_amd64.AppImage.sig`]: 'LINUX-SIG',
    // Signatures of another version, and the .deb (no in-place update), are ignored.
    [`${PRODUCT_NAME}_0.1.0_x64_en-US.msi.sig`]: 'old',
    [`${PRODUCT_NAME}_0.2.0_amd64.deb`]: 'deb',
  });
  try {
    const m = buildManifest('0.2.0', await findInstallers(dir, '0.2.0'), '  notes  ', new Date('2026-12-04T15:00:00.123Z'), github);
    const nsis = { url: `${base}${PRODUCT_NAME}_0.2.0_x64-setup.exe`, signature: sig('NSIS-SIG') };
    const mac = { url: `${base}${PRODUCT_NAME}_0.2.0_universal.app.tar.gz`, signature: sig('MAC-SIG') };
    const linux = { url: `${base}${PRODUCT_NAME}_0.2.0_amd64.AppImage`, signature: sig('LINUX-SIG') };
    expect(m).toEqual({
      version: '0.2.0',
      notes: 'notes',
      pub_date: '2026-12-04T15:00:00Z',
      platforms: {
        'windows-x86_64-nsis': nsis,
        'windows-x86_64-msi': { url: `${base}${PRODUCT_NAME}_0.2.0_x64_en-US.msi`, signature: sig('MSI-SIG') },
        'darwin-aarch64': mac,
        'darwin-x86_64': mac,
        'linux-x86_64-appimage': linux,
        'linux-x86_64': linux,
        'windows-x86_64': nsis,
      },
    });
    expect(await findInstallers(dir, '0.3.0')).toEqual([]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a release can lack a platform, but not Windows', async () => {
  const dir = await sigDir({ [`${PRODUCT_NAME}_0.2.0_x64-setup.exe.sig`]: 'S' });
  try {
    const m = buildManifest('0.2.0', await findInstallers(dir, '0.2.0'), undefined, new Date());
    expect(Object.keys(m.platforms).sort()).toEqual(['windows-x86_64', 'windows-x86_64-nsis']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  expect(() => buildManifest('0.2.0', [], undefined, new Date())).toThrow('no signed Windows installer');
});

test('with an own download host, latest.json points at it', () => {
  const own = { primary: 'https://dl.example.com', github: 'VilleJokinen/fretline' };
  const m = buildManifest(
    '0.2.0',
    [{ target: 'windows-x86_64-nsis', file: `${PRODUCT_NAME}_0.2.0_x64-setup.exe`, signature: 'S' }],
    undefined,
    new Date(),
    own,
  );
  expect(m.platforms['windows-x86_64']!.url).toBe(`https://dl.example.com/releases/v0.2.0/${PRODUCT_NAME}_0.2.0_x64-setup.exe`);
});

test('an MSI-only release falls back to the MSI', async () => {
  const dir = await sigDir({ [`${PRODUCT_NAME}_0.2.0_x64_en-US.msi.sig`]: 'MSI-SIG' });
  try {
    const m = buildManifest('0.2.0', await findInstallers(dir, '0.2.0'), undefined, new Date());
    expect(m.platforms['windows-x86_64']).toEqual({ url: `${base}${PRODUCT_NAME}_0.2.0_x64_en-US.msi`, signature: sig('MSI-SIG') });
    expect(m).not.toHaveProperty('notes');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('two signatures for one target are refused, not guessed between', async () => {
  const dir = await sigDir({ [`${PRODUCT_NAME}_0.2.0_x64-setup.exe.sig`]: 'A', [`${PRODUCT_NAME}-beta_0.2.0_x64-setup.exe.sig`]: 'B' });
  try {
    await expect(findInstallers(dir, '0.2.0')).rejects.toThrow('more than one _0.2.0_x64-setup.exe');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a version that ends like another one is not mixed up with it', async () => {
  const dir = await sigDir({ [`${PRODUCT_NAME}_10.2.0_x64-setup.exe.sig`]: 'TEN', [`${PRODUCT_NAME}_0.2.0_x64-setup.exe.sig`]: 'ZERO' });
  try {
    expect((await findInstallers(dir, '0.2.0')).map((i) => i.signature)).toEqual([sig('ZERO')]);
    expect((await findInstallers(dir, '10.2.0')).map((i) => i.signature)).toEqual([sig('TEN', '10.2.0')]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the command the release workflow runs writes latest.json', async () => {
  const dir = await sigDir({ [`${PRODUCT_NAME}_0.2.0_x64-setup.exe.sig`]: 'NSIS-SIG', 'notes.md': '## What changed\n\n- things\n' });
  const script = join(import.meta.dir, '../scripts/updater-manifest.ts');
  try {
    const out = join(dir, 'latest.json');
    const run = Bun.spawnSync(['bun', script, '0.2.0', dir, out, join(dir, 'notes.md')]);
    expect(run.exitCode).toBe(0);
    const m = JSON.parse(await Bun.file(out).text());
    expect(m.version).toBe('0.2.0');
    expect(m.notes).toBe('## What changed\n\n- things');
    expect(m.platforms['windows-x86_64'].signature).toBe(sig('NSIS-SIG'));
    expect(m.pub_date).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    // Missing arguments: usage and exit code 2, nothing written.
    const bad = Bun.spawnSync(['bun', script, '0.2.0']);
    expect(bad.exitCode).toBe(2);
    expect(bad.stderr.toString()).toContain('usage:');
    // No Windows installer: the job fails instead of publishing a manifest no install can use.
    const none = Bun.spawnSync(['bun', script, '0.3.0', dir, join(dir, 'none.json')]);
    expect(none.exitCode).not.toBe(0);
    expect(await Bun.file(join(dir, 'none.json')).exists()).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('an installer signed for another version, or none, fails the release', async () => {
  const name = `${PRODUCT_NAME}_0.2.0_x64-setup.exe.sig`;
  for (const signature of [sig('old', '0.1.0'), Buffer.from('trusted comment: timestamp:1\tfile:x\n').toString('base64')]) {
    const dir = await sigDir({});
    await writeFile(join(dir, name), signature);
    try {
      await expect(findInstallers(dir, '0.2.0')).rejects.toThrow('not signed for version 0.2.0');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
});
