// Atomic file writes shared with the app (docs/09#atomic-writes): temp file in the same folder,
// fsync, rename, with retries for Windows sharing violations.

import { randomBytes } from 'node:crypto';
import { mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

export const TMP_MARKER = '.tmp-';

export const isTmp = (path: string): boolean => basename(path).includes(TMP_MARKER);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function atomicWrite(target: string, data: string): Promise<void> {
  const dir = dirname(target);
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, `${basename(target)}${TMP_MARKER}${randomBytes(4).toString('hex')}`);
  const fh = await open(tmp, 'w');
  try {
    await fh.writeFile(data, 'utf8');
    await fh.sync();
  } finally {
    await fh.close();
  }
  let last: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await rename(tmp, target);
      return;
    } catch (e) {
      last = e;
      await sleep(20 * (attempt + 1));
    }
  }
  await rm(tmp, { force: true });
  throw last;
}

/** Delete temp files older than an hour left behind by crashed writers. */
export async function sweepTmp(dir: string, depth: number, now = Date.now()): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const path = join(dir, e.name);
    if (e.isDirectory()) {
      if (depth > 0) await sweepTmp(path, depth - 1, now);
    } else if (isTmp(path)) {
      const s = await stat(path).catch(() => null);
      if (s && now - s.mtimeMs > 3_600_000) await rm(path, { force: true });
    }
  }
}

export async function readJson<T = unknown>(path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

export async function exists(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null)) !== null;
}
