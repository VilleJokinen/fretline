// Updating the browser version loses nothing: the storage each release since v0.6.0 left behind
// (test/fixtures/upgrade, made by that release's own code) put into a real browser, with today's
// build started on it, twice.
import { expect, test, type Page } from '@playwright/test';
import { fixtures, type Fixture } from '../test/upgrade/load.ts';

const app = (page: Page, fn: string) => page.evaluate(`(() => { const a = window.fretline; return ${fn}; })()`);

/** Fill the browser as `f.tag` left it, from a page of the same origin that doesn't start the app. */
async function install(page: Page, f: Fixture) {
  await page.goto('/manifest.webmanifest');
  await page.evaluate(async (f) => {
    const enc = new TextEncoder();
    const binary = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const fill = (name: string, keyPath: string | null, entries: [string | null, unknown][]) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open(name, 1);
        open.onupgradeneeded = () => open.result.createObjectStore('files', keyPath ? { keyPath } : undefined);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('files', 'readwrite');
          for (const [key, value] of entries) tx.objectStore('files').put(value, key ?? undefined);
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
    await fill(
      'fretline',
      'id',
      f.library.map((r) => [
        null,
        { ...r, bytes: enc.encode(r.bytes), history: r.history?.map((h) => ({ ...h, bytes: enc.encode(h.bytes) })) },
      ]),
    );
    const audio = (files: Record<string, string>): [string, unknown][] =>
      Object.entries(files).map(([k, v]) => [k, k.endsWith('takes.json') ? enc.encode(v) : k.endsWith('.json') ? v : binary(v)]);
    await fill('fretline-recordings', null, audio(f.recordings));
    if (f.backing) await fill('fretline-backing', null, audio(f.backing));
    for (const [k, v] of Object.entries(f.localStorage)) localStorage.setItem(k, v);
  }, f);
}

/** Everything the upgrade must leave alone: the songs, takes and backing files, and what is kept per song. */
const stored = (page: Page) =>
  page.evaluate(async () => {
    const dump = (name: string) =>
      new Promise<unknown>((resolve) => {
        const open = indexedDB.open(name, 1);
        open.onupgradeneeded = () => open.result.createObjectStore('files');
        open.onsuccess = () => {
          const store = open.result.transaction('files').objectStore('files');
          const keys = store.getAllKeys();
          const values = store.getAll();
          values.onsuccess = () => {
            open.result.close();
            resolve(
              keys.result.map((k, i) => [k, JSON.stringify(values.result[i], (_k, v) => (v instanceof Uint8Array ? Array.from(v) : v))]),
            );
          };
        };
      });
    const mine = Object.keys(localStorage)
      .filter((k) => /^fretline\.(settings|view\.|stats\.|shared|libraryNew|welcomeDone|lastSong)/.test(k))
      .sort()
      .map((k) => [k, localStorage.getItem(k)]);
    return {
      songs: await dump('fretline'),
      takes: await dump('fretline-recordings'),
      backing: await dump('fretline-backing'),
      local: mine,
    };
  });

for (const f of fixtures()) {
  test(`data saved by ${f.tag} opens with everything there, twice`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    // A shared song's server isn't there: the offline copy is what shows.
    await page.route('https://sync.example.test/**', (r) => r.abort());
    await install(page, f);
    const before = await stored(page);
    const { edited } = f.ids;

    const check = async () => {
      // The song that was open last opens again, with its view, takes and backing.
      await expect.poll(() => app(page, 'a.current?.title')).toBe('Edited riff');
      await expect
        .poll(() => app(page, 'a.entries.filter((e) => e.source === "imported").map((e) => e.title).sort()'))
        .toEqual(['Edited riff', 'Imported riff (mine)', 'New name']);
      expect(await app(page, '[a.settings.theme, a.settings.library.sort, a.settings.practice.dailyMinutes]')).toEqual([
        'light',
        'title',
        25,
      ]);
      await expect.poll(() => app(page, '[a.speed, a.songData?.tempo]')).toEqual([0.75, 133]);
      await expect
        .poll(() => app(page, 'Object.values(a.rec.takes.tracks).flatMap((t) => t.takes.map((k) => k.name))'))
        .toEqual(['Take 1', 'Solo']);
      if (f.backing) await expect.poll(() => app(page, 'a.backing.clips.clips.map((c) => c.name)')).toEqual(['Drum loop']);
      if (f.localStorage['fretline.shared'])
        await expect.poll(() => app(page, 'a.entries.filter((e) => e.source === "shared").map((e) => e.title)')).toEqual(['Friday jam']);
    };

    await page.goto('/');
    await check();
    const after = await stored(page);
    // Songs and audio are untouched; settings and the like may gain new fields.
    expect(after.songs).toEqual(before.songs);
    expect(after.takes).toEqual(before.takes);
    expect(after.backing).toEqual(before.backing);
    expect(after.local.map(([k]) => k)).toEqual(expect.arrayContaining(before.local.map(([k]) => k!)));
    for (const [k, v] of before.local) if (k!.startsWith(`fretline.stats.${edited}`)) expect(after.local).toContainEqual([k, v]);

    await page.reload();
    await check();
    expect(await stored(page)).toEqual(after);
    expect(errors).toEqual([]);
  });
}
