// A band without a sync server: its songs as an earlier visit left them in the browser, and an answer for the calls a band's
// page makes. For what the page shows; what the server does with it is tested against a real one (coop, shared, band-*).
import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const MINIMAL = readFileSync(join(import.meta.dirname, '../../../packages/fixtures/valid/minimal.json'), 'utf8');
const SERVER = 'http://127.0.0.1:9';
export const ROOM = 'ab'.repeat(32);
const HOUR = 3_600_000;

export interface FakeBand {
  /** What this user may do in it. */
  role?: 'owner' | 'editor' | 'viewer';
  /** 0: nothing answers there. */
  status?: number;
  /** Paths asked for, without the room. */
  asked: string[];
}

/** `song` is what each of its songs holds, with "Minimal" where its title goes.
 * The user "me" is in Mika's band with Low Ceiling (changed by Joni, ten minutes ago), Paper Boats (by me) and Salt and Rope (nobody). */
export async function fakeBand(page: Page, role: FakeBand['role'] = 'editor', song = MINIMAL): Promise<FakeBand> {
  const band: FakeBand = { role, status: 200, asked: [] };
  const titles = ['Low Ceiling', 'Paper Boats', 'Salt and Rope'];
  await page.addInitScript(
    ({ titles, song, role, room, server }) => {
      if (localStorage.getItem('fretline.shared')) return;
      const id = (i: number) => `shared-${room.slice(0, 16)}-song${i}`;
      localStorage.setItem(
        'fretline.shared',
        JSON.stringify(
          titles.map((title, i) => ({
            id: id(i),
            server,
            room,
            song: `song${i}`,
            key: 'made-up',
            title,
            role,
            me: 'me',
            addedAt: 1,
            seen: 1,
            latest: i === 2 ? 0 : 1,
            band: { owner: role === 'owner' ? '' : 'Mika', color: '#e07bb5', members: 3 },
          })),
        ),
      );
      // None of them is open: there is no live connection to one.
      localStorage.setItem('fretline.lastSong', JSON.stringify('builtin:claude-m0-riff'));
      titles.forEach((title, i) =>
        localStorage.setItem(`fretline.shared.cache.${id(i)}`, JSON.stringify(song.replace('"Minimal"', JSON.stringify(title)))),
      );
    },
    { titles, song, role, room: ROOM, server: SERVER },
  );
  await page.route(`${SERVER}/**`, (route) => {
    const path = new URL(route.request().url()).pathname.split(`${ROOM}/`)[1] ?? '';
    band.asked.push(`${route.request().method()} ${path}`);
    if (!band.status) return route.abort();
    const headers = { 'Access-Control-Allow-Origin': '*' };
    if (band.status !== 200) return route.fulfill({ status: band.status, json: { error: 'No.' }, headers });
    const others = [
      { id: 'mika', name: 'Mika', color: '#e07bb5', role: role === 'owner' ? 'editor' : 'owner' },
      { id: 'joni', name: 'Joni', color: '#5cb85c', role: 'editor' },
    ];
    const json =
      path === 'songs/list'
        ? {
            songs: [
              { id: 'song0', seq: 1, user: 'joni', at: Date.now() - HOUR / 6 - 20_000 },
              { id: 'song1', seq: 1, user: 'me', at: Date.now() - 200 * HOUR },
              { id: 'song2', seq: 0 },
            ],
            members: [...others, { id: 'me', name: 'Robin', color: '#4c9be8', role }],
          }
        : path === 'invites'
          ? { token: 'T'.repeat(32) }
          : path === 'invites/list'
            ? { invites: [] }
            : path === 'usage'
              ? { scope: 'band', used: 2e8, limit: 1e10, takes: { count: 3, bytes: 2e8 } }
              : { ok: true };
    return route.fulfill({ json, headers });
  });
  return band;
}
