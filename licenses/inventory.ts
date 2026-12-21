// What ships: the npm packages bundled into the app and the MCP server (read from bun.lock and
// node_modules), and the Rust crates in the desktop binary (licenses/cargo.json, kept up to date by
// update-cargo.ts). The test in licenses/notices.test.ts holds both against the lockfiles.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const ROOT = join(import.meta.dir, '..');
export const TEXTS = join(import.meta.dir, 'texts');

/** Standard licence texts for packages that name a licence but ship no file for it. */
const STANDARD: Record<string, string> = {
  MIT: 'MIT.txt',
  'Apache-2.0': 'Apache-2.0.txt',
  'BSD-3-Clause': 'BSD-3-Clause.txt',
  ISC: 'ISC.txt',
  'MPL-2.0': 'MPL-2.0.txt',
  'LGPL-2.1-or-later': 'LGPL-2.1.txt',
};

export function standardText(id: string): string {
  const file = STANDARD[id.replace(/ WITH .*/, '')];
  if (!file) throw new Error(`no standard text for ${id}: add one to licenses/texts/ and STANDARD in licenses/inventory.ts`);
  return readFileSync(join(TEXTS, file), 'utf8').replace(/\r\n?/g, '\n');
}

/** Licence texts stored once and referred to by index. */
export class TextTable {
  readonly list: string[] = [];
  private index = new Map<string, number>();
  add(text: string): number {
    let i = this.index.get(text);
    if (i === undefined) {
      i = this.list.push(text) - 1;
      this.index.set(text, i);
    }
    return i;
  }
}

// ── Rust ────────────────────────────────────────────────────────────────────

export interface CargoCrate {
  name: string;
  version: string;
  /** The licence expression in Cargo.toml. */
  license: string;
  /** The option we take, e.g. "MIT". */
  chosen: string;
  repository: string;
  /** Set when the crate has no file for a licence we take, so the standard text is used. */
  standardText?: string[];
  authors?: string;
  texts: number[];
  notices: number[];
}

export interface CargoInventory {
  target: string;
  crates: CargoCrate[];
  /** Cargo.lock packages that are not compiled into the app (build, test or other-platform only). */
  excluded: string[];
  texts: string[];
}

export const loadCargo = (): CargoInventory => JSON.parse(readFileSync(join(import.meta.dir, 'cargo.json'), 'utf8'));

/** `name@version` of every package in a Cargo.lock. */
export function cargoLockPackages(lock: string): string[] {
  const out: string[] = [];
  for (const block of lock.split('[[package]]').slice(1)) {
    const name = /^name = "([^"]+)"/m.exec(block)?.[1];
    const version = /^version = "([^"]+)"/m.exec(block)?.[1];
    if (name && version) out.push(`${name}@${version}`);
  }
  return out;
}

// ── npm ─────────────────────────────────────────────────────────────────────

/** What a notices file is for. */
export type Flavour = 'desktop' | 'web' | 'mcp';

/**
 * Workspaces whose production dependencies ship, per flavour. The app's bundle also holds the Svelte
 * runtime, a dev dependency because the compiler is one; BUNDLED_DEV lists such packages (without
 * their dependencies: the compiler's are not bundled). The Vite build fails if the bundle holds a
 * package missing here (apps/desktop/vite.config.ts).
 */
const WORKSPACES: Record<Flavour, string[]> = {
  desktop: ['apps/desktop'],
  web: ['apps/desktop'],
  mcp: ['packages/mcp-server'],
};
export const BUNDLED_DEV: Record<Flavour, string[]> = {
  desktop: ['svelte', 'clsx'],
  web: ['svelte', 'clsx'],
  mcp: [],
};

interface Workspace {
  name: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}
type LockEntry = [
  spec: string,
  registry?: string,
  info?: { dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> },
  integrity?: string,
];
interface BunLock {
  workspaces: Record<string, Workspace>;
  packages: Record<string, LockEntry>;
}

export function readBunLock(): BunLock {
  const text = readFileSync(join(ROOT, 'bun.lock'), 'utf8');
  return JSON.parse(text.replace(/,(\s*[}\]])/g, '$1'));
}

export interface NpmPackage {
  name: string;
  version: string;
}

/** `@scope/a/b` → ['@scope/a', 'b']: a bun.lock key is a path of package names. */
function keyPath(key: string): string[] {
  const parts = key.split('/');
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    out.push(p.startsWith('@') ? `${p}/${parts[++i]}` : p);
  }
  return out;
}

/** The npm packages that ship in `flavour`, from bun.lock. Our own workspace packages are left out. */
export function shippedNpm(flavour: Flavour, lock = readBunLock()): NpmPackage[] {
  const byName = new Map(Object.values(lock.workspaces).map((w) => [w.name, w]));
  const found = new Map<string, NpmPackage>();
  const seenKeys = new Set<string>();

  const lookup = (from: string[], dep: string): string | undefined => {
    for (let n = from.length; n >= 0; n--) {
      const key = [...from.slice(0, n), dep].join('/');
      if (lock.packages[key]) return key;
    }
    return undefined;
  };
  const visit = (key: string, walk: boolean) => {
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    const [spec, , info] = lock.packages[key]!;
    const at = spec.lastIndexOf('@');
    const name = spec.slice(0, at);
    const version = spec.slice(at + 1);
    // Type declarations are never bundled.
    if (name.startsWith('@types/')) return;
    if (version.startsWith('workspace:')) {
      const ws = byName.get(name);
      if (ws) for (const d of deps(ws)) visitDep(keyPath(key), d);
      return;
    }
    found.set(`${name}@${version}`, { name, version });
    if (!walk) return;
    for (const d of Object.keys({ ...info?.dependencies, ...info?.optionalDependencies })) visitDep(keyPath(key), d);
  };
  const visitDep = (from: string[], dep: string, walk = true) => {
    const key = lookup(from, dep);
    if (!key) throw new Error(`bun.lock: cannot resolve ${dep} from ${from.join('/') || 'the root'}`);
    visit(key, walk);
  };
  const deps = (w: Workspace) => Object.keys({ ...w.dependencies, ...w.optionalDependencies });

  for (const path of WORKSPACES[flavour]) {
    const ws = lock.workspaces[path];
    if (!ws) throw new Error(`bun.lock has no workspace ${path}`);
    for (const d of deps(ws)) visitDep([], d);
  }
  for (const d of BUNDLED_DEV[flavour]) visitDep([], d, false);
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

/** Where bun installed a package (the isolated linker's store, or a hoisted node_modules). */
export function packageDir(p: NpmPackage): string {
  const store = join(ROOT, 'node_modules/.bun');
  if (existsSync(store)) {
    const prefix = `${p.name.replace('/', '+')}@${p.version}`;
    const hit = readdirSync(store).find((d) => d === prefix || d.startsWith(prefix + '+'));
    if (hit) return join(store, hit, 'node_modules', p.name);
  }
  const hoisted = join(ROOT, 'node_modules', p.name);
  if (existsSync(join(hoisted, 'package.json'))) {
    const v = JSON.parse(readFileSync(join(hoisted, 'package.json'), 'utf8')).version;
    if (v === p.version) return hoisted;
  }
  throw new Error(`${p.name}@${p.version} is not installed: run bun install`);
}

/** The licence a package.json declares, as an SPDX expression. */
export function npmLicense(pkg: { license?: string | { type: string }; licenses?: { type: string }[] }): string {
  if (typeof pkg.license === 'string') return pkg.license;
  if (pkg.license?.type) return pkg.license.type;
  if (pkg.licenses?.length) return pkg.licenses.map((l) => l.type).join(' OR ');
  return '';
}
