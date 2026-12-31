// What the Share window says about sharing a song with a band: one that can't be used yet says what to do first.
import { describe, expect, mock, test } from 'bun:test';
import { bandWay } from '../src/components/share/ways.ts';
import { BrowserLibrary, savesBundles, type SongEntry } from '../src/library/library.ts';

const DAY = 86_400_000;
const entry = (over: Partial<SongEntry> = {}) =>
  ({ id: 's', title: 'Undertow', tags: [], author: 'user', format: 'json', source: 'imported', addedAt: 0, ...over }) as SongEntry;
const band = entry({ source: 'shared' });

interface Is {
  online?: boolean;
  role?: 'owner' | 'editor' | 'viewer';
  shutOut?: boolean;
  far?: boolean;
  /** The room of the open song says it is read-only. */
  readOnly?: boolean;
  /** Undefined: this build can't check the certificate. */
  bandsUntil?: number | null;
}
const way = (e: SongEntry, is: Is = {}) =>
  bandWay(
    {
      online: is.online ?? true,
      account: { cert: is.bandsUntil === undefined ? null : {}, bandsUntil: is.bandsUntil ?? null },
      shared: {
        byId: () => ({ id: 's', room: 'r', role: is.role ?? 'owner' }),
        shutOut: () => !!is.shutOut,
        outOfReach: () => (is.far ? 'needs a connection' : undefined),
        readOnly: !!is.readOnly,
        conn: is.readOnly ? { shared: { room: 'r' } } : null,
      },
    } as never,
    e,
  );

describe('sharing with a band', () => {
  test('an own song can start a band; a demo needs a copy, an imported tab an edit', () => {
    expect(way(entry())).toBe('start');
    expect(way(entry(), { online: false })).toBe('startOffline');
    expect(way(entry({ source: 'builtin' }))).toBe('demo');
    expect(way(entry({ format: 'gp' }))).toBe('convert');
  });

  test('a band’s song: owner and editors invite, a listener doesn’t', () => {
    expect(way(band)).toBe('ready');
    expect(way(band, { role: 'editor' })).toBe('ready');
    expect(way(band, { role: 'viewer' })).toBe('viewer');
  });

  test('a plan that ended: the owner can renew, anyone else can’t; a week’s grace first', () => {
    expect(way(band, { bandsUntil: Date.now() - 30 * DAY })).toBe('lapsed');
    expect(way(band, { bandsUntil: Date.now() - 2 * DAY })).toBe('ready');
    expect(way(band, { bandsUntil: null })).toBe('lapsed');
    expect(way(band, { readOnly: true })).toBe('lapsed');
    expect(way(band, { role: 'editor', readOnly: true })).toBe('readOnly');
    expect(way(band, { role: 'editor', bandsUntil: null })).toBe('ready');
  });

  test('no connection, or not in the band any more, comes before the rest', () => {
    expect(way(band, { online: false, bandsUntil: null })).toBe('offline');
    expect(way(band, { far: true })).toBe('offline');
    expect(way(band, { shutOut: true, online: false })).toBe('shutOut');
  });
});

test('“As a file” is there in the browser version and in the desktop app', async () => {
  mock.module('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: async () => {} }));
  mock.module('@tauri-apps/api/event', () => ({ listen: async () => () => {} }));
  const { TauriLibrary } = await import('../src/platform/tauri.ts');
  const [browser, desktop] = [new BrowserLibrary(), new TauriLibrary()];
  expect([savesBundles(browser), savesBundles(desktop)]).toEqual([true, true]);
  // Each has a way of its own to write it, so asking for one of them hides it in the other.
  expect(['saveBundle' in browser, 'shareBundle' in browser]).toEqual([true, false]);
  expect(['saveBundle' in desktop, 'shareBundle' in desktop]).toEqual([false, true]);
  expect(savesBundles({})).toBe(false);
});
