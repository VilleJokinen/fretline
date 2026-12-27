// Places (docs/07#places): the app starts on Home with the last song loaded behind it, and goes back and forth between the
// pages and the song. The lists on Home and All songs, their keyboard, and what the last song offers.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as songs from './songs.ts';

const HARBOUR_LIGHTS = readFileSync(join(import.meta.dirname, '../scripts/design-shots/harbour-lights.json'), 'utf8');
const MINIMAL = readFileSync(join(import.meta.dirname, '../../../packages/fixtures/valid/minimal.json'), 'utf8');

const app = <T>(page: Page, fn: (a: any) => T) => page.evaluate(`(${fn.toString()})(window.fretline)`) as Promise<T>;
const place = (page: Page) => app(page, (a) => a.place as string);
const ready = (page: Page) => expect.poll(() => app(page, (a) => !!a.score && a.soundFontReady), { timeout: 20_000 }).toBe(true);
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });
const hero = (page: Page) => page.getByRole('region', { name: /^(The last song|A song to begin with)$/ });

/** Harbour Lights with practice on it: every part clean somewhere, the solo at 53 of 118 BPM and often wrong in its third bar. */
async function practised(page: Page) {
  await songs.start(page);
  await ready(page);
  await page.evaluate(async (song) => (window as any).fretline.importFiles([new File([song], 'harbour-lights.json')]), HARBOUR_LIGHTS);
  await expect.poll(() => app(page, (a) => a.current?.title)).toBe('Harbour Lights');
  await page.evaluate(() => {
    const lines: object[] = [];
    let at = Date.now() - 3600_000;
    const pass = (section: string, bpm: number, grade: string, fromBar = 1, toBar = 4) =>
      lines.push({
        t: new Date((at += 1000)).toISOString(),
        e: 'pass',
        range: { section, fromBar, toBar },
        speed: bpm / 118,
        bpm,
        ms: 9000,
        grade,
      });
    for (const [section, bpm] of [
      ['intro', 118],
      ['verse', 100],
      ['chorus', 106],
      ['bridge', 77],
      ['solo', 53],
    ] as const)
      // prettier-ignore
      for (let i = 0; i < 3; i++) pass(section, bpm, 'good');
    for (let i = 0; i < 4; i++) pass('solo', 80, 'bad', 3, 3);
    const id = (window as any).fretline.current.id;
    localStorage.setItem(`fretline.stats.${id}`, lines.map((l) => JSON.stringify(l) + '\n').join(''));
  });
}

test('Home is there before the sounds, and one click goes to the last song as it was left', async ({ page }) => {
  await songs.start(page);
  await ready(page);
  await app(page, (a) => {
    a.loopSection(1, true);
    a.setSpeed(0.7);
    a.seekBar(5);
  });
  await page.waitForTimeout(400);
  let letGo = () => {};
  const held = new Promise<void>((r) => (letGo = r));
  await page.route(/sonivox\.sf2/, async (route) => {
    await held;
    await route.continue();
  });
  await page.reload();
  await expect(heading(page, 'Home')).toBeVisible();
  await expect(hero(page).getByRole('heading', { name: 'Glass Harbor' })).toBeVisible();
  await expect(songs.row(page, 'Iron Gate Gallop')).toBeVisible();
  expect(await app(page, (a) => a.soundFontReady)).toBe(false);
  // Played before the sounds are in: it starts once they are.
  await hero(page).getByRole('button', { name: 'Play it', exact: true }).click();
  expect(await place(page)).toBe('song');
  await expect.poll(() => app(page, (a) => !!a.score)).toBe(true);
  expect(await app(page, (a) => a.playing)).toBe(false);
  letGo();
  await expect.poll(() => app(page, (a) => a.playing), { timeout: 15_000 }).toBe(true);
  expect(await app(page, (a) => [a.speed, a.loop?.enabled])).toEqual([0.7, true]);
});

test('leaving a song pauses it and keeps place, loop and speed; Ctrl+B goes back and forth', async ({ page }) => {
  await songs.start(page);
  await ready(page);
  await app(page, (a) => {
    a.loopSection(1, true);
    a.setSpeed(0.8);
    a.playPause();
  });
  await expect.poll(() => app(page, (a) => a.playing && a.bar > a.timeline.sections[1].firstBar), { timeout: 10_000 }).toBe(true);
  await page.getByRole('button', { name: 'Songs', exact: true }).click();
  await expect(heading(page, 'Home')).toBeVisible();
  await expect(page.locator('#page')).toBeFocused();
  await expect.poll(() => app(page, (a) => a.playing)).toBe(false);
  await page.waitForTimeout(200);
  const left = await app(page, (a) => [a.bar, a.loop, a.speed, a.renderVersion]);
  // The player's keys do nothing here.
  for (const key of ['Space', 'l', 'ArrowUp', 't', 'e', 's', 'Shift+R', 'Home', 'Control+2']) await page.keyboard.press(key);
  await page.waitForTimeout(200);
  expect(await app(page, (a) => [a.bar, a.loop, a.speed, a.renderVersion])).toEqual(left);
  expect(await app(page, (a) => [a.place, a.mode, a.playing, !!a.trainer, a.statsOpen])).toEqual(['home', 'play', false, false, false]);

  await page.keyboard.press('Control+b');
  await expect(page.locator('#score')).toBeFocused();
  expect(await app(page, (a) => [a.place, a.bar, a.loop, a.speed, a.renderVersion])).toEqual(['song', ...left]);
  // From All songs it goes back to All songs.
  await songs.show(page);
  await page.keyboard.press('Control+b');
  expect(await place(page)).toBe('song');
  await page.keyboard.press('Control+b');
  await expect(heading(page, 'All songs')).toBeVisible();
  // A click on the loaded song's row does not load it again.
  await songs.open(page, 'Glass Harbor');
  expect(await app(page, (a) => [a.place, a.bar, a.loop, a.speed, a.renderVersion])).toEqual(['song', ...left]);
});

test('Ctrl+K works on a page and in a song, and switches songs without leaving the player', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await hero(page).waitFor();
  await page.getByRole('button', { name: 'Find a song or command' }).click();
  // Nothing about playing: there is no song on screen.
  await palette.getByRole('combobox').fill('loop');
  await expect(palette.getByText('Toggle loop')).toHaveCount(0);
  await palette.getByRole('combobox').fill('seven locks');
  await page.keyboard.press('Enter');
  await expect.poll(() => app(page, (a) => `${a.place} ${a.current?.title}`)).toBe('song Seven Locks');
  await page.keyboard.press('Control+k');
  await palette.getByRole('combobox').fill('iron gate');
  await page.keyboard.press('Enter');
  await expect.poll(() => app(page, (a) => `${a.place} ${a.current?.title}`)).toBe('song Iron Gate Gallop');
});

test('the last song says what is furthest off, and its button loops that with the trainer at its clean speed', async ({ page }) => {
  await practised(page);
  await page.keyboard.press('Control+b');
  await expect(hero(page)).toContainText('Night Ferry, E minor, 118 BPM. You play guitar.');
  await expect(hero(page)).toContainText('The solo is furthest off: clean at 53 of 118 BPM.');
  await expect(hero(page).getByRole('button', { name: 'Loop Verse 2, clean at 85 %' })).toBeVisible();
  await hero(page).getByRole('button', { name: 'Practise the solo' }).click();
  await expect.poll(() => app(page, (a) => a.playing), { timeout: 10_000 }).toBe(true);
  const solo = await app(page, (a) => a.timeline.sections.find((s: any) => s.name === 'Solo').firstBar);
  // The bar that goes wrong most.
  expect(await app(page, (a) => [a.place, a.loop, a.speed, !!a.trainer])).toEqual([
    'song',
    { firstBar: solo + 2, lastBar: solo + 2, enabled: true },
    0.45,
    true,
  ]);
  // A part of the map is looped and played, without the trainer's help.
  await page.keyboard.press('Control+b');
  await hero(page)
    .getByRole('button', { name: /^Loop Bridge/ })
    .click();
  await expect.poll(() => app(page, (a) => a.playing)).toBe(true);
  const bridge = await app(page, (a) => a.timeline.sections.find((s: any) => s.name === 'Bridge').firstBar);
  expect(await app(page, (a) => a.loop)).toEqual({ firstBar: bridge, lastBar: bridge + 3, enabled: true });
});

test('without the plan for practice history the last song looks as without history', async ({ page }) => {
  await practised(page);
  await app(page, (a) => (a.proGating = true));
  await page.keyboard.press('Control+b');
  await expect(hero(page).getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await expect(hero(page)).not.toContainText('furthest off');
  await expect(hero(page).getByText('%')).toHaveCount(0);
});

test('leaving while a take is recorded asks first', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext();
      const tone = audio.createOscillator();
      const out = audio.createMediaStreamDestination();
      tone.connect(out);
      tone.start();
      return out.stream;
    };
  });
  await practised(page);
  await ready(page);
  await page.keyboard.press('Shift+R');
  await expect.poll(() => app(page, (a) => a.rec.status), { timeout: 15_000 }).toBe('recording');
  await page.waitForTimeout(2000);
  await page.keyboard.press('Control+b');
  const ask = page.getByRole('dialog', { name: 'Stop the recording?' });
  await expect(ask).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(ask).toHaveCount(0);
  expect(await app(page, (a) => [a.place, a.rec.status])).toEqual(['song', 'recording']);
  await page.getByRole('button', { name: 'Songs', exact: true }).click();
  await ask.getByRole('button', { name: 'Stop and leave' }).click();
  await expect(heading(page, 'Home')).toBeVisible({ timeout: 10_000 });
  expect(await app(page, (a) => [a.rec.status, a.rec.takesOf(0).length])).toEqual(['idle', 1]);
  // Nothing listens on a page, and the message leads back to the take.
  expect(await app(page, (a) => a.rec.input)).toBe(null);
  await page.locator('.toast').getByRole('button', { name: 'Show in Tracks' }).click();
  await expect.poll(() => app(page, (a) => [a.place, a.mode, !!a.rec.input])).toEqual(['song', 'tracks', true]);
  await page.keyboard.press('Control+b');
  await expect.poll(() => app(page, (a) => [a.place, a.mode, !!a.rec.input])).toEqual(['home', 'tracks', false]);
});

test('what leads straight into the song: an invite link, a dropped file, a connected program', async ({ page }) => {
  await page.goto('/#join=x');
  await page.goto('/');
  await ready(page);
  await expect(heading(page, 'Home')).toBeVisible();
  const data = await page.evaluateHandle(
    (song) => {
      const d = new DataTransfer();
      d.items.add(new File([song], 'dropped.json'));
      return d;
    },
    MINIMAL.replace('"Minimal"', '"Dropped"'),
  );
  await page.dispatchEvent('#page', 'drop', { dataTransfer: data });
  await expect.poll(() => app(page, (a) => `${a.place} ${a.current?.title}`)).toBe('song Dropped');

  // As the desktop app's bridge does it.
  await page.keyboard.press('Control+b');
  const id = await app(page, (a) => a.current.id);
  expect(await app(page, (a) => a.runtimeState().openSongId)).toBe(id);
  await app(page, (a) => a.handleCommands([{ songId: a.current.id, bar: 1 }]));
  expect(await place(page)).toBe('song');
  await page.keyboard.press('Control+b');
  await app(page, (a) => a.applyPlaybackCommand({ playing: true }));
  expect(await place(page)).toBe('song');
});

test('the lists are one stop for Tab, and the arrow keys go through rows and buttons', async ({ page }) => {
  await songs.start(page);
  await songs.show(page);
  await expect(songs.titles(page).first()).toBeVisible();
  const names = await songs.titles(page).allInnerTexts();
  const on = (name: RegExp | string) => expect(songs.list(page).getByRole('button', { name })).toBeFocused();
  await songs.list(page).getByRole('columnheader', { name: 'Level' }).getByRole('button').focus();
  await page.keyboard.press('Tab');
  // On the loaded song.
  await on(/^Glass Harbor/);
  await page.keyboard.press('Home');
  await on(new RegExp(`^${names[0]}`));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await on(`More actions for ${names[1]}`);
  await page.keyboard.press('ArrowUp');
  await on(`More actions for ${names[0]}`);
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await on(`Play ${await songs.titles(page).last().innerText()}`);
  await page.keyboard.press('Shift+Tab');
  await expect(songs.list(page).getByRole('columnheader', { name: 'Level' }).getByRole('button')).toBeFocused();
});

test('removing a song from its row gives the focus to the next one', async ({ page }) => {
  await songs.start(page);
  for (const title of ['Aaa', 'Bbb']) {
    await songs.importFile(page, {
      name: `${title}.json`,
      mimeType: 'application/json',
      buffer: Buffer.from(MINIMAL.replace('"Minimal"', `"${title}"`)),
    });
    await expect.poll(() => app(page, (a) => a.current?.title)).toBe(title);
  }
  await songs.show(page);
  await songs.list(page).getByRole('button', { name: 'Yours' }).click();
  await songs.opener(page, 'Bbb').focus();
  await page.keyboard.press('Shift+F10');
  await page.keyboard.type('rem');
  await page.keyboard.press('Enter');
  await expect(songs.row(page, 'Bbb')).toHaveCount(0);
  await expect(songs.opener(page, 'Aaa')).toBeFocused();
  expect(await place(page)).toBe('songs');
});

test('1000 songs: only the rows in view are drawn, a search takes less than a frame, and the place is kept', async ({ page }) => {
  await songs.start(page);
  await ready(page);
  await songs.show(page);
  await app(page, (a) => {
    a.entries = [
      ...a.entries,
      ...Array.from({ length: 1000 }, (_, i) => ({
        id: `x${i}`,
        title: `Song ${i} ${['Amber', 'Bramble', 'Cinder', 'Dune'][i % 4]}`,
        artist: `Artist ${i % 40}`,
        tags: i % 3 ? [] : ['To learn'],
        author: 'user',
        format: 'json',
        source: 'imported',
        addedAt: 1000 - i,
      })),
    ];
  });
  await expect(page.getByText(/^10\d\d songs$/)).toBeVisible();
  expect(await songs.list(page).locator('.songs .rows .row').count()).toBeLessThan(40);
  const search = page.getByRole('searchbox', { name: 'Find a song' });
  await search.fill('song 7');
  await search.fill('');
  // The work of one key press, drawn: the best of a few, since other tests run beside this one.
  const took = await page.evaluate(async () => {
    const field = document.querySelector<HTMLInputElement>('#page input[type=search]')!;
    const times: number[] = [];
    for (const text of ['c', 'ci', 'cin', 'cind', 'cinde', 'cinder', '']) {
      const from = performance.now();
      field.value = text;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
      document.body.getBoundingClientRect();
      times.push(performance.now() - from);
      await new Promise(requestAnimationFrame);
    }
    return times.sort((a, b) => a - b);
  });
  console.log('search over 1000 songs, ms per key:', took.map((t) => t.toFixed(1)).join(' '));
  expect(took[3]).toBeLessThan(16);

  await page.locator('#page').evaluate((el) => (el.scrollTop = 20_000));
  const seen = songs
    .list(page)
    .locator('.songs .title', { hasText: /^Song 3\d\d/ })
    .first();
  await expect(seen).toBeVisible();
  const at = await page.locator('#page').evaluate((el) => el.scrollTop);
  await page.keyboard.press('Control+b');
  await page.keyboard.press('Control+b');
  await expect.poll(() => page.locator('#page').evaluate((el) => el.scrollTop)).toBe(at);
});

test('a heading sorts, again the other way round; what isn’t known stays last', async ({ page }) => {
  await songs.start(page);
  await songs.show(page);
  await expect.poll(() => app(page, (a) => a.summaries.settled), { timeout: 20_000 }).toBeGreaterThan(0);
  const head = (name: string) => page.getByRole('columnheader', { name });
  await head('Tempo').getByRole('button').click();
  await expect(head('Tempo')).toHaveAttribute('aria-sort', 'ascending');
  const tempos = async () => (await songs.list(page).locator('.rows .tempo').allInnerTexts()).map((t) => parseInt(t));
  const up = await tempos();
  expect(up).toEqual([...up].sort((a, b) => a - b));
  await head('Tempo').getByRole('button').click();
  await expect(head('Tempo')).toHaveAttribute('aria-sort', 'descending');
  expect(await tempos()).toEqual([...up].sort((a, b) => b - a));
  await head('Key').getByRole('button').click();
  await expect(head('Key')).toHaveAttribute('aria-sort', 'ascending');
  for (let i = 0; i < 2; i++) {
    const keys = await songs.list(page).locator('.rows .key').allInnerTexts();
    expect(keys.filter(Boolean).length).toBeGreaterThan(1);
    expect(keys.findIndex((k) => !k)).toBe(keys.filter(Boolean).length);
    await head('Key').getByRole('button').click();
  }
});

/** Minutes of practice on some of the last days (0 is today), on a song of one's own. */
async function minutes(page: Page, days: [daysAgo: number, minutes: number][]) {
  await songs.start(page);
  await page.evaluate(async (song) => (window as any).fretline.importFiles([new File([song], 'week.json')]), MINIMAL);
  await expect.poll(() => app(page, (a) => a.current?.title === 'Minimal' && a.current.source)).toBe('imported');
  await page.evaluate((days) => {
    const line = ([ago, min]: [number, number]) => {
      const t = new Date();
      t.setDate(t.getDate() - ago);
      return JSON.stringify({ t: t.toISOString(), e: 'session_end', playedMs: min * 60_000 }) + '\n';
    };
    localStorage.setItem(`fretline.stats.${(window as any).fretline.current.id}`, days.map(line).join(''));
  }, days);
}

test('this week from Monday to today, without last week, and a daily goal set on the spot', async ({ page }) => {
  // A Wednesday: the Sunday before is last week's.
  await page.clock.install({ time: new Date('2026-12-23T12:00:00') });
  await minutes(page, [
    [3, 50],
    [2, 18],
    [1, 34],
    [0, 14],
  ]);
  await page.reload();
  const week = page.getByRole('region', { name: 'This week' });
  await expect(week).toContainText('1 h 6 min');
  await expect(week.getByRole('img')).toHaveAttribute('aria-label', '1 h 6 min this week. Monday 18 min, Tuesday 34 min, Today 14 min');
  await expect(week.locator('.names .today')).toHaveText('W');
  await week.getByRole('button', { name: 'Set a daily goal' }).click();
  await page.getByRole('menuitemcheckbox', { name: '20 minutes a day' }).click();
  // Tuesday met it, Monday didn't.
  await expect(week.getByRole('button')).toHaveText('14 of 20 min today');
  await week.getByRole('button').click();
  await page.getByRole('menuitemcheckbox', { name: '15 minutes a day' }).click();
  await expect(week.getByRole('button')).toHaveText('14 of 15 min today, 3 days in a row');
  await week.getByRole('button').click();
  await page.getByRole('menuitem', { name: 'No daily goal' }).click();
  await expect(week.getByRole('button')).toHaveText('Set a daily goal');
  await week.getByRole('button').click();
  await page.getByRole('menuitem', { name: 'Another number' }).click();
  await expect(page.getByRole('spinbutton', { name: /^Daily goal/ })).toBeVisible();
});

test('one song of one’s own, and one that can’t be opened as the last one', async ({ page }) => {
  await minutes(page, []);
  await app(page, (a) => a.updateSettings((s: any) => (s.library.showExamples = false)));
  await page.reload();
  await expect(hero(page).getByRole('heading', { name: 'Minimal' })).toBeVisible();
  await expect(page.getByText('Your other songs go here.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Join your band' })).toHaveCount(0);
  // Its file gets damaged.
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((done) => {
      const open = indexedDB.open('fretline', 1);
      open.onsuccess = () => done(open.result);
    });
    const files = db.transaction('files', 'readwrite').objectStore('files');
    const all = await new Promise<any[]>((done) => (files.getAll().onsuccess = (e) => done((e.target as IDBRequest).result)));
    await new Promise((done) => (files.put({ ...all[0], bytes: new TextEncoder().encode('{"format":') }).onsuccess = done));
    db.close();
  });
  await page.reload();
  await expect(hero(page)).toContainText('This song can’t be opened');
  await hero(page).getByRole('button', { name: 'Open' }).click();
  await expect(page.locator('#score').getByRole('alert')).toContainText('does not pass validation');
  await page.keyboard.press('Control+b');
  await expect(heading(page, 'Home')).toBeVisible();
});

test('rows grow with larger text, and every song is still reached', async ({ page }) => {
  await songs.start(page);
  await songs.show(page);
  await expect(songs.titles(page).first()).toBeVisible();
  // Text alone twice as large, as a user's own style sheet makes it.
  await page.addStyleTag({
    content: '.songs .title, .lines span { font-size: 30px !important } .songs .meta, .lines small { font-size: 26px !important }',
  });
  const rows = page.locator('.songs .rows .row');
  await expect.poll(async () => (await rows.first().boundingBox())!.height).toBeGreaterThan(70);
  const cut = () => rows.locator('.open').evaluateAll((all) => all.filter((x) => x.scrollHeight > x.clientHeight).length);
  expect(await cut()).toBe(0);
  await songs
    .opener(page, (await songs.titles(page).first().textContent())!)
    .first()
    .focus();
  await page.keyboard.press('End');
  const last = rows.last();
  await expect(last.locator('.open')).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 1 });
  expect(await last.getAttribute('aria-rowindex')).toBe(await page.locator('.songs[role=grid]').getAttribute('aria-rowcount'));
  expect(await cut()).toBe(0);
});

test('on a phone a part of the map has its whole name or none', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  const parts = page.locator('.hero .part:has(.part-name)');
  await expect.poll(() => parts.count()).toBeGreaterThan(1);
  const names = await parts.evaluateAll((all) =>
    all.map((p) => {
      const line = p.querySelector('.line')!.getBoundingClientRect();
      const name = p.querySelector('.part-name')!.getBoundingClientRect();
      return name.top >= line.bottom - 1
        ? 'none'
        : name.right <= line.right + 0.5 && Math.abs(name.top - line.top) < 1.5 && name.bottom <= line.bottom + 1.5
          ? 'whole'
          : 'cut';
    }),
  );
  expect(names).not.toContain('cut');
  expect(names).toContain('whole');
});

test('a demo says “not yet” until it is played, also after a restart', async ({ page }) => {
  await page.goto('/');
  await songs.show(page);
  const demo = songs.row(page, 'Glass Harbor');
  await expect(demo).toContainText('not yet');
  await songs.toSong(page);
  await ready(page);
  await page.keyboard.press('Space');
  await expect.poll(() => app(page, (a) => a.playing)).toBe(true);
  await page.keyboard.press('Space');
  await songs.show(page);
  await expect(demo).toContainText('today');
  await page.reload();
  await songs.show(page);
  await expect(demo).toContainText('today');
});
