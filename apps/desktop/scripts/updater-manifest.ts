// latest.json for the Tauri updater (docs/12#releases), from the `.sig` files of a release's installers.
//
// Usage: bun scripts/updater-manifest.ts <version> <dir with the .sig files> <out file> [notes file]
//   Each platform's release job uploads its installers with a `.sig` next to them (built with
//   tauri.updater.conf.json); the `manifest` job downloads just the `.sig` files, since the
//   installer's name is the signature's name without `.sig`. The app asks for
//   `windows-x86_64-<installer>` first, so an MSI install keeps updating from the MSI and an
//   NSIS install from the NSIS setup.

import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PRODUCT_NAME } from '../../../product-name.ts';
import { assetUrls, checkConfig, DOWNLOADS } from './downloads.ts';

export interface Installer {
  /** Updater target key, e.g. windows-x86_64-nsis. */
  target: string;
  file: string;
  signature: string;
}

export interface Manifest {
  version: string;
  notes?: string;
  pub_date: string;
  platforms: Record<string, { url: string; signature: string }>;
}

/**
 * latest.json holds one URL per installer: the best host in downloads.json. Once `primary` is set, even the
 * copy of latest.json on GitHub sends installed apps to the own host, which is how they move off GitHub.
 */
export function assetUrl(version: string, file: string, c = DOWNLOADS): string {
  return assetUrls(`v${version}`, file, c)[0]!;
}

/**
 * Release asset name → updater targets. Names are what the release workflow uploads:
 * Tauri's own names, except the macOS tarball, which the workflow renames (Tauri's has no version).
 * The macOS bundle is universal, so Apple Silicon and Intel share one tarball; on Linux only the
 * AppImage updates in place (a .deb is reinstalled by hand). Releases after 0.11.0 carry only Windows
 * installers; the other targets stay so those builds can come back.
 */
const ASSETS: { suffix: (version: string) => string; targets: string[] }[] = [
  { suffix: (v) => `_${v}_x64-setup.exe`, targets: ['windows-x86_64-nsis'] },
  { suffix: (v) => `_${v}_x64_en-US.msi`, targets: ['windows-x86_64-msi'] },
  { suffix: (v) => `_${v}_universal.app.tar.gz`, targets: ['darwin-aarch64', 'darwin-x86_64'] },
  { suffix: (v) => `_${v}_amd64.AppImage`, targets: ['linux-x86_64-appimage', 'linux-x86_64'] },
];

/** NSIS is the plain `windows-x86_64` fallback: it is the installer the README points to. */
export function buildManifest(version: string, installers: Installer[], notes: string | undefined, now: Date, c = DOWNLOADS): Manifest {
  const platforms: Manifest['platforms'] = {};
  for (const i of installers) platforms[i.target] = { url: assetUrl(version, i.file, c), signature: i.signature };
  const fallback = platforms['windows-x86_64-nsis'] ?? platforms['windows-x86_64-msi'];
  if (!fallback) throw new Error('no signed Windows installer found');
  platforms['windows-x86_64'] = fallback;
  const manifest: Manifest = { version, pub_date: now.toISOString().replace(/\.\d{3}Z$/, 'Z'), platforms };
  if (notes?.trim()) manifest.notes = notes.trim();
  return manifest;
}

/** The version in a `.sig` file's trusted comment (base64 of a minisign signature), or null. */
export function signedVersion(signature: string): string | null {
  return (
    Buffer.from(signature, 'base64')
      .toString('utf8')
      .match(/^trusted comment:.*\tversion:([^\t\r\n]+)/m)?.[1] ?? null
  );
}

/** What installer names start with: Tauri uses productName, and GitHub turns spaces in asset names into dots. */
const PREFIXES = [PRODUCT_NAME, PRODUCT_NAME.replaceAll(' ', '.')];

/** One installer per updater target for `version`, from the `<installer>.sig` files in `dir`. */
export async function findInstallers(dir: string, version: string): Promise<Installer[]> {
  const sigs = (await readdir(dir)).filter((n) => n.endsWith('.sig'));
  const out: Installer[] = [];
  for (const { suffix, targets } of ASSETS) {
    const s = suffix(version);
    const found = sigs.filter((n) => PREFIXES.some((p) => n.startsWith(p)) && n.slice(0, -'.sig'.length).endsWith(s));
    if (found.length > 1) throw new Error(`more than one ${s} for ${version}: ${found.join(', ')}`);
    const sig = found[0];
    if (!sig) continue;
    const signature = (await readFile(join(dir, sig), 'utf8')).trim();
    if (signedVersion(signature) !== version)
      throw new Error(`${sig} is not signed for version ${version}: installed apps would refuse the update`);
    for (const target of targets) out.push({ target, file: sig.slice(0, -'.sig'.length), signature });
  }
  return out;
}

if (import.meta.main) {
  const [version, sigDir, outFile, notesFile] = process.argv.slice(2);
  if (!version || !sigDir || !outFile) {
    console.error('usage: bun scripts/updater-manifest.ts <version> <dir with .sig files> <out file> [notes file]');
    process.exit(2);
  }
  checkConfig(DOWNLOADS);
  const notes = notesFile ? await readFile(notesFile, 'utf8') : undefined;
  const manifest = buildManifest(version, await findInstallers(sigDir, version), notes, new Date());
  await writeFile(outFile, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`wrote ${outFile}: ${Object.keys(manifest.platforms).join(', ')}`);
}
