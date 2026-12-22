// Data directory resolution (docs/05#data-directory-resolution). Node/Bun only, so it lives behind
// the `@fretline/song-core/data-dir` subpath and stays out of the browser bundle. Must match
// `resolve_data_dir()` in apps/desktop/src-tauri/src/paths.rs.

import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const APP_IDENTIFIER = 'fi.villejokinen.fretline';

export interface DataDirEnv {
  env?: Record<string, string | undefined>;
  platform?: string;
  home?: string;
}

/** `FRETLINE_HOME` if set and non-empty, else `<OS data dir>/fi.villejokinen.fretline`. */
export function resolveDataDir({ env = process.env, platform = process.platform, home = homedir() }: DataDirEnv = {}): string {
  const override = env.FRETLINE_HOME;
  if (override) return override;
  return join(osDataDir(env, platform, home), APP_IDENTIFIER);
}

function osDataDir(env: Record<string, string | undefined>, platform: string, home: string): string {
  if (platform === 'win32') return env.APPDATA || join(home, 'AppData', 'Roaming');
  if (platform === 'darwin') return join(home, 'Library', 'Application Support');
  return env.XDG_DATA_HOME || join(home, '.local', 'share');
}

/**
 * Data dirs of Microsoft Store (MSIX) installs: `%LOCALAPPDATA%/Packages/<family>/LocalCache/Roaming/<id>`,
 * the real folder behind the packaged app's `%APPDATA%` (docs/adr/0012). Only dirs that hold a library count.
 */
export function findStoreDataDirs(localAppData: string): string[] {
  const packages = join(localAppData, 'Packages');
  let names: string[];
  try {
    names = readdirSync(packages);
  } catch {
    return [];
  }
  return names.map((n) => join(packages, n, 'LocalCache', 'Roaming', APP_IDENTIFIER)).filter((d) => existsSync(join(d, 'library')));
}

/** Newest change time of the files the app touches while running, 0 when none exist. */
export function lastActivity(dir: string): number {
  let newest = 0;
  for (const f of ['runtime/app.json', 'settings.json', 'library']) {
    try {
      newest = Math.max(newest, statSync(join(dir, f)).mtimeMs);
    } catch {
      // missing
    }
  }
  return newest;
}

/**
 * The data dir for a process outside the app, such as the MCP server: `resolveDataDir()`, except that on Windows
 * a Store install's dir wins when it was used more recently. The packaged app can't write to the usual dir where
 * other processes would see it, so without this the server would find an empty library.
 */
export function resolveServerDataDir(opts: DataDirEnv = {}): string {
  const { env = process.env, platform = process.platform, home = homedir() } = opts;
  const usual = resolveDataDir({ env, platform, home });
  if (env.FRETLINE_HOME || platform !== 'win32') return usual;
  const store = findStoreDataDirs(env.LOCALAPPDATA || join(home, 'AppData', 'Local'));
  let best = usual;
  let bestTime = lastActivity(usual);
  for (const d of store) {
    const t = lastActivity(d);
    if (t > bestTime) [best, bestTime] = [d, t];
  }
  return best;
}
