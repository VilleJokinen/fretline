import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { APP_IDENTIFIER, findStoreDataDirs, resolveServerDataDir } from '../src/data-dir.ts';

function setup() {
  const base = mkdtempSync(join(tmpdir(), 'fretline-dd-'));
  const roaming = join(base, 'Roaming');
  const local = join(base, 'Local');
  const usual = join(roaming, APP_IDENTIFIER);
  const store = join(local, 'Packages', 'Fretline_abc123', 'LocalCache', 'Roaming', APP_IDENTIFIER);
  mkdirSync(join(local, 'Packages', 'Other_xyz', 'LocalCache'), { recursive: true });
  const env = { APPDATA: roaming, LOCALAPPDATA: local };
  return { base, usual, store, env };
}

function touch(dir: string, secondsAgo: number) {
  mkdirSync(join(dir, 'library'), { recursive: true });
  writeFileSync(join(dir, 'settings.json'), '{}');
  const t = Date.now() / 1000 - secondsAgo;
  utimesSync(join(dir, 'settings.json'), t, t);
  utimesSync(join(dir, 'library'), t, t);
}

test('the server finds a Store install when the usual dir is unused', () => {
  const { base, usual, store, env } = setup();
  try {
    expect(resolveServerDataDir({ env, platform: 'win32', home: base })).toBe(usual);
    touch(store, 10);
    expect(findStoreDataDirs(env.LOCALAPPDATA)).toEqual([store]);
    expect(resolveServerDataDir({ env, platform: 'win32', home: base })).toBe(store);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('the most recently used install wins; FRETLINE_HOME and other OSes are unchanged', () => {
  const { base, usual, store, env } = setup();
  try {
    touch(store, 1000);
    touch(usual, 10);
    expect(resolveServerDataDir({ env, platform: 'win32', home: base })).toBe(usual);
    touch(store, 1);
    expect(resolveServerDataDir({ env, platform: 'win32', home: base })).toBe(store);
    expect(resolveServerDataDir({ env: { ...env, FRETLINE_HOME: 'X:/lib' }, platform: 'win32', home: base })).toBe('X:/lib');
    expect(resolveServerDataDir({ env: { XDG_DATA_HOME: '/x' }, platform: 'linux', home: base })).toBe(join('/x', APP_IDENTIFIER));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
