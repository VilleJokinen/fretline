// latest.json for the Tauri updater (docs/12#releases), from the signed installers of a release build.
//
// Usage: bun scripts/updater-manifest.ts <version> <bundle dir> <out file> [notes file]
//   <bundle dir> is src-tauri/target/release/bundle, built with tauri.updater.conf.json so every
//   installer has a .sig next to it. The app asks for `windows-x86_64-<installer>` first, so an
//   MSI install keeps updating from the MSI and an NSIS install from the NSIS setup.

import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const REPO = 'VilleJokinen/fretline';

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

export function assetUrl(version: string, file: string): string {
  return `https://github.com/${REPO}/releases/download/v${version}/${encodeURIComponent(file)}`;
}

/** NSIS is the plain `windows-x86_64` fallback: it is the installer the README points to. */
export function buildManifest(version: string, installers: Installer[], notes: string | undefined, now: Date): Manifest {
  const platforms: Manifest['platforms'] = {};
  for (const i of installers) platforms[i.target] = { url: assetUrl(version, i.file), signature: i.signature };
  const fallback = platforms['windows-x86_64-nsis'] ?? platforms['windows-x86_64-msi'];
  if (!fallback) throw new Error('no signed Windows installer found');
  platforms['windows-x86_64'] = fallback;
  const manifest: Manifest = { version, pub_date: now.toISOString().replace(/\.\d{3}Z$/, 'Z'), platforms };
  if (notes?.trim()) manifest.notes = notes.trim();
  return manifest;
}

/** The single `<name><ext>` in `dir` that has a `.sig` next to it, and that signature. */
async function signed(dir: string, ext: string, version: string): Promise<{ file: string; signature: string } | null> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return null;
  }
  const files = names.filter((n) => n.endsWith(ext) && n.includes(`_${version}_`) && names.includes(`${n}.sig`));
  if (files.length > 1) throw new Error(`more than one ${ext} for ${version} in ${dir}: ${files.join(', ')}`);
  const file = files[0];
  if (!file) return null;
  return { file, signature: (await readFile(join(dir, `${file}.sig`), 'utf8')).trim() };
}

export async function findInstallers(bundleDir: string, version: string): Promise<Installer[]> {
  const out: Installer[] = [];
  const nsis = await signed(join(bundleDir, 'nsis'), '-setup.exe', version);
  if (nsis) out.push({ target: 'windows-x86_64-nsis', ...nsis });
  const msi = await signed(join(bundleDir, 'msi'), '.msi', version);
  if (msi) out.push({ target: 'windows-x86_64-msi', ...msi });
  return out;
}

if (import.meta.main) {
  const [version, bundleDir, outFile, notesFile] = process.argv.slice(2);
  if (!version || !bundleDir || !outFile) {
    console.error('usage: bun scripts/updater-manifest.ts <version> <bundle dir> <out file> [notes file]');
    process.exit(2);
  }
  const notes = notesFile ? await readFile(notesFile, 'utf8') : undefined;
  const manifest = buildManifest(version, await findInstallers(bundleDir, version), notes, new Date());
  await writeFile(outFile, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`wrote ${outFile}: ${Object.keys(manifest.platforms).join(', ')}`);
}
