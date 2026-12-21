// Refreshes licenses/cargo.json: the Rust crates compiled into the desktop app, with their licence
// texts. Run after any Cargo.lock change (`bun run notices:cargo`); licenses/notices.test.ts fails
// until you do. Needs cargo and the crates' sources (any earlier cargo build or `cargo fetch`).
//
// Shipped = reachable from the `fretline` crate through normal dependencies on the Windows target.
// Build scripts' and tests' dependencies, and crates for other platforms, are listed as excluded.

import { $ } from 'bun';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { licenseFiles, resolve } from './files.ts';
import { cargoLockPackages, type CargoCrate, type CargoInventory, standardText, TextTable } from './inventory.ts';

const root = join(import.meta.dir, '..');
const manifest = join(root, 'apps/desktop/src-tauri/Cargo.toml');
export const TARGET = 'x86_64-pc-windows-msvc';

interface Meta {
  packages: {
    id: string;
    name: string;
    version: string;
    license: string | null;
    license_file: string | null;
    repository: string | null;
    authors: string[];
    manifest_path: string;
  }[];
  resolve: { root: string; nodes: { id: string; deps: { pkg: string; dep_kinds: { kind: string | null }[] }[] }[] };
}

const offline = process.argv.includes('--offline') ? ['--offline'] : [];
const meta = (await $`cargo metadata --format-version 1 --locked ${offline} --filter-platform ${TARGET} --manifest-path ${manifest}`
  .quiet()
  .json()) as Meta;

const byId = new Map(meta.packages.map((p) => [p.id, p]));
const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
const shipped = new Set<string>();
const stack = [meta.resolve.root];
while (stack.length) {
  const id = stack.pop()!;
  if (shipped.has(id)) continue;
  shipped.add(id);
  for (const d of nodes.get(id)!.deps) if (d.dep_kinds.some((k) => k.kind === null)) stack.push(d.pkg);
}
shipped.delete(meta.resolve.root);

const texts = new TextTable();
const crates: CargoCrate[] = [];
const problems: string[] = [];
for (const id of shipped) {
  const p = byId.get(id)!;
  const dir = dirname(p.manifest_path);
  const expr = p.license ?? '';
  if (!expr) {
    problems.push(`${p.name} ${p.version}: no licence in Cargo.toml (license_file: ${p.license_file})`);
    continue;
  }
  const files = licenseFiles(dir, p.license_file ? [p.license_file] : []);
  const r = resolve(expr, files, p.name);
  if (!r) {
    problems.push(`${p.name} ${p.version}: "${expr}" is not on the allowlist (licenses/spdx.ts)`);
    continue;
  }
  const textIds = r.texts.map((t) => texts.add(t));
  for (const m of r.missing) {
    try {
      textIds.push(texts.add(standardText(m)));
    } catch (e) {
      problems.push(
        `${p.name} ${p.version} (${expr}): ${(e as Error).message}; files: ${files.map((f) => `${f.name}=${f.license}`).join(', ')}`,
      );
    }
  }
  crates.push({
    name: p.name,
    version: p.version,
    license: expr,
    chosen: r.chosen.join(' AND '),
    repository: p.repository ?? `https://crates.io/crates/${p.name}`,
    ...(r.missing.length ? { authors: p.authors.join(', ') || undefined, standardText: r.missing } : {}),
    texts: textIds,
    notices: r.notices.map((t) => texts.add(t)),
  });
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}

crates.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
const lock = cargoLockPackages(readFileSync(join(root, 'apps/desktop/src-tauri/Cargo.lock'), 'utf8'));
const shippedKeys = new Set(crates.map((c) => `${c.name}@${c.version}`));
const excluded = lock.filter((k) => !shippedKeys.has(k) && !k.startsWith('fretline@')).sort();

const inventory: CargoInventory = { target: TARGET, crates, excluded, texts: texts.list };
writeFileSync(join(import.meta.dir, 'cargo.json'), JSON.stringify(inventory, null, 1) + '\n');
console.log(`licenses/cargo.json: ${crates.length} shipped crates, ${excluded.length} excluded, ${inventory.texts.length} distinct texts`);
