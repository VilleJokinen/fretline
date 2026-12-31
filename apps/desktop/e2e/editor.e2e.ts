// Tab editor preview (ADR-0009): Edit mode, caret, keyboard entry, click to place, undo.
import { expect, test, type Page } from '@playwright/test';
import { editTrack, pickMore, toPlay } from './modes.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as songs from './songs.ts';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');

const editSong = (page: Page) => page.evaluate(() => (window as any).fretline.editor?.song ?? null);
const caret = (page: Page) => page.evaluate(() => (window as any).fretline.editCaret);
/** From ⋯ of the part or the bar in the details. */
async function more(page: Page, of: 'part' | 'bar', item: string) {
  await page.getByRole('button', { name: `More for the ${of}` }).click();
  await page.getByRole('menuitem', { name: item }).click();
}
/** Where the caret is, as the dock says it. */
const says = (page: Page) => page.locator('.at-caret b');

async function importAndEdit(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await songs.start(page);
  await page.evaluate(() => (window as any).fretline.updateSettings((s: any) => (s.display.tabEditor = true)));
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = 'Editor E2E';
  await songs.importFile(page, { name: 'edit.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(async () => await page.evaluate(() => (window as any).fretline.current?.title)).toBe('Editor E2E');
  await expect.poll(async () => page.evaluate(() => !!(window as any).fretline.score), { timeout: 15_000 }).toBe(true);
  await editTrack(page);
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.editing)).toBe(true);
  return errors;
}

/**
 * Waits until the layout on screen is of the song as last edited. A render runs in a worker, so
 * `rendering` is still false for a moment after a keypress; the layout then still belongs to the old score.
 */
async function drawn(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const a = (window as any).fretline;
        const api = a.player.api;
        return !a.rendering && api.boundsLookup?.findMasterBarByIndex(0)?.bars[0]?.bar.staff.track.score === api.score;
      }),
    )
    .toBe(true);
}

test('types frets, moves the caret, changes durations and undoes', async ({ page }) => {
  const errors = await importAndEdit(page);
  const caretEl = page.locator('.caret');
  await expect(caretEl).toBeVisible();

  await page.keyboard.press('ArrowDown'); // string 2
  await page.keyboard.press('1');
  await page.keyboard.press('2');
  const s1 = await editSong(page);
  const firstBeat = (s: any) => s.sections[0].bars[0].tracks.gtr.beats[0];
  expect(firstBeat(s1).notes.find((n: any) => n.s === 2)?.f).toBe(12);

  await page.keyboard.press('ArrowRight');
  expect((await caret(page)).beat).toBe(1);
  await page.keyboard.press('p');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  expect(firstBeat(await editSong(page)).notes.find((n: any) => n.s === 2)).toBeUndefined();

  // The score re-renders after an edit and the caret follows.
  const before = await page.evaluate(() => (window as any).fretline.renderVersion);
  await page.keyboard.press('7');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.renderVersion)).toBeGreaterThan(before);
  await expect(caretEl).toBeVisible();
  expect(errors).toEqual([]);
});

test('a click puts the caret on the beat and string under it; Esc stays in Edit, the Play tab leaves', async ({ page }) => {
  await importAndEdit(page);
  const target = await page.evaluate(() => {
    const a = (window as any).fretline;
    return a.player.caretBox(a.editTrack, 0, 3, 4);
  });
  expect(target).not.toBeNull();
  const host = page.locator('.host');
  const box = (await host.boundingBox())!;
  await page.mouse.click(box.x + target.x + target.w / 2, box.y + target.y);
  expect(await caret(page)).toMatchObject({ bar: 0, beat: 3, string: 4 });
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => (window as any).fretline.editing)).toBe(true);
  await toPlay(page);
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.editing)).toBe(false);
  await expect(page.locator('.caret')).toBeHidden();
});

test('edits are saved: after 1.5 s, and on leaving Edit mode', async ({ page }) => {
  const errors = await importAndEdit(page);
  const stored = () =>
    page.evaluate(async () => {
      const a = (window as any).fretline;
      const r = await a.library.read(a.current.id);
      const text = typeof r.data === 'string' ? r.data : new TextDecoder().decode(r.data);
      return JSON.parse(text);
    });
  const fretOn = (s: any, string: number) => s.sections[0].bars[0].tracks.gtr.beats[0].notes.find((n: any) => n.s === string)?.f;
  const rev0 = (await stored()).meta.revision ?? 1;

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('9');
  expect(fretOn(await stored(), 2)).not.toBe(9);
  await expect.poll(async () => fretOn(await stored(), 2), { timeout: 5_000 }).toBe(9);
  expect((await stored()).meta.revision).toBe(rev0 + 1);

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('5');
  await toPlay(page);
  await expect.poll(async () => fretOn(await stored(), 3)).toBe(5);
  expect((await stored()).meta.revision).toBe(rev0 + 2);

  // Space in Edit mode plays from the caret's beat. E goes back to the track last edited.
  await page.keyboard.press('e');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.editing)).toBe(true);
  await page.keyboard.press('Control+ArrowRight');
  const tick = await page.evaluate(() => {
    const a = (window as any).fretline;
    return a.player.beatTick(a.editTrack, a.editCaret.bar, a.editCaret.beat);
  });
  expect(tick).toBeGreaterThan(0);
  await page.keyboard.press('Space');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.playing)).toBe(true);
  expect(await page.evaluate(() => (window as any).fretline.playStartTick)).toBe(tick);
  await page.keyboard.press('Space');
  expect(errors).toEqual([]);
});

test('a change from outside (Claude) while editing: reloads when clean, keeps unsaved edits', async ({ page }) => {
  await importAndEdit(page);
  // Stand-in for the MCP server writing the song, then the library watcher reporting it.
  const outsideWrite = (title: string) =>
    page.evaluate(async (title) => {
      const a = (window as any).fretline;
      const r = await a.library.read(a.current.id);
      const song = JSON.parse(typeof r.data === 'string' ? r.data : new TextDecoder().decode(r.data));
      song.meta.title = title;
      await a.library.saveSong(a.current.id, JSON.stringify(song), song.meta.revision ?? 1, false);
      await a.onLibraryChanged([a.current.id]);
    }, title);
  const stored = () =>
    page.evaluate(async () => {
      const a = (window as any).fretline;
      const r = await a.library.read(a.current.id);
      return JSON.parse(typeof r.data === 'string' ? r.data : new TextDecoder().decode(r.data));
    });

  // Change events within 2 s of the app's own write (the import) count as its echo.
  await page.waitForTimeout(2100);
  await outsideWrite('From Claude');
  expect((await editSong(page)).meta.title).toBe('From Claude');
  expect(await page.evaluate(() => (window as any).fretline.editing)).toBe(true);

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('4');
  const rev = (await stored()).meta.revision;
  await outsideWrite('Second write');
  const after = await stored();
  expect(after.sections[0].bars[0].tracks.gtr.beats[0].notes.find((n: any) => n.s === 2)?.f).toBe(4);
  expect(after.meta.revision).toBe(rev + 2);
  await expect(page.getByText('changed outside the editor while you edited')).toBeVisible();
});

test('closing the window saves edits still waiting for the autosave', async ({ page }) => {
  await importAndEdit(page);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('8');
  const t0 = Date.now();
  // The browser build saves on pagehide; Tauri runs the same flush from onCloseRequested.
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const a = (window as any).fretline;
        const r = await a.library.read(a.current.id);
        const s = JSON.parse(typeof r.data === 'string' ? r.data : new TextDecoder().decode(r.data));
        return s.sections[0].bars[0].tracks.gtr.beats[0].notes.find((n: any) => n.s === 2)?.f;
      }),
    )
    .toBe(8);
  expect(Date.now() - t0).toBeLessThan(1200);
});

test('toolbar: buttons edit the beat under the caret, the dock says where the caret is', async ({ page }) => {
  const errors = await importAndEdit(page);
  const bar = page.getByRole('toolbar', { name: 'Tab editor' });
  await expect(bar).toBeVisible();
  await expect(says(page)).toHaveText('D# string, empty');
  await expect(bar.locator('[aria-live]')).toHaveText('Bar 1, beat 1 of 7, string 1, empty');

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('5');
  await expect(says(page)).toHaveText('A# string, fret 5');
  await bar.getByRole('button', { name: 'Palm mute' }).click();
  await expect(bar.getByRole('button', { name: 'Palm mute' })).toHaveAttribute('aria-pressed', 'true');
  const firstBeat = (s: any) => s.sections[0].bars[0].tracks.gtr.beats[0];
  expect(firstBeat(await editSong(page)).notes.find((n: any) => n.s === 2).tech).toContain('pm');

  await bar.getByRole('button', { name: 'Sixteenth note' }).click();
  expect(firstBeat(await editSong(page)).d).toBe(16);
  await expect(bar.getByRole('button', { name: 'Sixteenth note' })).toHaveAttribute('aria-pressed', 'true');

  // Keys keep working after a toolbar click (the buttons don't take focus).
  await page.keyboard.press('ArrowRight');
  await expect(bar.locator('[aria-live]')).toHaveText(/^Bar 1, beat 2 of /);

  await bar.getByRole('button', { name: 'Undo' }).click();
  expect(firstBeat(await editSong(page)).d).toBe(8);
  await expect(page.locator('.topbar').getByText('Saved', { exact: true })).toBeVisible({ timeout: 5_000 });

  await toPlay(page);
  await expect(bar).toBeHidden();
  expect(errors).toEqual([]);
});

test('New song: the dialog creates a blank song and opens it in Edit mode', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await songs.start(page);
  await page.evaluate(() => (window as any).fretline.updateSettings((s: any) => (s.display.tabEditor = true)));
  await songs.show(page);
  await page.getByRole('button', { name: 'New song' }).click();
  const dialog = page.getByRole('dialog', { name: 'New song' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Name').fill('Fresh Riff');
  await dialog.getByRole('button', { name: 'Bass', exact: true }).click();
  await expect(dialog.getByLabel('Tuning')).toHaveValue('Standard');
  await dialog.getByLabel('Meter').selectOption('3/4');
  await dialog.getByRole('spinbutton', { name: 'Bars' }).fill('4');
  await dialog.getByRole('button', { name: 'Create song' }).click();
  await expect(dialog).toBeHidden();

  await expect.poll(async () => page.evaluate(() => (window as any).fretline.editing), { timeout: 15_000 }).toBe(true);
  const song = await editSong(page);
  expect(song.meta.title).toBe('Fresh Riff');
  expect(song.tracks[0]).toMatchObject({ kind: 'bass', tuning: ['G2', 'D2', 'A1', 'E1'] });
  expect(song.timeSignature).toEqual([3, 4]);
  expect(song.sections[0].bars).toHaveLength(4);
  await page.keyboard.press('3');
  expect((await editSong(page)).sections[0].bars[0].tracks.bass.beats[0].notes).toEqual([{ s: 1, f: 3 }]);
  expect(errors).toEqual([]);
});

test('history: undo Claude’s change from the toast, restore an older version from the panel', async ({ page }) => {
  const errors = await importAndEdit(page);
  const stored = () =>
    page.evaluate(async () => {
      const a = (window as any).fretline;
      const r = await a.library.read(a.current.id);
      return JSON.parse(typeof r.data === 'string' ? r.data : new TextDecoder().decode(r.data));
    });
  const fret = (s: any) => s.sections[0].bars[0].tracks.gtr.beats[0].notes.find((n: any) => n.s === 2)?.f;

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('7');
  await toPlay(page);
  await expect.poll(async () => fret(await stored())).toBe(7);
  expect((await stored()).meta).toMatchObject({ updatedBy: 'user', revision: 2 });

  // Claude rewrites the song (through the MCP server in the real app).
  await page.waitForTimeout(2100);
  await page.evaluate(async () => {
    const a = (window as any).fretline;
    const r = await a.library.read(a.current.id);
    const song = JSON.parse(typeof r.data === 'string' ? r.data : new TextDecoder().decode(r.data));
    song.sections[0].bars[0].tracks.gtr.beats[0].notes = [{ s: 6, f: 0 }];
    song.meta.updatedBy = 'claude';
    await a.library.saveSong(a.current.id, JSON.stringify(song), song.meta.revision, false);
    await a.onLibraryChanged([a.current.id]);
  });
  await expect(page.getByText('was updated by Claude')).toBeVisible();
  expect(fret(await stored())).toBeUndefined();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => fret(await stored())).toBe(7);
  expect((await stored()).meta.revision).toBe(4);

  await page.keyboard.press('Control+Shift+H');
  const dialog = page.getByRole('dialog', { name: /History/ });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Claude')).toBeVisible();
  await dialog.getByRole('button', { name: 'Restore version 1' }).click();
  await expect.poll(async () => fret(await stored())).not.toBe(7);
  expect((await stored()).meta.revision).toBe(5);
  await expect(dialog.getByText('version 5')).toBeVisible();
  expect(errors).toEqual([]);
});

test('the details set what the beat has; the top bar lists what is to fix and jumps to it', async ({ page }) => {
  const errors = await importAndEdit(page);
  const firstBeat = (s: any) => s.sections[0].bars[0].tracks.gtr.beats[0];
  const saved = page.locator('.topbar').getByText('Saved', { exact: true });
  const fix = page.getByRole('button', { name: /things? to fix$/ });
  await expect(saved).toBeVisible();
  await expect(fix).toHaveCount(0);

  // They are open beside the tab. Enter closes and opens them; the chord field commits on Enter and hands the keys back.
  const details = page.getByRole('complementary', { name: 'Details' });
  await expect(details).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(details).toBeHidden();
  await page.keyboard.press('Enter');
  await expect(details).toBeVisible();
  await details.getByLabel('Chord').fill('E5');
  await details.getByLabel('Chord').press('Enter');
  expect(firstBeat(await editSong(page)).chord).toBe('E5');
  await details.getByRole('button', { name: 'Downstroke' }).click();
  await details.getByRole('button', { name: /^Loudness/ }).click();
  await page.getByRole('menuitemradio', { name: /^ff\b/ }).click();
  expect(firstBeat(await editSong(page))).toMatchObject({ chord: 'E5', pick: 'down', dynamic: 'ff' });
  // Esc closes them; it never leaves Edit mode.
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
  expect(await page.evaluate(() => (window as any).fretline.editing)).toBe(true);

  // A 10-fret stretch on the next bar's first beat is a warning; clicking it moves the caret there.
  await page.keyboard.press('Control+ArrowRight');
  await page.keyboard.press('2');
  await page.keyboard.press('ArrowDown'); // string 2
  await page.waitForTimeout(700); // past the two-digit window
  await page.keyboard.press('1');
  await page.keyboard.press('2');
  // The chord symbol there doesn't fit the new notes either.
  await expect(fix).toHaveText('2 things to fix');
  await page.keyboard.press('Control+ArrowLeft');
  expect((await caret(page)).bar).toBe(0);
  await fix.click();
  await page
    .getByRole('dialog', { name: '2 things to fix' })
    .getByRole('button', { name: /Stretch of 10 frets/ })
    .click();
  expect((await caret(page)).bar).toBe(1);
  // The keys go on there; with the stretch gone the song is only saved.
  await expect(page.locator('#score')).toBeFocused();
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(fix).toHaveCount(0);
  await expect(saved).toBeVisible({ timeout: 5_000 });
  expect(errors).toEqual([]);
});

test('bars: insert, tempo, time signature and marker from the details; Ctrl+Delete deletes, Ctrl+Z restores', async ({ page }) => {
  const errors = await importAndEdit(page);
  const riff = async () => (await editSong(page)).sections[0].bars;
  expect(await riff()).toHaveLength(1);

  await page.keyboard.press('Control+Shift+Insert');
  expect(await riff()).toHaveLength(2);
  expect((await caret(page)).bar).toBe(1);

  const bar = page.getByRole('region', { name: 'Bar 2' });
  await expect(bar).toBeVisible();
  await expect(page.getByRole('region', { name: 'Part' })).toContainText(/Riff.*1 of 2/);
  await bar.getByLabel('Tempo').fill('90');
  await bar.getByLabel('Tempo').press('Enter');
  await bar.getByRole('button', { name: /^Time/ }).click();
  await page.getByRole('dialog', { name: 'Time' }).getByRole('button', { name: '3/4', exact: true }).click();
  await more(page, 'bar', 'Marker text');
  await page.getByRole('textbox', { name: 'Marker text' }).fill('Fill');
  await page.getByRole('textbox', { name: 'Marker text' }).press('Enter');
  expect((await riff())[1]).toEqual({ timeSignature: [3, 4], tempo: 90, marker: 'Fill' });
  // The empty bar's rests follow the new meter; the score shows it.
  await expect
    .poll(async () => page.evaluate(() => (window as any).fretline.player.api.score.masterBars[1].timeSignatureNumerator))
    .toBe(3);

  await more(page, 'bar', 'Duplicate');
  expect(await riff()).toHaveLength(3);
  await page.keyboard.press('Escape'); // close the details
  await page.keyboard.press('Control+Delete');
  await page.keyboard.press('Control+Delete');
  expect(await riff()).toHaveLength(1);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  expect(await riff()).toHaveLength(3);
  expect(errors).toEqual([]);
});

test('parts: rename, repeat, add, move and remove from the details; Ctrl+Z restores', async ({ page }) => {
  const errors = await importAndEdit(page);
  const ids = async () => (await editSong(page)).sections.map((s: any) => s.id);
  const part = page.getByRole('region', { name: 'Part' });
  await expect(part).toContainText(/Riff.*1 of 2/);

  await part.getByRole('button', { name: 'Rename' }).click();
  await part.getByRole('textbox', { name: 'Name of the part' }).fill('Main riff');
  await part.getByRole('textbox', { name: 'Name of the part' }).press('Enter');
  await part.getByRole('button', { name: /^Repeat/ }).click();
  await page.getByRole('dialog', { name: 'Times it plays in a row' }).getByRole('button', { name: '2×', exact: true }).click();
  expect((await editSong(page)).sections[0]).toMatchObject({ id: 'riff', name: 'Main riff', repeat: 2 });
  await expect(part).toContainText('Plays 2 times, edits change every time');

  await more(page, 'part', 'Add a part after');
  expect(await ids()).toEqual(['riff', 'section', 'end']);
  expect((await caret(page)).bar).toBe(1);
  await expect(part).toContainText(/Section.*2 of 3/);
  await part.getByRole('button', { name: 'Move the part earlier' }).click();
  expect(await ids()).toEqual(['section', 'riff', 'end']);
  await expect(part.getByRole('button', { name: 'Move the part earlier' })).toBeDisabled();
  await more(page, 'part', 'Remove');
  expect(await ids()).toEqual(['riff', 'end']);
  // It is gone at once; the message takes it back.
  await page.locator('.toasts').getByRole('button', { name: 'Undo' }).click();
  expect(await ids()).toEqual(['section', 'riff', 'end']);
  await page.keyboard.press('Control+z');
  expect(await ids()).toEqual(['riff', 'section', 'end']);
  // The section bar under the score follows the new structure.
  await expect(page.getByRole('group', { name: /^Sections: click/ }).getByText('Section', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('the saved file is compact: beats split by an edit merge back into times', async ({ page }) => {
  const errors = await importAndEdit(page);
  const stored = () =>
    page.evaluate(async () => {
      const a = (window as any).fretline;
      const r = await a.library.read(a.current.id);
      return JSON.parse(typeof r.data === 'string' ? r.data : new TextDecoder().decode(r.data));
    });
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown'); // string 6
  await page.keyboard.press('3'); // splits the first beat's times: 2
  await page.keyboard.press('0'); // ...back to the same note as its copy
  const first = (s: any) => s.sections[0].bars[0].tracks.gtr.beats[0];
  expect(first(await editSong(page)).times).toBeUndefined(); // the editor keeps working on single beats
  await toPlay(page);
  await expect.poll(async () => first(await stored()).times).toBe(2);
  expect(first(await stored()).notes).toEqual([{ s: 6, f: 0, tech: ['pm'] }]);
  expect(errors).toEqual([]);
});

test('tracks: add a bass and type on it, switch back, retune, remove; mixer follows', async ({ page }) => {
  const errors = await importAndEdit(page);
  const song = async () => await editSong(page);
  await pickMore(page, 'Tracks and tuning');
  const dlg = page.getByRole('dialog', { name: 'Tracks and tuning' });
  await dlg.getByRole('button', { name: 'Add bass' }).click();
  expect((await song()).tracks.map((t: any) => t.id)).toEqual(['gtr', 'bass', 'drums', 'bass-2']);
  expect((await caret(page)).trackId).toBe('bass-2');
  expect(await page.evaluate(() => (window as any).fretline.editTrack)).toBe(3);
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.mixer.length)).toBe(4);
  await dlg.getByRole('button', { name: 'Done' }).click();

  await page.keyboard.press('ArrowDown'); // string 2
  await page.keyboard.press('3');
  expect((await song()).sections[0].bars[0].tracks['bass-2'].beats[0].notes).toEqual([{ s: 2, f: 3 }]);

  await editTrack(page, 'Rhythm Guitar');
  await pickMore(page, 'Tracks and tuning');
  expect((await caret(page)).trackId).toBe('gtr');
  // Keep the frets: the tab stays the same, the tuning name follows.
  await dlg.getByRole('button', { name: 'Keep the frets' }).click();
  await dlg.getByLabel('Rhythm Guitar tuning').selectOption('Drop D');
  expect((await song()).tracks[0]).toMatchObject({ tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'D2'], tuningName: 'Drop D' });
  await dlg.getByRole('button', { name: 'Remove Bass 2' }).click();
  expect((await song()).tracks).toHaveLength(3);
  await dlg.getByRole('button', { name: 'Done' }).click();
  await page.keyboard.press('Control+z');
  expect((await song()).tracks).toHaveLength(4);
  expect(errors).toEqual([]);
});

test('selection: Shift+arrows highlight beats, Ctrl+C/Ctrl+V copy them to the next bar, Shift+click extends', async ({ page }) => {
  const errors = await importAndEdit(page);
  const bar = (s: any, i: number) =>
    // written bar i is section i's only bar
    s.sections[i].bars[0].tracks.gtr.beats.flatMap((b: any) => Array(b.times ?? 1).fill(b.notes ?? null));
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(page.locator('.selection')).toHaveCount(1);
  await expect(says(page)).toHaveText('3 beats selected');
  const copied = bar(await editSong(page), 0).slice(0, 3);
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+ArrowRight'); // bar 2, drops the selection
  await expect(page.locator('.selection')).toHaveCount(0);
  await page.keyboard.press('Control+v');
  expect(bar(await editSong(page), 1).slice(0, 3)).toEqual(copied);
  await page.keyboard.press('Control+z');

  // Shift+click from the caret (bar 2, beat 1) back to bar 1's fourth beat selects across the barline.
  const box = () =>
    page.evaluate(() => {
      const a = (window as any).fretline;
      return a.player.caretBox(a.editTrack, 0, 3, 3);
    });
  await drawn(page); // re-rendered after the undo
  const target = await box();
  const host = await page.locator('.host').boundingBox();
  await page.keyboard.down('Shift');
  await page.mouse.click(host!.x + target.x + target.w / 2, host!.y + target.y);
  await page.keyboard.up('Shift');
  expect(await page.evaluate(() => (window as any).fretline.editSelection)).toEqual({
    trackId: 'gtr',
    from: { bar: 0, beat: 3 },
    to: { bar: 1, beat: 0 },
  });
  await expect(page.locator('.selection')).toHaveCount(2); // one box per bar
  await page.keyboard.press('Escape'); // clears the selection, stays in Edit mode
  expect(await page.evaluate(() => (window as any).fretline.editing)).toBe(true);
  await expect(page.locator('.selection')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('transpose the selection with Ctrl+↑, move a note with Alt+↓, loop the selection with Ctrl+L', async ({ page }) => {
  const errors = await importAndEdit(page);
  const gtr = (s: any) => s.sections[0].bars[0].tracks.gtr.beats;
  await page.keyboard.press('Shift+ArrowRight'); // the two palm-muted E notes
  await page.keyboard.press('Control+ArrowUp');
  await page.keyboard.press('Control+ArrowUp');
  const after = gtr(await editSong(page));
  expect(after[0].notes).toEqual([{ s: 6, f: 2, tech: ['pm'] }]);
  expect(after[1].notes).toEqual([{ s: 6, f: 2, tech: ['pm'] }]);
  await page.keyboard.press('Control+l');
  expect(await page.evaluate(() => (window as any).fretline.loop)).toMatchObject({ firstBar: 0, lastBar: 0, enabled: true });
  await page.keyboard.press('Control+z'); // both presses undo together
  expect(gtr(await editSong(page))[0].notes).toEqual([{ s: 6, f: 0, tech: ['pm'] }]);

  await page.keyboard.press('Home');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown'); // string 5
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight'); // beat 3: the E5 chord (frets 3 on strings 6, 5, 4)
  await page.keyboard.press('Alt+ArrowDown'); // string 5 onto string 6: taken
  await expect(page.getByText('String 6 already has a note there.')).toBeVisible();
  expect(errors).toEqual([]);
});

test('drums: switch to the drum track, put hits on lanes with keys and clicks, accent, undo', async ({ page }) => {
  const errors = await importAndEdit(page);
  const drumBeats = async () => {
    const s = await editSong(page);
    const e = s.sections[0].bars[0].tracks.drums;
    return e.beats ?? s.patterns[e.pattern].beats;
  };
  const toolbar = page.getByRole('toolbar', { name: 'Tab editor' });
  await editTrack(page, 'Drums');
  expect(await caret(page)).toMatchObject({ trackId: 'drums', string: 11 }); // snare lane
  await expect(page.locator('.caret')).toBeVisible();
  await expect(says(page)).toHaveText(/^Snare/);
  await expect(toolbar.getByRole('button', { name: 'Bend' })).toHaveCount(0);

  // Beat 2 (an 8th of hi-hat): add a snare with X, then a crash a few lanes up with a digit.
  await page.keyboard.press('ArrowRight');
  const before = await drumBeats();
  await page.keyboard.press('x');
  expect((await drumBeats())[1].drums).toEqual(
    [...before[1].drums, 'snare'].sort((a: string, b: string) => LANES.indexOf(a) - LANES.indexOf(b)),
  );
  for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowUp'); // snare → crash
  await expect(says(page)).toHaveText('Crash, empty');
  await page.keyboard.press('5');
  expect((await drumBeats())[1].drums).toContain('crash');
  await page.keyboard.press('a');
  expect((await drumBeats())[1].accent).toBe(true);
  await expect(toolbar.getByRole('button', { name: 'Accent' })).toHaveAttribute('aria-pressed', 'true');

  // A click on the kick's staff position (below the staff's lowest space) picks the kick lane.
  // The accent re-rendered the score; measure once that layout is done, or the click lands on the old one.
  await drawn(page);
  const target = await page.evaluate(() => {
    const a = (window as any).fretline;
    return a.player.caretBox(a.editTrack, 0, 3, 16);
  });
  const host = (await page.locator('.host').boundingBox())!;
  await page.mouse.click(host.x + target.x + target.w / 2, host.y + target.y);
  expect(await caret(page)).toMatchObject({ trackId: 'drums', bar: 0, beat: 3, string: 16 });
  await expect(says(page)).toHaveText(/^Kick/);

  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  expect((await drumBeats())[1].drums).toEqual(before[1].drums);
  expect(errors).toEqual([]);
});

const LANES = [
  'china',
  'crash',
  'splash',
  'hhClosed',
  'hhOpen',
  'crash2',
  'ride',
  'rideBell',
  'cowbell',
  'tomHigh',
  'snare',
  'snareRim',
  'tomMid',
  'tomLow',
  'tomFloor',
  'kick',
  'hhPedal',
];

test('keys: add a keys track, play notes on rows, transpose, click a staff position, undo', async ({ page }) => {
  const errors = await importAndEdit(page);
  await pickMore(page, 'Tracks and tuning');
  const dlg = page.getByRole('dialog', { name: 'Tracks and tuning' });
  await dlg.getByRole('button', { name: 'Add keys' }).click();
  await dlg.getByRole('button', { name: 'Done' }).click();
  const row = (midi: number) => 109 - midi;
  expect(await caret(page)).toMatchObject({ trackId: 'keys', string: row(60) }); // middle C
  await expect(page.locator('.caret')).toBeVisible();
  await expect(says(page)).toHaveText('C4, empty');
  const pitches = async () => (await editSong(page)).sections[0].bars[0].tracks.keys.beats[0].pitches;

  await page.keyboard.press('x');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowUp'); // E4
  await page.keyboard.press('5');
  expect(await pitches()).toEqual(['C4', 'E4']);
  await page.keyboard.press('Control+ArrowUp'); // E4 → F4, the caret follows
  expect(await pitches()).toEqual(['C4', 'F4']);
  await expect(says(page)).toHaveText('F4, on');

  // A click on G4's staff position (the second line from the bottom) picks that row.
  await drawn(page);
  const target = await page.evaluate((r) => {
    const a = (window as any).fretline;
    return a.player.caretBox(a.editTrack, 0, 0, r);
  }, row(67));
  const host = (await page.locator('.host').boundingBox())!;
  await page.mouse.click(host.x + target.x + target.w / 2, host.y + target.y);
  expect((await caret(page)).string).toBe(row(67));

  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  expect(await pitches()).toEqual(['C4']);
  expect(errors).toEqual([]);
});

test('song info: edit title, artist, description, tempo and time signature; undo', async ({ page }) => {
  const errors = await importAndEdit(page);
  const song = async () => await editSong(page);
  const startMeter = (await song()).timeSignature;
  await pickMore(page, 'Song info');
  const dlg = page.getByRole('dialog', { name: 'Song info' });
  await dlg.getByLabel('Artist').fill('The Testers');
  await dlg.getByLabel('Description').fill('Drop C# riff.\nPlay it loud.');
  await dlg.getByLabel('Name').fill('Renamed');
  await dlg.getByLabel('Speed, BPM').fill('77');
  await dlg.getByLabel('Speed, BPM').blur();
  await dlg.getByLabel('Beats per bar').fill('3');
  await dlg.getByLabel('Beats per bar').blur();
  await dlg.getByLabel('Beat unit').selectOption('8');
  expect(await song()).toMatchObject({
    tempo: 77,
    timeSignature: [3, 8],
    meta: { title: 'Renamed', artist: 'The Testers', description: 'Drop C# riff.\nPlay it loud.' },
  });
  // A refused value goes back to what the song has.
  await dlg.getByLabel('Speed, BPM').fill('9999');
  await dlg.getByLabel('Speed, BPM').blur();
  await expect(dlg.getByLabel('Speed, BPM')).toHaveValue('77');
  await dlg.getByRole('button', { name: 'Done' }).click();
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  expect((await song()).timeSignature).toEqual(startMeter);
  expect(errors).toEqual([]);
});

test('tracks: custom tuning with per-string pitches', async ({ page }) => {
  const errors = await importAndEdit(page);
  const song = async () => await editSong(page);
  await pickMore(page, 'Tracks and tuning');
  const dlg = page.getByRole('dialog', { name: 'Tracks and tuning' });
  const gtr = (await song()).tracks[0];
  await dlg.getByLabel(`${gtr.name} tuning`).selectOption('__custom');
  await dlg.getByLabel(`${gtr.name} string 6`).fill('Q2');
  await expect(dlg.getByRole('button', { name: 'Apply tuning' })).toBeDisabled();
  await dlg.getByLabel(`${gtr.name} string 6`).fill('B1');
  await dlg.getByLabel(`${gtr.name} tuning name`).fill('Low B');
  await dlg.getByRole('button', { name: 'Keep the frets' }).click();
  await dlg.getByRole('button', { name: 'Apply tuning' }).click();
  const t = (await song()).tracks[0];
  expect(t.tuning[5]).toBe('B1');
  expect(t.tuningName).toBe('Low B');
  await dlg.getByRole('button', { name: 'Done' }).click();
  await page.keyboard.press('Control+z');
  expect((await song()).tracks[0].tuning).toEqual(gtr.tuning);
  expect(errors).toEqual([]);
});

test('Harmonize writes a 3rd above on a new track, then Undo takes it back', async ({ page }) => {
  const errors = await importAndEdit(page);
  const tracks = async () => (await editSong(page)).tracks.length as number;
  const n = await tracks();

  // Off by default: not there.
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Song info' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Harmonize' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.evaluate(() => (window as any).fretline.updateSettings((s: any) => (s.display.harmonize = true)));
  await pickMore(page, 'Harmonize');

  const dialog = page.getByRole('dialog', { name: 'Harmonize' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Harmonize', exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(await tracks()).toBe(n + 1);

  const toast = page.locator('.toast');
  await expect(toast).toContainText('Harmony written to');
  await toast.getByRole('button', { name: 'Undo' }).click();
  expect(await tracks()).toBe(n);
  await expect(toast).toHaveCount(0);
  expect(errors).toEqual([]);
});

test.describe('edit-mode context menus', () => {
  const menu = (page: Page) => page.getByRole('menu');
  const beatPoint = (page: Page, bar: number, beat: number, string: number) =>
    page.evaluate(
      ([b, t, s]) => {
        const a = (window as any).fretline;
        const box = a.player.caretBox(a.editTrack, b, t, s);
        const host = document.querySelector('.stage .host')!.getBoundingClientRect();
        return { x: host.left + box.x + box.w / 2, y: host.top + box.y + box.h / 2 };
      },
      [bar, beat, string],
    );

  test('right-click a note: menu, caret moves, Duplicate bar runs, Esc returns focus', async ({ page }) => {
    await importAndEdit(page);
    const p = await beatPoint(page, 0, 2, 3);
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await expect(menu(page)).toBeVisible();
    await expect(menu(page)).toHaveAttribute('aria-label', 'Bar 1, beat 3');
    expect(await caret(page)).toMatchObject({ bar: 0, beat: 2 });
    await expect(menu(page).getByRole('menuitem', { name: /^Paste/ })).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Escape');
    await expect(menu(page)).toHaveCount(0);

    const bars = async () => (await editSong(page)).sections.reduce((n: number, s: any) => n + s.bars.length, 0);
    const before = await bars();
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await menu(page).getByRole('menuitem', { name: 'Bar', exact: true }).click();
    await menu(page)
      .getByRole('menuitem', { name: /^Duplicate bar/ })
      .click();
    await expect.poll(bars).toBe(before + 1);
    await page.keyboard.press('Control+z');
    await expect.poll(bars).toBe(before);
  });

  test('right-click inside a selection keeps it; outside it moves the caret', async ({ page }) => {
    await importAndEdit(page);
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    const sel = () => page.evaluate(() => (window as any).fretline.editSelection);
    const before = await sel();
    expect(before).not.toBeNull();
    const inside = await beatPoint(page, 0, 1, 1);
    await page.mouse.click(inside.x, inside.y, { button: 'right' });
    await expect(menu(page)).toHaveAttribute('aria-label', '3 beats selected');
    expect(await sel()).toEqual(before);
    await page.keyboard.press('Escape');
    const outside = await beatPoint(page, 0, 5, 1);
    await page.mouse.click(outside.x, outside.y, { button: 'right' });
    expect(await sel()).toBeNull();
    expect(await caret(page)).toMatchObject({ bar: 0, beat: 5 });
  });

  test('the Menu key opens the menu at the caret and a menu item types a technique', async ({ page }) => {
    await importAndEdit(page);
    await page.keyboard.press('1');
    await page.keyboard.press('ContextMenu');
    await expect(menu(page)).toBeVisible();
    await menu(page).getByRole('menuitem', { name: 'Techniques' }).click();
    await menu(page).getByRole('menuitem', { name: 'Vibrato' }).click();
    await expect(menu(page)).toHaveCount(0);
    const beat = (await editSong(page)).sections[0].bars[0].tracks.gtr.beats[0];
    expect(JSON.stringify(beat)).toContain('"v"');
  });

  test('Shift+right-click keeps the native menu', async ({ page }) => {
    await importAndEdit(page);
    const p = await beatPoint(page, 0, 1, 1);
    await page.keyboard.down('Shift');
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await page.keyboard.up('Shift');
    await expect(menu(page)).toHaveCount(0);
  });
});
