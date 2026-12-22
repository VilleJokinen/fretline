// Release assets for the MCP server (docs/05#installing), written to dist/release/:
//   fretline.mcpb                    Claude Desktop extension: the server as plain JS, run by Claude Desktop's own Node
//   fretline-mcp-<os>-<arch>[.exe].gz  standalone binaries (Bun runtime included, so ~100 MB unpacked) for Claude Code
//                                      and other clients; the app's Settings → Claude downloads and unpacks the right one
//   THIRD_PARTY_NOTICES.txt          licences of the bundled packages and the Bun runtime (licenses/notices.ts);
//                                    also inside the .mcpb
//   SHA256SUMS                       checked by the app before it installs a downloaded binary
//
// Usage: bun scripts/release.ts [version]   (default: the app version in tauri.conf.json)
// The <os>-<arch> names match Rust's std::env::consts::{OS, ARCH}, so the app can build the URL without a target triple.

import { $ } from 'bun';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { writeNotices } from '../../../licenses/notices.ts';
import { PRODUCT_NAME } from '../../../product-name.ts';

const root = join(import.meta.dir, '..');
const desktop = join(root, '../../apps/desktop/src-tauri');
const out = join(root, 'dist/release');
const entry = join(root, 'src/index.ts');

const tauriConf = JSON.parse(await readFile(join(desktop, 'tauri.conf.json'), 'utf8')) as { version: string };
const version = process.argv[2] ?? tauriConf.version;
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error(`not a semver version: ${version}`);

/** Bun compile target → asset suffix. x64 uses the baseline builds so CPUs without AVX2 can run them. */
const BINARIES: [target: string, name: string][] = [['bun-windows-x64-baseline', 'windows-x86_64.exe']];

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

// ── Third-party notices ──────────────────────────────────────────────────
writeNotices('mcp', join(root, 'dist/notices'));
await copyFile(join(root, 'dist/notices/THIRD_PARTY_NOTICES.txt'), join(out, 'THIRD_PARTY_NOTICES.txt'));

// ── .mcpb ────────────────────────────────────────────────────────────────
const stage = join(root, 'dist/mcpb');
await rm(stage, { recursive: true, force: true });
await mkdir(join(stage, 'server'), { recursive: true });
await $`bun build ${entry} --target=node --minify --outfile ${join(stage, 'server/index.mjs')}`.cwd(root).quiet();
await copyFile(join(desktop, 'icons/128x128.png'), join(stage, 'icon.png'));
await copyFile(join(out, 'THIRD_PARTY_NOTICES.txt'), join(stage, 'THIRD_PARTY_NOTICES.txt'));
const manifest = {
  manifest_version: '0.3',
  name: 'fretline',
  display_name: PRODUCT_NAME,
  version,
  description: `Write and edit songs in your ${PRODUCT_NAME} library, and open them in the running ${PRODUCT_NAME} app.`,
  long_description:
    `${PRODUCT_NAME} is a guitar practice player. This extension lets Claude write songs as ${PRODUCT_NAME} Song JSON, validate and edit them, ` +
    'read your practice stats, and open a song at a given section in the app. Songs are stored in the same library folder the app uses.',
  author: { name: 'Ville Jokinen', url: 'https://github.com/VilleJokinen' },
  repository: { type: 'git', url: 'https://github.com/VilleJokinen/fretline' },
  homepage: 'https://github.com/VilleJokinen/fretline',
  icon: 'icon.png',
  server: {
    type: 'node',
    entry_point: 'server/index.mjs',
    mcp_config: { command: 'node', args: ['${__dirname}/server/index.mjs'] },
  },
  tools_generated: true,
  prompts_generated: true,
  keywords: ['guitar', 'tabs', 'music', 'practice'],
  license: 'GPL-3.0-or-later',
  compatibility: { platforms: ['win32'], runtimes: { node: '>=20.0.0' } },
};
await writeFile(join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
await $`mcpb validate ${join(stage, 'manifest.json')}`.cwd(root).quiet();
await $`mcpb pack ${stage} ${join(out, 'fretline.mcpb')}`.cwd(root).quiet();

// ── Standalone binaries ──────────────────────────────────────────────────
const bin = join(root, 'dist/bin');
await rm(bin, { recursive: true, force: true });
for (const [target, name] of BINARIES) {
  const file = join(bin, `fretline-mcp-${name}`);
  await $`bun build ${entry} --compile --minify --target=${target} --outfile ${file}`.cwd(root).quiet();
  await writeFile(join(out, `fretline-mcp-${name}.gz`), gzipSync(await readFile(file), { level: 9 }));
}

// ── Checksums ────────────────────────────────────────────────────────────
const lines: string[] = [];
for (const file of (await readdir(out)).sort()) {
  const hash = createHash('sha256')
    .update(await readFile(join(out, file)))
    .digest('hex');
  lines.push(`${hash}  ${file}`);
}
await writeFile(join(out, 'SHA256SUMS'), lines.join('\n') + '\n');
console.log(`release ${version}:\n${lines.map((l) => '  ' + l.slice(66)).join('\n')}\n→ ${out}`);
