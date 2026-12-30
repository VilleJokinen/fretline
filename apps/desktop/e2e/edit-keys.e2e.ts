// Which keys write in the song in Edit, and where the focus goes when its control does (docs/07-rendering-and-ui.md#side-panel).
import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { editTrack } from './modes.ts';
import * as songs from './songs.ts';

const HARBOUR_LIGHTS = readFileSync(join(import.meta.dirname, '../scripts/design-shots/harbour-lights.json'), 'utf8');
const app = (page: Page, what: string) => page.evaluate<any>(`(async () => { const a = window.fretline; return (${what}); })()`);
const details = (page: Page) => page.getByRole('complementary', { name: 'Details' });
const toolbar = (page: Page) => page.getByRole('toolbar', { name: 'Tab editor' });
const dock = (page: Page) => page.locator('.transport');
const topbar = (page: Page) => page.locator('.topbar');
const score = (page: Page) => page.locator('#score');
const song = (page: Page) => app(page, 'JSON.stringify(a.editor.song)');
const steps = (page: Page) => app(page, 'a.editor.history.done.length');

/** Every kind of key that writes, alone and with Ctrl, Alt and Shift. */
const WRITING = [
  ...['5', 'x', 'r', 'p', 'l', 't', 'b', '.', '+', '-', 'Insert', 'Delete', 'Backspace'],
  ...['Shift+Insert', 'Shift+Delete', 'Alt+3', 'Alt+ArrowUp', 'Alt+ArrowDown', 'Control+ArrowUp', 'Control+Shift+ArrowDown'],
  ...['Control+d', 'Control+Shift+d', 'Control+x', 'Control+v', 'Control+Insert', 'Control+Shift+Insert', 'Control+Delete'],
];

async function open(page: Page, width = 1440, height = 900) {
  await page.setViewportSize({ width, height });
  await songs.start(page);
  await expect.poll(() => app(page, '!!a.score && a.soundFontReady'), { timeout: 20_000 }).toBe(true);
  await page.evaluate((song) => void (window as any).fretline.importFiles([new File([song], 'harbour-lights.json')]), HARBOUR_LIGHTS);
  await expect.poll(() => app(page, "a.current?.title === 'Harbour Lights' && !!a.score && !a.rendering")).toBe(true);
  await app(page, 'void (a.dismissToast(), a.updateSettings((s) => (s.display.practiceHint = false)))');
  await editTrack(page);
  await expect(details(page).or(toolbar(page)).first()).toBeVisible();
}
/** The caret on bar 4, a fretted note, with something to paste. */
async function onBar4(page: Page) {
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+ArrowRight');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
  await expect(page.locator('.at-caret b')).toHaveText('D string, fret 5');
  await page.keyboard.press('Control+c');
}
/** The focus on it, brought by the keyboard. */
async function tabTo(page: Page, at: Locator) {
  await at.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(at).toBeFocused();
}
async function writesNothing(page: Page) {
  const [was, insert] = [await song(page), await app(page, 'a.editInsert')];
  for (const key of WRITING) {
    await page.keyboard.press(key);
    expect(await song(page), key).toBe(was);
  }
  expect(await app(page, 'a.editInsert')).toBe(insert);
}

test('from a control the keyboard is on no key writes, and Esc goes back to the tab; after the mouse they do', async ({ page }) => {
  test.slow();
  await open(page);
  await onBar4(page);
  const controls = {
    'a tool': toolbar(page).getByRole('button', { name: 'Palm mute' }),
    'the dock': dock(page).getByRole('button', { name: 'Solo track' }),
    'the caret in the dock': page.locator('.at-caret'),
    'the top bar': topbar(page).getByRole('button', { name: 'Share' }),
    'the map': page.locator('.sections button').first(),
    'the view control': page.getByRole('group', { name: 'View' }).getByRole('button').first(),
    'the part': details(page).getByRole('button', { name: 'Rename' }),
    'the bar': details(page).getByRole('button', { name: 'Bar after' }),
  };
  for (const [name, at] of Object.entries(controls))
    await test.step(name, async () => {
      await tabTo(page, at);
      await writesNothing(page);
      await expect(at).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(score(page)).toBeFocused();
      await expect(details(page)).toBeVisible();
    });

  await test.step('keys that write nothing still work there', async () => {
    await tabTo(page, controls['a tool']);
    const at = () => app(page, '[a.editCaret.bar, a.editCaret.beat]');
    const was = await at();
    await page.keyboard.press('ArrowRight');
    expect(await at()).not.toEqual(was);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Escape');
    await page.keyboard.press('7');
    const typed = await song(page);
    await tabTo(page, controls['a tool']);
    await page.keyboard.press('Control+z');
    expect(await song(page)).not.toBe(typed);
    await page.keyboard.press('Control+y');
    expect(await song(page)).toBe(typed);
  });

  await test.step('in a pop-up', async () => {
    const time = details(page).getByRole('button', { name: /^Time/ });
    await tabTo(page, time);
    await page.keyboard.press('Enter');
    const pop = page.getByRole('dialog', { name: 'Time' });
    await expect(pop.getByRole('button', { name: '2/4' })).toBeFocused();
    await writesNothing(page);
    await page.keyboard.press('Escape');
    await expect(pop).toHaveCount(0);
    await expect(time).toBeFocused();
    await writesNothing(page);
    await page.keyboard.press('Escape');
    await expect(score(page)).toBeFocused();
  });

  await test.step('another panel', async () => {
    await app(page, "void a.openPanel('mix')");
    const mix = page.getByRole('complementary', { name: 'Mix' });
    await tabTo(page, mix.getByRole('slider', { name: 'Guitar volume' }));
    const was = await song(page);
    for (const key of ['5', 'Alt+3', 'Control+d', 'Control+Delete']) await page.keyboard.press(key);
    expect(await song(page)).toBe(was);
    await page.keyboard.press('Escape');
    await expect(score(page)).toBeFocused();
    await expect(mix).toBeVisible();
    await app(page, "void a.openPanel('details')");
  });

  await test.step('after the mouse', async () => {
    // The keyboard was on one control and the mouse pressed another.
    await tabTo(page, controls['the bar']);
    await toolbar(page).getByRole('button', { name: 'Palm mute' }).click();
    const was = await song(page);
    await page.keyboard.press('Control+ArrowUp');
    expect(await song(page)).not.toBe(was);
    await controls['the top bar'].focus();
    await dock(page).getByRole('button', { name: 'Click, metronome' }).click();
    const then = await steps(page);
    await page.keyboard.press('9');
    expect(await steps(page)).toBe(then + 1);
  });
});

test('Shift+B from the tab gives the keys back to the tab, from its tool to the tool', async ({ page }) => {
  await open(page);
  await onBar4(page);
  const picker = page.getByRole('dialog', { name: 'Bend' });
  await page.keyboard.press('Shift+B');
  await expect(picker.getByRole('button', { name: 'No bend' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(picker).toHaveCount(0);
  await page.keyboard.press('8');
  expect(await app(page, 'a.editInfo.fret')).toBe(8);

  const tool = toolbar(page).getByRole('button', { name: 'Bend' });
  await tabTo(page, tool);
  await page.keyboard.press('Enter');
  await expect(picker).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tool).toBeFocused();
});

test('a button that can’t be pressed any more, or goes away, leaves the focus beside it', async ({ page }) => {
  await open(page);
  await onBar4(page);
  const part = details(page).getByRole('region', { name: 'Part' });
  const [earlier, later] = [
    part.getByRole('button', { name: 'Move the part earlier' }),
    part.getByRole('button', { name: 'Move the part later' }),
  ];
  // Verse 1 is the second part.
  await tabTo(page, earlier);
  await page.keyboard.press('Enter');
  await expect(earlier).toBeDisabled();
  await expect(later).toBeFocused();
  await writesNothing(page);
  for (let i = 0; i < 6; i++) await page.keyboard.press('Enter');
  await expect(later).toBeDisabled();
  await expect(earlier).toBeFocused();
  await writesNothing(page);

  const [undo, redo] = [toolbar(page).getByRole('button', { name: 'Undo' }), toolbar(page).getByRole('button', { name: 'Redo' })];
  const n = await steps(page);
  await tabTo(page, undo);
  for (let i = 0; i < n; i++) await page.keyboard.press('Enter');
  await expect(undo).toBeDisabled();
  await expect(redo).toBeFocused();
  await writesNothing(page);
  for (let i = 0; i < n; i++) await page.keyboard.press('Enter');
  await expect(redo).toBeDisabled();
  await expect(undo).toBeFocused();
  await page.keyboard.press('Escape');

  // The menus of the part and the bar go back to their button.
  for (const [button, item] of [
    ['More for the part', 'Remove'],
    ['More for the bar', 'Delete'],
  ] as const) {
    const more = details(page).getByRole('button', { name: button });
    await tabTo(page, more);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu')).toBeVisible();
    await writesNothing(page);
    const before = await steps(page);
    await page.getByRole('menuitem', { name: item }).focus();
    await page.keyboard.press('Enter');
    expect(await steps(page)).toBe(before + 1);
    await expect(more).toBeFocused();
    await writesNothing(page);
  }
});

test('Try again leaves the focus in the top bar, and a failed save closes the list of things to fix', async ({ page }) => {
  await open(page);
  // As when the check finds something, once its own round is over.
  await expect.poll(() => app(page, 'a.checkedSong === a.editSong')).toBe(true);
  await app(page, "void (a.editDiagnostics = [{ code: 'W1', severity: 'warning', message: 'Look here', path: '' }])");
  await topbar(page)
    .getByRole('button', { name: /to fix$/ })
    .click();
  await expect(page.getByRole('dialog', { name: '1 thing to fix' })).toBeVisible();
  await page.evaluate(() => ((window as any).fretline.library.saveSong = () => Promise.reject(new Error('disk full'))));
  await app(page, "void a.runEdit({ kind: 'digit', digit: 3 })");
  const again = topbar(page).getByRole('button', { name: 'Try again' });
  await expect(again).toBeVisible({ timeout: 10_000 });
  expect(await app(page, 'a.diagnosticsOpen')).toBe(false);
  // So the first Esc closes the panel.
  await score(page).focus();
  await page.keyboard.press('Escape');
  await expect(details(page)).toHaveCount(0);

  await page.evaluate(() => delete (window as any).fretline.library.saveSong);
  await tabTo(page, again);
  await page.keyboard.press('Enter');
  await expect(again).toHaveCount(0);
  await expect(topbar(page).locator(':focus')).toHaveCount(1);
  await writesNothing(page);
});

test('a ready-made time takes the place of the one being typed: one step, no notes lost', async ({ page }) => {
  await open(page);
  await onBar4(page);
  const bar = details(page).getByRole('region', { name: 'Bar 4' });
  const pop = page.getByRole('dialog', { name: 'Time' });
  const other = pop.getByLabel('Another');
  const now = () => app(page, "a.editInfo.timeSignature.join('/')");
  const beats = () =>
    app(page, 'a.editor.song.sections[1].bars[1].tracks.gtr.beats.reduce((n, b) => n + (b.notes ? (b.times ?? 1) : 0), 0)');
  const [before, notes] = [await steps(page), await beats()];
  await bar.getByRole('button', { name: /^Time/ }).click();
  await other.fill('2/4');
  await pop.getByRole('button', { name: '6/4', exact: true }).click();
  expect(await now()).toBe('6/4');
  expect(await steps(page)).toBe(before + 1);
  expect(await beats()).toBe(notes);

  // The same with the keyboard only.
  await bar.getByRole('button', { name: /^Time/ }).click();
  await other.fill('2/4');
  await page.keyboard.press('Shift+Tab');
  await expect(pop.getByRole('button', { name: '12/8' })).toBeFocused();
  await expect(other).toHaveValue('2/4');
  expect(await steps(page)).toBe(before + 1);
  await page.keyboard.press('Enter');
  expect(await now()).toBe('12/8');
  expect(await steps(page)).toBe(before + 2);

  // A press outside writes what was typed, once.
  await bar.getByRole('button', { name: /^Time/ }).click();
  await other.fill('11/8');
  await page.locator('.at-caret').hover();
  await page.mouse.down();
  await page.mouse.up();
  expect(await now()).toBe('11/8');
  expect(await steps(page)).toBe(before + 3);
});

test('the bar says where its tempo comes from, and takes only plain numbers', async ({ page }) => {
  await open(page);
  await onBar4(page);
  const bar = details(page).getByRole('region', { name: 'Bar 4' });
  const tempo = bar.getByLabel('Tempo');
  await expect(bar).toContainText('the song’s tempo');
  const before = await steps(page);
  for (const text of ['1e2', '0x5a', '+90']) {
    await tempo.fill(text);
    await tempo.press('Enter');
    await expect(tempo).toHaveValue('118');
  }
  expect(await steps(page)).toBe(before);
  await tempo.fill('92,5');
  await tempo.press('Enter');
  await expect(tempo).toHaveValue('92.5');
  await expect(bar).toContainText('tempo set here');
  await page.keyboard.press('Control+ArrowRight');
  await expect(details(page).getByRole('region', { name: 'Bar 5' })).toContainText('tempo from bar 4');
});

test('after the mouse the keys are never dead: back from another window, after Esc, after a slider', async ({ page }) => {
  await open(page);
  await onBar4(page);
  /** As when another window was in front: the browser gives the focus back to what had it. */
  const awayAndBack = () =>
    page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      window.dispatchEvent(new Event('blur'));
      el.blur();
      el.focus();
    });
  const typed = async (digit: string) => {
    const before = await steps(page);
    // Not one fret with the digit before it.
    await page.waitForTimeout(650);
    await page.keyboard.press(digit);
    expect(await steps(page)).toBe(before + 1);
  };
  const play = dock(page).getByRole('button', { name: /^(Play|Pause)/ });
  await play.click();
  await expect.poll(() => app(page, 'a.playing')).toBe(true);
  await page.keyboard.press('Space');
  await expect.poll(() => app(page, 'a.playing')).toBe(false);
  await expect(play).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await awayAndBack();
  await typed('5');
  // Alt+Tab: its Tab never comes up here.
  await page.keyboard.down('Tab');
  await play.click();
  await expect.poll(() => app(page, 'a.playing')).toBe(true);
  await page.keyboard.press('Space');
  await page.keyboard.up('Tab');
  await expect.poll(() => app(page, 'a.playing')).toBe(false);
  await typed('6');

  await toolbar(page).getByRole('button', { name: 'More', exact: true }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await typed('7');
  await awayAndBack();
  await typed('8');

  await app(page, "void a.openPanel('mix')");
  await page.getByRole('slider', { name: 'Guitar volume' }).click();
  await page.keyboard.press('ArrowRight');
  await awayAndBack();
  await typed('9');

  // A control the keyboard is on stays so, back in the window.
  await tabTo(page, dock(page).getByRole('button', { name: 'Solo track' }));
  await awayAndBack();
  const was = await song(page);
  await page.keyboard.press('4');
  expect(await song(page)).toBe(was);
});

test('after a pop-up opened with the mouse, Esc drops what is selected before it closes the details', async ({ page }) => {
  await open(page);
  await onBar4(page);
  await score(page).focus();
  await page.keyboard.press('Shift+ArrowRight');
  await details(page).getByRole('region', { name: 'Bar 4' }).getByRole('button', { name: /^Time/ }).click();
  const pop = page.getByRole('dialog', { name: 'Time' });
  await expect(pop).toBeVisible();
  const state = () => app(page, '[!!a.editSelection, a.panel]');
  await page.keyboard.press('Escape');
  await expect(pop).toHaveCount(0);
  expect(await state()).toEqual([true, 'details']);
  await page.keyboard.press('Escape');
  expect(await state()).toEqual([false, 'details']);
  await page.keyboard.press('Escape');
  expect(await state()).toEqual([false, null]);
});

test('Undo with nothing left to undo gives the keys to the tab when the mouse was used since', async ({ page }) => {
  await open(page);
  await onBar4(page);
  const undo = toolbar(page).getByRole('button', { name: 'Undo' });
  await page.keyboard.press('4');
  await tabTo(page, undo);
  const box = (await page.locator('.scroller .caret').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(650);
  await page.keyboard.press('6');
  for (let n = await steps(page); n > 0; n--) await page.keyboard.press('Control+z');
  await expect(undo).toBeDisabled();
  await expect(score(page)).toBeFocused();
  await page.keyboard.press('3');
  expect(await steps(page)).toBe(1);
});

test('opening Edit or another track from the top bar with the keyboard goes to the tab', async ({ page }) => {
  await open(page);
  await topbar(page).getByRole('tab', { name: 'Play', exact: true }).click();
  await tabTo(page, topbar(page).getByRole('tab', { name: 'Edit', exact: true }));
  await page.keyboard.press('Enter');
  await expect(score(page)).toBeFocused();
  await page.keyboard.press('5');
  expect(await app(page, 'a.editInfo.fret')).toBe(5);
  for (const from of ['edit', 'play']) {
    if (from === 'play') await topbar(page).getByRole('tab', { name: 'Play', exact: true }).click();
    await tabTo(page, topbar(page).getByRole('button', { name: 'Choose the track to edit' }));
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press(from === 'edit' ? 'End' : 'Home');
    if (from === 'edit') await page.getByRole('menuitemradio', { name: /^Bass/ }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(score(page)).toBeFocused();
    expect(await app(page, 'a.editing')).toBe(true);
  }
});

for (const [width, height, bars] of [
  [1440, 900, 8],
  [1440, 900, 64],
  [1024, 640, 16],
  [600, 700, 16],
  [768, 1024, 8],
] as const)
  test(`how to begin lies on no line of the tab at ${width} × ${height} with ${bars} bars`, async ({ page }) => {
    await open(page, width, height);
    await app(
      page,
      `void a.createSong({ title: 'Blank', kind: 'guitar', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'], tempo: 120, timeSignature: [4, 4], bars: ${bars} })`,
    );
    const hint = page.getByRole('note', { name: 'How to start writing' });
    await expect(hint).toBeVisible();
    await expect.poll(() => app(page, "a.current?.title === 'Blank' && !a.rendering")).toBe(true);
    await expect
      .poll(async () => {
        const note = (await hint.boundingBox())!;
        const view = (await page.getByRole('group', { name: 'View' }).boundingBox())!;
        // What is seen of the tab: its drawing, as far as its scroller shows it.
        const tab = await page.evaluate(() => {
          const box = document.querySelector('#score .scroller')!.getBoundingClientRect();
          return Math.min(box.bottom, document.querySelector('#score .host')!.getBoundingClientRect().bottom);
        });
        return { tab: tab <= note.y, view: note.y + note.height <= view.y };
      })
      .toEqual({ tab: true, view: true });
    // The caret's bar is in sight.
    const caret = (await page.locator('.scroller .caret').boundingBox())!;
    expect(caret.y + caret.height).toBeLessThan((await hint.boundingBox())!.y);
    await page.keyboard.press('5');
    await expect(hint).toHaveCount(0);
  });
