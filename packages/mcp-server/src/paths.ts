import { relative, resolve, sep } from 'node:path';
import { ToolError } from './errors.ts';

export const ULID_RE = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** Resolve `parts` under `root`, refusing anything that ends up outside it. */
export function inside(root: string, ...parts: string[]): string {
  const base = resolve(root);
  const path = resolve(base, ...parts);
  const rel = relative(base, path);
  if (rel === '' || rel.startsWith('..') || rel.split(sep).includes('..') || resolve(base, rel) !== path) {
    throw new ToolError('E_NOT_FOUND', 'Path escapes the data directory.');
  }
  return path;
}

/** The song folder for a ULID id. Rejects anything that isn't a ULID before it touches a path. */
export function songDir(root: string, id: string): string {
  if (!ULID_RE.test(id)) {
    throw new ToolError('E_NOT_FOUND', `"${id}" is not a song id. Song ids are 26-character ULIDs.`, {
      hint: 'Call list_songs to find the id.',
    });
  }
  return inside(root, 'library', id);
}
