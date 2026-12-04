// Compile fretline-mcp as a Tauri sidecar: apps/desktop/src-tauri/binaries/fretline-mcp-<target triple>[.exe].
// Tauri bundles it next to the app executable as fretline-mcp[.exe] (docs/05#installing).

import { $ } from 'bun';
import { homedir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');

/** rustc's host triple (rustc may only be in ~/.cargo/bin), else a guess from the platform. */
async function hostTriple(): Promise<string> {
  for (const rustc of ['rustc', join(homedir(), '.cargo', 'bin', 'rustc')]) {
    const r = await $`${rustc} -vV`.nothrow().quiet();
    const m = r.exitCode === 0 ? /host: (\S+)/.exec(r.text()) : null;
    if (m) return m[1]!;
  }
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  if (process.platform === 'win32') return `${arch}-pc-windows-msvc`;
  if (process.platform === 'darwin') return `${arch}-apple-darwin`;
  return `${arch}-unknown-linux-gnu`;
}

const triple = process.env.TAURI_ENV_TARGET_TRIPLE || (await hostTriple());
const ext = triple.includes('windows') ? '.exe' : '';
const out = join(root, '../../apps/desktop/src-tauri/binaries', `fretline-mcp-${triple}${ext}`);

await $`bun build ${join(root, 'src/index.ts')} --compile --minify --outfile ${out}`.cwd(root);
console.log(`sidecar: ${out}`);
