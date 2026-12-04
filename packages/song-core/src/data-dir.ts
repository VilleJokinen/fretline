// Data directory resolution (docs/05#data-directory-resolution). Node/Bun only, so it lives behind
// the `@fretline/song-core/data-dir` subpath and stays out of the browser bundle. Must match
// `resolve_data_dir()` in apps/desktop/src-tauri/src/paths.rs.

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
