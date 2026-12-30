// Shared songs (docs/22) in two browsers against the local sync server from e2e/sync.ts (started by
// playwright.config.ts: always in CI, locally with E2E_SYNC=1). Both sign in; Ville has Bands
// (docs/29). Accounts, removal, handover and read-only rooms are in coop.e2e.ts.
import { expect, test, type Page } from '@playwright/test';
import { app, device, shareSong, signIn, whoCanEdit } from './accounts.ts';
import { editTrack, toPlay } from './modes.ts';
import { setBands, SYNC_E2E } from './sync.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as songs from './songs.ts';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');
const run = Date.now().toString(36);
const shot = (p: Page, name: string) =>
  process.env.SCREENSHOTS ? p.screenshot({ path: join(process.env.SCREENSHOTS, `${name}.png`) }) : Promise.resolve();

test.skip(!SYNC_E2E, 'needs the local sync server: E2E_SYNC=1');
test.describe.configure({ mode: 'serial' });

const beat = (p: Page, i: number) => app(p, (a) => a.songData.sections[0].bars[0].tracks.gtr.beats).then((b: any) => b[i]);

let a: Page; // Ville, with Bands
let b: Page; // Bandmate

test.afterAll(async () => {
  for (const p of [a, b]) await p?.context().close();
});

/** What a page knows about carets in the shared song, for a failure message. */
const caretState = (p: Page) =>
  app(p, (x) => ({
    state: x.shared.state,
    me: x.shared.myId,
    members: x.shared.members.map((m: any) => `${m.id}:${m.name}`),
    online: x.shared.online,
    received: x.shared.carets,
    sentAt: x.shared.sentAt,
    editing: x.editing,
    editCaret: x.editCaret,
    shown: x.songData ? x.shared.bandCarets(x.songData).map((c: any) => ({ name: c.member.name, caret: c.caret })) : null,
    rendering: x.rendering,
    bands: document.querySelectorAll('.band').length,
  }));

/** `p` shows the bandmate's caret with their name. On failure, says what each side knew. */
async function seesCaret(p: Page, name: string, other: Page) {
  try {
    await expect(p.locator('.band')).toHaveText(name);
  } catch (e) {
    const info = JSON.stringify({ seer: await caretState(p), sender: await caretState(other) }, null, 1);
    throw new Error(`${(e as Error).message}\n\nCaret state:\n${info}`, { cause: e });
  }
}

test('make shared and join with the link', async ({ browser }) => {
  a = await device(browser, 'Ville');
  await signIn(a, `ville-${run}@example.test`);
  setBands(`ville-${run}@example.test`, Date.now() + 30 * 86_400_000);
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = 'Shared E2E';
  await songs.importFile(a, { name: 's.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(() => app(a, (x) => x.current?.title)).toBe('Shared E2E');
  await shareSong(a, 'Shared E2E');
  await expect.poll(() => app(a, (x) => `${x.current?.source} ${x.shared.state}`), { timeout: 10_000 }).toBe('shared online');
  await expect.poll(() => app(a, (x) => x.shared.link)).toBeTruthy();
  const link = (await app(a, (x) => x.shared.link)) as string;
  await a.keyboard.press('Escape');

  b = await device(browser, 'Bandmate');
  await signIn(b, `band-${run}@example.test`);
  await songs.join(b);
  await b.getByRole('textbox').last().fill(link);
  await b.getByRole('button', { name: 'Join', exact: true }).click();
  await expect.poll(() => app(b, (x) => `${x.current?.title} ${x.shared.state}`), { timeout: 10_000 }).toBe('Shared E2E online');
  await expect(b.getByText(/^You’re in Ville’s band\. Press Edit to change the tab together/)).toBeVisible();
  await expect.poll(() => app(b, (x) => x.shared.online.length)).toBe(2);
});

test('edit together, undo own change', async () => {
  await editTrack(a);
  await a.keyboard.press('ArrowDown');
  await a.keyboard.press('1');
  await a.keyboard.press('2');
  await expect.poll(async () => (await beat(b, 0)).notes.find((n: any) => n.s === 2)?.f).toBe(12);

  await editTrack(b);
  await b.keyboard.press('ArrowRight');
  await b.keyboard.press('ArrowDown');
  await b.keyboard.press('ArrowDown');
  await b.keyboard.press('5');
  await expect.poll(async () => (await beat(a, 1)).notes.find((n: any) => n.s === 3)?.f).toBe(5);
  // Each sees the other's caret, named.
  await seesCaret(a, 'Bandmate', b);
  await seesCaret(b, 'Ville', a);

  // Undo takes back only Ville's note.
  await a.keyboard.press('Control+z');
  await expect.poll(async () => (await beat(b, 0)).notes.some((n: any) => n.s === 2)).toBe(false);
  expect((await beat(b, 1)).notes.find((n: any) => n.s === 3)?.f).toBe(5);
});

test('a take shared by Ville shows up for the bandmate', async () => {
  // A take shared by Ville (uploaded as the app does) shows up for the bandmate, who can play it.
  await a.evaluate(async () => {
    const s = (window as any).fretline.shared.conn.shared;
    const n = 48_000;
    const buf = new DataView(new ArrayBuffer(44 + n * 2));
    const w = (o: number, t: string) => [...t].forEach((c, i) => buf.setUint8(o + i, c.charCodeAt(0)));
    w(0, 'RIFF');
    buf.setUint32(4, 36 + n * 2, true);
    w(8, 'WAVEfmt ');
    buf.setUint32(16, 16, true);
    buf.setUint16(20, 1, true);
    buf.setUint16(22, 1, true);
    buf.setUint32(24, 48_000, true);
    buf.setUint32(28, 96_000, true);
    buf.setUint16(32, 2, true);
    buf.setUint16(34, 16, true);
    w(36, 'data');
    buf.setUint32(40, n * 2, true);
    const meta = { track: 'gtr', name: 'Ville 1', startMs: 0, offsetMs: 0, durationMs: 1000 };
    const res = await fetch(`${s.server}/api/rooms/${s.room}/takes/${s.song}/e2etake`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${s.key}`, 'X-Take': JSON.stringify(meta) },
      body: buf.buffer,
    });
    if (!res.ok) throw new Error(await res.text());
  });
  await expect.poll(() => app(b, (x) => x.rec?.takesOf(0).map((t: any) => `${t.name} ${t.shared}`))).toEqual(['Ville 1 true']);
  // Only Ville can rename it.
  await app(b, (x) => x.rec.rename(0, 'e2etake', 'Mine now'));
  expect(await app(b, (x) => x.rec.message)).toContain('only they can change it');
  await app(a, (x) => x.rec.rename(0, 'e2etake', 'Ville solo'));
  await expect.poll(() => app(b, (x) => x.rec.takesOf(0)[0]?.name)).toBe('Ville solo');
});

test('the bandmate can play the shared take', async () => {
  await app(b, (x) => x.rec.choose(0, 'e2etake'));
  await expect.poll(() => app(b, (x) => x.rec.replaced.has(0))).toBe(true);
});

test('history: restore how it was shared', async () => {
  // History: sessions by person; restoring the first version takes both notes away, for both.
  await toPlay(b);
  await toPlay(a);
  await app(a, (x) => x.openHistory());
  await expect(a.locator('dialog[open]').getByText('Bandmate', { exact: true })).toBeVisible();
  await a.getByRole('button', { name: 'Restore to how it was shared' }).click();
  await expect.poll(async () => (await beat(b, 1)).notes.some((n: any) => n.s === 3)).toBe(false);
  await a.keyboard.press('Escape');
  // The owner sees the bandmate in People.
  await whoCanEdit(a, 'Shared E2E');
  await expect(a.locator('dialog[open]').getByText('Bandmate', { exact: true })).toBeVisible();
  // Back to the ways to share, and out.
  await a.keyboard.press('Escape');
  await a.keyboard.press('Escape');
});

test('notes on bars', async () => {
  // Notes on bars: Ville pins one, the bandmate sees its marker, can't edit it, and resolves it.
  await a.getByRole('button', { name: /^Band:/ }).click();
  const notes = a.getByRole('complementary');
  await notes.getByRole('button', { name: 'Add at bar 1' }).click();
  await notes.getByLabel('New note').fill('Palm-mute this bar');
  await notes.getByRole('button', { name: 'Add note' }).click();
  await expect(notes.getByText('Palm-mute this bar')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(a.locator('.note-mark')).toHaveCount(1);
  await b.locator('.note-mark').click();
  const theirs = b.getByRole('complementary');
  await expect(theirs.getByText('Palm-mute this bar')).toBeVisible();
  await expect(theirs.getByRole('list', { name: 'Open notes' }).getByText('Ville', { exact: true })).toBeVisible();
  await expect(theirs.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
  await theirs.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(a.locator('.note-mark')).toHaveCount(0);
  await b.keyboard.press('Escape');
});

test('presence: who is here, their selection, and what changed lately', async () => {
  // Ville selects bar 1 (Ctrl+A): the bandmate sees it tinted in Ville's colour, not only the caret.
  await editTrack(a);
  await a.keyboard.press('Control+a');
  await expect.poll(() => b.locator('.band-sel').count()).toBeGreaterThan(0);
  await shot(b, 'bandmate-selection');

  await b.getByRole('button', { name: /^Band: Ville is here/ }).click();
  const pop = b.getByRole('complementary', { name: 'Ville’s band' });
  const here = pop.getByRole('list', { name: 'Who is here' });
  await expect(here.getByText('Ville', { exact: true })).toBeVisible();
  await expect(here.getByText(/^Editing .*bar 1$/)).toBeVisible();
  const feed = pop.getByRole('list', { name: 'Changes' });
  await expect(feed.getByText(/made \d+ changes?/).first()).toBeVisible();
  await expect(feed.getByText('recorded “Ville solo” on')).toBeVisible();
  await expect(feed.getByText('left a note on bar 1')).toBeVisible();
  await expect(feed.getByText('marked a note on bar 1 as done')).toBeVisible();
  await shot(b, 'band-panel');
  await pop.evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)).then(() => {}));
  // It fits a narrow window too, and Escape gives the focus back to its button.
  const wide = b.viewportSize()!;
  for (const width of [600, 690, 899, 900]) {
    await b.setViewportSize({ width, height: 800 });
    const at = (await pop.boundingBox())!;
    expect(at.x).toBeGreaterThanOrEqual(0);
    expect(at.x + at.width).toBeLessThanOrEqual(width);
  }
  await b.setViewportSize(wide);
  await pop.press('Escape');
  await expect(pop).toHaveCount(0);
  await expect(b.getByRole('button', { name: /^Band: / })).toBeFocused();
  await b.keyboard.press('Enter');
  await expect(pop).toBeVisible();
  // Go there takes you to the bandmate, and the panel stays.
  await app(b, (x) => x.goToWrittenBar(1));
  await expect(pop.getByRole('button', { name: 'Add at bar 2' })).toBeVisible();
  await pop.getByRole('button', { name: 'Go there, to Ville' }).click();
  await expect(pop.getByRole('button', { name: 'Add at bar 1' })).toBeVisible();
  await b.keyboard.press('Escape');
  await expect(pop).toHaveCount(0);
  await toPlay(a);
  await expect.poll(() => b.locator('.band-sel').count()).toBe(0);
});

/** The open song's recordings on this device, once the open song is of `source`. */
const audioOf = (p: Page, source: string) =>
  p.evaluate((source) => {
    const x = (window as any).fretline;
    if (x.current?.source !== source) return x.current?.source;
    return {
      takes: x.rec.takesOf(0).map((t: any) => t.name),
      plays: x.rec.replaced.has(0),
      clips: x.backing.list.filter((c: any) => x.backing.isLoaded(c.id)).map((c: any) => c.name),
    };
  }, source);

test('make a copy', async () => {
  await songs.menu(b, 'Shared E2E', 'Make a copy');
  await expect.poll(() => app(b, (x) => x.listed.some((e: any) => e.source === 'imported' && e.title === 'Shared E2E (copy)'))).toBe(true);
  // With the take this device had played, now the bandmate's own to rename.
  await expect.poll(() => audioOf(b, 'imported')).toEqual({ takes: ['Ville solo'], plays: true, clips: [] });
  await app(b, (x) => x.rec.rename(0, 'e2etake', 'My solo'));
  // A backing track, to go along when the copy is shared.
  await b.evaluate(async () => {
    const x = (window as any).fretline;
    await x.backing.importSource({ name: 'Drums.wav', file: new File([await x.rec.takeWav('e2etake')], 'Drums.wav') });
  });
  await expect.poll(() => audioOf(b, 'imported')).toEqual({ takes: ['My solo'], plays: true, clips: ['Drums'] });
});

test('add a song to the band: new and changed in the list', async () => {
  // The bandmate shares their copy: it goes into Ville's band with no new invite link or sign-up.
  await songs.menu(b, 'Shared E2E (copy)', 'Share');
  const dlg = b.locator('dialog[open]');
  await dlg.getByRole('button', { name: 'Share it with a band' }).click();
  await expect(dlg.getByRole('heading', { name: 'Share Shared E2E (copy) with Ville’s band' })).toBeVisible();
  await expect(dlg.getByRole('radio', { name: /Ville’s band/ })).toBeChecked();
  await expect(dlg.getByText('Sign in', { exact: true })).toHaveCount(0);
  await shot(b, 'add-to-band');
  await dlg.getByRole('button', { name: 'Add to Ville’s band' }).click();
  // The window goes on with the band's song.
  await expect(dlg.getByRole('button', { name: 'Copy invite link' })).toBeVisible();
  await b.keyboard.press('Escape');
  await expect(dlg).toHaveCount(0);
  await expect.poll(() => app(b, (x) => `${x.current?.title} ${x.current?.source}`)).toBe('Shared E2E (copy) shared');
  await expect.poll(() => audioOf(b, 'shared')).toEqual({ takes: ['My solo'], plays: true, clips: ['Drums'] });

  // Ville is told and sees it in the list, marked new.
  await expect(a.getByText('New in your band: “Shared E2E (copy)”.')).toBeVisible();
  const row = (p: Page, title: string) =>
    songs
      .list(p)
      .locator('.songs .row')
      .filter({ has: p.getByText(title, { exact: true }) });
  await songs.show(a);
  await expect(row(a, 'Shared E2E (copy)').locator('.badge')).toHaveText('new');
  await shot(a, 'library-new');

  // Opened once, it's seen. Back on the first song, the bandmate changes the copy: Ville's library says who.
  await app(a, (x) => x.open(x.entries.find((e: any) => e.title === 'Shared E2E (copy)')));
  await expect.poll(() => app(a, (x) => `${x.current?.title} ${x.shared.state}`)).toBe('Shared E2E (copy) online');
  await songs.show(a);
  await expect(row(a, 'Shared E2E (copy)').locator('.badge')).toHaveCount(0);
  // The song Ville was just in, edits and all, isn't "changed": Ville has seen every version of it.
  await app(a, (x) => x.shared.checkChanges(true));
  await expect(row(a, 'Shared E2E').getByRole('img', { name: 'Changed' })).toHaveCount(0);
  await app(a, (x) => x.open(x.entries.find((e: any) => e.title === 'Shared E2E')));
  await app(a, (x) => x.shared.checkChanges(true));
  await songs.show(a);
  await expect(row(a, 'Shared E2E (copy)').getByRole('img', { name: 'Changed' })).toHaveCount(0);
  await expect.poll(() => app(a, (x) => `${x.current?.title} ${x.shared.state}`)).toBe('Shared E2E online');
  await songs.toSong(b);
  await editTrack(b);
  await b.keyboard.press('ArrowDown');
  await b.keyboard.press('7');
  await toPlay(b);
  await expect
    .poll(async () => {
      await app(a, (x) => x.shared.checkChanges(true));
      return row(a, 'Shared E2E (copy)').locator('.meta').textContent();
    })
    .toMatch(/^Bandmate changed it (just now|\d+ min ago)$/);
  await expect(row(a, 'Shared E2E (copy)').getByRole('img', { name: 'Changed' })).toBeVisible();
  await shot(a, 'library-changed');

  // Ville adds another song to his own band while in it: he's told it's in, the bandmate that it's new.
  const third = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  third.meta.title = 'Third E2E';
  await songs.importFile(a, { name: 't.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(third)) });
  await expect.poll(() => app(a, (x) => x.current?.title)).toBe('Third E2E');
  await songs.menu(a, 'Third E2E', 'Share');
  await a.getByRole('dialog').getByRole('button', { name: 'Share it with a band' }).click();
  await a.getByRole('dialog', { name: 'Share Third E2E with your band' }).getByRole('button', { name: 'Add to your band' }).click();
  await expect(a.getByText('“Third E2E” is in your band now. Bandmates see it among the band’s songs.')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(b.getByText('New in your band: “Third E2E”.')).toBeVisible();
  await a.waitForTimeout(500);
  await expect(a.getByText('New in your band: “Third E2E”.')).toHaveCount(0);
});

test('notes are easy to find: Note on this bar, the band says how many, and the band is told', async () => {
  for (const p of [a, b]) {
    await app(p, (x) => x.open(x.entries.find((e: any) => e.title === 'Shared E2E')));
    await expect.poll(() => app(p, (x) => `${x.current?.title} ${x.shared.state}`)).toBe('Shared E2E online');
  }
  // They open from the band in the top bar, in Play mode too.
  await a.getByRole('button', { name: /^Band: / }).click();
  await a
    .getByRole('complementary')
    .getByRole('button', { name: /^Add at bar/ })
    .click();
  await expect(a.getByRole('complementary').getByLabel('New note')).toBeFocused();
  // Esc leaves the note, then the panel.
  await a.keyboard.press('Escape');
  await expect(a.getByLabel('New note')).toHaveCount(0);
  await a.keyboard.press('Escape');

  // The bandmate right-clicks (here: the menu key) in Edit mode: Note on this bar opens the panel ready to type.
  await editTrack(b);
  await b.keyboard.press('ContextMenu');
  await expect(b.getByRole('menuitem', { name: /^Note on this bar/ })).toBeVisible();
  await shot(b, 'note-menu');
  await b.getByRole('menuitem', { name: /^Note on this bar/ }).click();
  const dlg = b.getByRole('complementary');
  await expect(dlg.getByLabel('New note')).toBeFocused();
  await b.keyboard.type('New chorus riff here');
  await dlg.getByRole('button', { name: 'Add note' }).click();
  await expect(dlg.getByText('New chorus riff here')).toBeVisible();
  await b.keyboard.press('Escape');
  await toPlay(b);

  // Ville is told who wrote it and where, and Show opens it.
  await expect(a.getByText('Bandmate left a note on bar 1: “New chorus riff here”')).toBeVisible();
  await expect(a.getByRole('button', { name: /^Band: .*, 1 note open$/ })).toBeVisible();
  await shot(a, 'note-toast');
  await a.getByRole('button', { name: 'Show', exact: true }).click();
  await expect(a.getByRole('list', { name: 'Open notes' }).getByText('New chorus riff here')).toBeVisible();
  await a.keyboard.press('Escape');
});

// A close the server doesn't answer leaves the browser's socket in CLOSING for about 10 s.
test('the server answers a close: the socket is closed at once', async () => {
  const closes = await a.evaluate(async () => {
    const s = (window as any).fretline.shared.conn.shared;
    const close = (code?: number) =>
      new Promise<{ readyState: number; code: number; clean: boolean; ms: number }>((resolve, reject) => {
        const ws = new WebSocket(`${s.server.replace(/^http/, 'ws')}/api/rooms/${s.room}/ws`);
        let at = 0;
        ws.onopen = () => {
          at = performance.now();
          ws.close(code);
        };
        ws.onclose = (e) => {
          if (!at) return reject(new Error(`never opened: ${e.code}`));
          resolve({ readyState: ws.readyState, code: e.code, clean: e.wasClean, ms: performance.now() - at });
        };
      });
    // Without a code (as the app closes), with the normal one, and with one of our own.
    return Promise.all([close(), close(1000), close(4000)]);
  });
  expect(closes.map(({ readyState, code, clean }) => ({ readyState, code, clean }))).toEqual([
    { readyState: 3, code: 1000, clean: true },
    { readyState: 3, code: 1000, clean: true },
    { readyState: 3, code: 4000, clean: true },
  ]);
  // Milliseconds in practice; well under the browser's 10 s either way.
  expect(Math.max(...closes.map((c) => c.ms))).toBeLessThan(1000);
});
