/** The pictures of the app in public/screenshots/: where they are, how large, and the names of their WebP copies. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from './repo.ts';

export const SHOTS_DIR = join(REPO_ROOT, 'apps/site/public/screenshots');

/** The size of a PNG, from its header. */
export function pictureSize(file: string): { width: number; height: number } {
  const head = readFileSync(join(SHOTS_DIR, file)).subarray(0, 24);
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
}

/** The copy at the PNG's own width, or at the narrower `width`. */
export const webpName = (png: string, width?: number): string => png.replace(/\.png$/, width ? `-${width}.webp` : '.webp');
