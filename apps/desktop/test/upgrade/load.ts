// The fixtures of test/fixtures/upgrade (made by generate.ts) and a way to put one where today's
// code reads it. Shared by the unit test and the e2e test.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = join(import.meta.dirname, '../fixtures/upgrade');

export interface Fixture {
  tag: string;
  ids: { edited: string; renamed: string; imported: string };
  /** The browser build's IndexedDB records, their bytes as text. */
  library: {
    id: string;
    name: string;
    format: 'json' | 'atex';
    title: string;
    artist?: string;
    addedAt: number;
    bytes: string;
    history?: { revision: number; bytes: string }[];
  }[];
  localStorage: Record<string, string>;
  /** `<song>/takes.json` as text, `<song>/<take>.wav` as base64. */
  recordings: Record<string, string>;
  /** The same for backing tracks (v0.13.0). */
  backing?: Record<string, string>;
  /** A `.fretline` of the renamed song, base64 (v0.7.0 on). */
  bundle?: string;
}

export const fixtures = (): Fixture[] =>
  readdirSync(DIR)
    .filter((f) => f.endsWith('.json'))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map((f) => JSON.parse(readFileSync(join(DIR, f), 'utf8')) as Fixture);

/** A fixture's library records as the browser stores them. */
export const records = (f: Fixture) => {
  const enc = new TextEncoder();
  return f.library.map(({ bytes, history, ...r }) => ({
    ...r,
    bytes: enc.encode(bytes),
    ...(history ? { history: history.map((h) => ({ revision: h.revision, bytes: enc.encode(h.bytes) })) } : {}),
  }));
};
