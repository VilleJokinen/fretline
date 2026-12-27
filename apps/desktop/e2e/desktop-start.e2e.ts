// The desktop app's start, with its shell (Tauri) played by the test: a first visit without a welcome window, and a file or a
// connected program's song, which leads straight into the song (docs/07#places).
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const MINIMAL = readFileSync(join(import.meta.dirname, '../../../packages/fixtures/valid/minimal.json'), 'utf8');
const app = <T>(page: Page, fn: (a: any) => T) => page.evaluate(`(${fn.toString()})(window.fretline)`) as Promise<T>;
const places = (page: Page) => page.evaluate(() => (window as any).places as string[]);

/** Two songs in the library, Last (opened last time) and Asked for. `command`: what waits in the queue. */
async function shell(page: Page, { songs = true, opens = false, command = null as string | null } = {}) {
  await page.addInitScript(
    ({ songs, opens, command, minimal }) => {
      const w = window as any;
      const library = songs ? ['Last', 'Asked for'] : [];
      const text = (title: string) => minimal.replace('"Minimal"', JSON.stringify(title));
      const raw = (title: string, i: number) => ({
        id: `song${i}`,
        file: 'song.json',
        format: 'json',
        meta: JSON.parse(text(title)).meta,
        addedAt: i + 1,
        modifiedAt: 1,
        size: 1,
      });
      const queue = command ? [{ v: 1, cmd: 'open', songId: command }] : [];
      const answers: Record<string, (args: any) => unknown> = {
        kv_get: ({ key }) => (key === 'lastSong' && songs ? 'song0' : null),
        opens_song: () => opens,
        library_list: () => library.map(raw),
        library_entry: ({ id }) => library.map(raw).find((r) => r.id === id) ?? null,
        library_read: ({ id }) => new TextEncoder().encode(text(library[Number(id.slice(4))]!)).buffer,
        runtime_take_commands: () => queue.splice(0),
        open_files_take: () => [],
        stats_read: () => '',
      };
      w.isTauri = true;
      w.__TAURI_INTERNALS__ = {
        transformCallback: () => 1,
        invoke: async (cmd: string, args: any) => answers[cmd]?.(args) ?? null,
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
      };
      // Every place and song that was on the screen.
      w.places = [];
      const look = () => {
        const a = w.fretline;
        const now = a && `${a.place} ${a.current?.title ?? '-'}`;
        if (now && w.places.at(-1) !== now) w.places.push(now);
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    },
    { songs, opens, command, minimal: MINIMAL },
  );
  await page.goto('/');
}

test('a first start has no window over it: a demo song and three ways to begin', async ({ page }) => {
  await shell(page, { songs: false });
  await expect(page.getByRole('region', { name: 'A song to begin with' })).toContainText('Glass Harbor');
  await expect(page.getByRole('button', { name: 'Bring your own tab' })).toBeVisible();
  await expect.poll(() => app(page, (a) => !!a.score), { timeout: 15_000 }).toBe(true);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
});

test('a start as always shows Home with the last song', async ({ page }) => {
  await shell(page);
  await expect.poll(() => app(page, (a) => a.current?.title), { timeout: 15_000 }).toBe('Last');
  expect(await places(page)).toEqual(['home -', 'home Last']);
});

test('a song that waits is all there is to see: no Home and not the last song before it', async ({ page }) => {
  await shell(page, { opens: true, command: 'song1' });
  await expect.poll(() => app(page, (a) => a.current?.title), { timeout: 15_000 }).toBe('Asked for');
  await expect.poll(() => app(page, (a) => !!a.score)).toBe(true);
  expect(await places(page)).toEqual(['song -', 'song Asked for']);
});

test('one that isn’t in the library any more, or never comes: Home after all', async ({ page }) => {
  await shell(page, { opens: true, command: 'gone' });
  await expect.poll(() => app(page, (a) => `${a.place} ${a.current?.title}`), { timeout: 15_000 }).toBe('home Last');
  await shell(page, { opens: true });
  await expect.poll(() => app(page, (a) => `${a.place} ${a.current?.title}`), { timeout: 20_000 }).toBe('home Last');
});
