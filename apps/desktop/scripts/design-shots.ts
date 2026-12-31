/**
 * Takes the same pictures of the app and the website every time, for the "before" and "after" of a design
 * step (docs/design/README.md).
 *
 *   bun run design:shots <folder>              every picture
 *   bun run design:shots <folder> 02,06-light  only the pictures whose name starts like that
 *
 * Builds the browser version and the website of the branch you are on into temporary folders and opens them
 * in fresh browser profiles, so your own songs are not touched. The demo song (design-shots/harbour-lights.json)
 * comes with practice history and two takes; the 09 pictures use a band on the local sync server of the
 * end-to-end tests, which needs wrangler to be downloadable once. A picture that fails is reported and left out.
 * CHROME_PATH picks another Chrome than Playwright's own.
 *
 *   01     first visit
 *   02-05  Play, your own song (menus, Edit, Tracks), windows and Settings, at 1440 x 900, dark
 *   06-08  Play, Edit, Tracks, song list, a window (Share) and Settings: in light, at 1024 x 640, at 375 x 812
 *          (Settings is the window over a song there; a phone has no Edit, so the picture shows what the app says, and no Tracks, so it shows the takes)
 *   06b    the player's menus, the pop-ups of the dock and the search with something typed
 *   02, 06-08 focus, strip, highway, fretboard: the player's views, also with the question, the count-in, a take and string colours
 *          (until step 11 the sections had other names: look was general, sound audio, bands sharing, and help is in about)
 *   05b    the pages: Home, All songs, a band and a first visit, and one notice in a song
 *   08b    Edit's toolbar, dock and saved state, on each kind of track and in each size
 *   08c    a phone's pages and first screen of an invite link, also lying down and with text twice as large; a tablet, both ways up
 *   09     the band
 *   10     the website's home and price pages, the whole page
 *
 * A filter that matches nothing is an error. The temporary folders and servers are put away also when a run fails
 * or is interrupted.
 *
 * 01-first-after-close and 08-phone-after are the first visit's song. (Until step 5 they showed what was behind the welcome.)
 * The build knows no sync server, so 04-dialogs-join, 04-dialogs-startband and 05-settings-account show what a
 * build without one shows. Only the 09 pictures use a server, the local one. 04-dialogs-upgrade and the 04-dialogs-join-* set an
 * address where nobody answers and a made-up account, and 08-phone-deletetake a take that the band has.
 *
 * Two runs on one computer give the same files, byte for byte, except those named -recording and -countin, which are taken
 * while a take is being recorded or the count-in is heard. The 09 pictures say "just now" only when the computer's clock is past
 * 23 December 2026, the date the app is shown.
 */
import type { Browser, BrowserContextOptions, Page } from 'playwright';
import { build, preview } from 'vite';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startBand, type Band } from './design-shots/band.ts';
import { cleanUp, interrupted, onEnd } from './design-shots/cleanup.ts';
import {
  app,
  enlarge,
  fakeMicrophone,
  launch,
  LIGHT,
  NOW,
  PHONE,
  player,
  profile,
  SMALL,
  until,
  type Visit,
} from './design-shots/browser.ts';

const DESKTOP = join(import.meta.dirname, '..');
const SITE = join(DESKTOP, '../site');
const OUT = resolve(process.argv[2] ?? '.shots');
const only = process.argv[3]?.split(',');
const wanted = (name: string) => !only || only.some((o) => name.startsWith(o));

/** Set once the app is built and served. */
let URL_ = '';
let browser: Browser;
let temp = '';

let taken = 0;
const failed: string[] = [];
const fail = (name: string, e: unknown) => failed.push(`${name}: ${String(e).split('\n')[0]}`);

/** Writes the picture once two in a row are alike, so that nothing is caught half drawn. */
async function save(page: Page, name: string, { moving = false, fullPage = false } = {}): Promise<void> {
  const take = () => page.screenshot({ animations: 'disabled', fullPage });
  await page.waitForTimeout(400);
  let picture = await take();
  for (let i = 0; i < 10 && !moving; i++) {
    await page.waitForTimeout(250);
    const next = await take();
    const same = next.equals(picture);
    picture = next;
    if (same) break;
  }
  writeFileSync(join(OUT, `${name}.png`), picture);
  taken++;
}

/** One picture: `open` returns a page showing it. Every picture starts from its own page, so none depends on another. */
interface Shot {
  name: string;
  open: () => Promise<Page>;
  moving?: boolean;
  fullPage?: boolean;
}
const shots: Shot[] = [];
const add = (name: string, open: Shot['open'], more: Partial<Shot> = {}) => shots.push({ name, open, ...more });

const visit = (v?: Visit) => player(browser, URL_, v);
/** The demo song's page after `steps`. */
const then = (steps: (page: Page) => Promise<unknown>, v?: Visit) => async () => {
  const page = await visit(v);
  await steps(page);
  return page;
};
const run = (code: string, v?: Visit) => then((page) => app(page, code), v);

async function newVisitor(options?: BrowserContextOptions): Promise<Page> {
  const page = await profile(browser, options);
  await fakeMicrophone(page);
  await page.clock.setFixedTime(NOW);
  await page.goto(URL_);
  await until(page, 'a.score && a.soundFontReady');
  return page;
}
/** On into the song that is shown large. */
const firstSong = async (options?: BrowserContextOptions) => {
  const page = await newVisitor(options);
  await app(page, 'a.showSong();');
  return page;
};

add('01-first-run', async () => {
  const page = await newVisitor();
  await page.waitForTimeout(1500);
  return page;
});
add('01-first-after-close', () => firstSong());
add('08-phone-first', () => newVisitor(PHONE));
add('08-phone-after', () => firstSong(PHONE));

/** A loop on the first verse, slowed down to 70 %, as in the targets. */
async function loop(page: Page): Promise<void> {
  await app(page, 'a.loopSection(1, true); a.setSpeed(0.7);');
}
/** The zoom 110 %, the fourth eighth of bar 4. */
async function place(page: Page): Promise<void> {
  await app(page, 'a.setZoom(1.1); a.seekTick(a.timeline.bars[3].startTick + 1440);');
  await page.waitForTimeout(800);
}
/**
 * As the targets play, play-light and small are: with the count-in and the trainer on. The app only says that it plays,
 * so that every picture shows the same beat.
 */
async function target(page: Page): Promise<void> {
  await app(
    page,
    "a.updateSettings((s) => { s.practice.countIn = true; s.practice.trainer = { ...s.practice.trainer, advance: 'everyN', n: 3 }; });",
  );
  await loop(page);
  await app(page, 'a.toggleTrainer(); a.setSpeed(0.7); a.dismissToast();');
  await place(page);
  // Last: what the player still says after a seek would start the clock.
  await app(page, 'a.playing = true;');
}
/** As in states: the fourth pass is over and waits for its grade. */
async function ask(page: Page): Promise<void> {
  await target(page);
  await app(page, 'a.passCount = 4; a.awaitingGrade = true;');
}
/** As in states: a take of the guitar is being recorded in Play, with the click on. */
async function record(page: Page): Promise<void> {
  await app(page, 'a.updateSettings((s) => { s.practice.metronome = true; s.practice.countIn = false; });');
  await loop(page);
  await place(page);
  await page.keyboard.press('Shift+R');
  await until(page, "a.rec.status === 'recording'", 15_000);
  await page.waitForTimeout(3000);
}
add('02-play-page', () => visit());
add('02-play-loop', then(loop));
add('02-play-target', then(target));
add('02-play-ask', then(ask));
add('02-play-recording', then(record, { noTakes: true }), { moving: true });
add('06-light-target', then(target, { options: LIGHT }));
add('07-small-target', then(target, { options: SMALL }));
add('07-small-ask', then(ask, { options: SMALL }));
add('07-small-recording', then(record, { options: SMALL, noTakes: true }), { moving: true });
/** The looped song with `code` run on it, and `ms` for what that loads. */
const looped = (code: string, ms = 0, v?: Visit) =>
  then(async (page) => {
    await loop(page);
    await app(page, code);
    await page.waitForTimeout(ms);
  }, v);
add('02-play-strip', looped("a.setView('horizontal');"));
add('02-play-highway', looped("a.setView('highway');", 1000));
add('02-play-fretboard', looped('a.updateSettings((s) => { s.display.fretboard = true; });'));
/** The side panels, as in play-mix (the bass alone, a little softer) and play-progress; at every size and in light. */
const panels: [string, string][] = [
  ['mix', "a.updateTrack(1, { solo: true, volume: 0.9 }); a.updateTrack(2, { volume: 0.8 }); a.openPanel('mix');"],
  ['stats', "a.openPanel('progress');"],
];
for (const [name, code] of panels) {
  const open = async (page: Page) => {
    await target(page);
    await app(page, code);
    await page.waitForTimeout(800);
  };
  add(`02-play-${name}`, then(open));
  add(`06-light-${name}`, then(open, { options: LIGHT }));
  add(`07-small-${name}`, then(open, { options: SMALL }));
  add(`08-phone-${name}`, then(open, { options: PHONE }));
}
add('02-play-practice', looped('a.togglePracticeMode();'));

/** Focus as in its target: the loop plays in a verse, on the second beat, with `more` on top. */
const focus =
  (more = '', view = 'page') =>
  async (page: Page) => {
    await target(page);
    await app(page, `a.playing = false; a.passCount = 3; a.setView('${view}'); a.togglePracticeMode();`);
    await page.waitForTimeout(1000);
    await app(page, `${more} a.playing = true;`);
  };
const ASKING = 'a.awaitingGrade = true;';
/** A bar of count-in before the loop, on its way. */
async function countingIn(page: Page): Promise<void> {
  await focus()(page);
  await app(page, 'a.playing = false; a.settings.practice.countIn = false; a.toggleCountIn(); a.playPause();');
  await until(page, 'a.player.countingIn');
  await page.locator('.count').waitFor();
}
/** The target's view control has the strip; the fretboard is under its line. */
const strip =
  (more = '') =>
  async (page: Page) => {
    await target(page);
    await app(page, `a.playing = false; a.setView('horizontal'); ${more}`);
    await page.waitForTimeout(1000);
    await app(page, 'a.playing = true;');
  };
const FRETBOARD = 'a.updateSettings((s) => { s.display.fretboard = true; });';
const COLOURS = 'a.updateSettings((s) => { s.display.tabStringColors = true; });';
const players: [string, (page: Page) => Promise<void>][] = [
  ['focus', focus()],
  ['focus-ask', focus(ASKING)],
  ['focus-highway', focus('', 'highway')],
  ['strip-fretboard', strip(FRETBOARD)],
  [
    'fretboard-on',
    (page) =>
      target(page)
        .then(() => app(page, FRETBOARD))
        .then(() => page.waitForTimeout(800)),
  ],
];
for (const [name, open] of players) {
  add(`02-play-${name}`, then(open));
  add(`06-light-${name}`, then(open, { options: LIGHT }));
  add(`07-small-${name}`, then(open, { options: SMALL }));
  if (name.startsWith('focus')) add(`08-phone-${name}`, then(open, { options: PHONE }));
}
add('02-play-focus-countin', then(countingIn), { moving: true });
add('02-play-focus-recording', then((page) => record(page).then(() => app(page, 'a.togglePracticeMode();')).then(() => page.waitForTimeout(800)), { noTakes: true }), { moving: true }); // prettier-ignore
add('06-light-strip', then(strip(), { options: LIGHT }));
add('07-small-strip', then(strip(), { options: SMALL }));
add('06-light-highway', looped("a.setView('highway');", 1000, { options: LIGHT }));
add('07-small-highway', looped("a.setView('highway');", 1000, { options: SMALL }));
add(
  '02-play-fretboard-colours',
  then((page) => strip(FRETBOARD + COLOURS)(page)),
);
add(
  '06-light-fretboard-colours',
  then((page) => strip(FRETBOARD + COLOURS)(page), { options: LIGHT }),
);

/** Edit on the guitar, three notes in. */
async function edit(page: Page): Promise<void> {
  await app(page, "a.setMode('edit', 0);");
  await page.waitForTimeout(800);
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
}
/** From the song to every song there is. */
async function songs(page: Page): Promise<void> {
  await app(page, "a.go('songs');");
  await until(page, 'a.summaries.settled && a.playedKnown');
}
add('03-own-library', () => visit({ page: 'home' }));
add(
  '03-own-songmenu',
  then((page) => page.getByRole('button', { name: 'More actions for Harbour Lights' }).click(), { page: 'songs' }),
);
// As in home, home-light and songs. The first row is under the pointer there.
const pointed = (row: number) => async (page: Page) => {
  await quiet(page);
  await page
    .locator('.songs .row')
    .nth(row)
    .hover({ position: { x: 300, y: 27 } });
};
/** Without the note that songs are kept in this browser only. */
const quiet = (page: Page) => app(page, 'a.backup.dismiss();');
add('05b-home', then(pointed(0), { page: 'home' }));
add('05b-home-light', then(pointed(0), { page: 'home', options: LIGHT }));
add('05b-home-small', then(quiet, { page: 'home', options: SMALL }));
add('05b-home-phone', then(quiet, { page: 'home', options: PHONE }));
add('05b-songs-phone', then(quiet, { page: 'songs', options: PHONE }));
add('05b-songs', then(pointed(3), { page: 'songs' }));
add('05b-songs-light', then(pointed(3), { page: 'songs', options: LIGHT }));
add('05b-band', then(pointed(0), { page: 'band' }));
add('05b-band-light', then(pointed(0), { page: 'band', options: LIGHT }));
add('05b-band-small', then(quiet, { page: 'band', options: SMALL }));
add('05b-band-phone', then(quiet, { page: 'band', options: PHONE }));
// As in home-first, with the first of the demos under the pointer.
const firstVisit = (options?: BrowserContextOptions) => async () => {
  const page = await newVisitor(options);
  await until(page, 'a.summaries.settled');
  if (options !== PHONE)
    await page
      .locator('.songs .row')
      .first()
      .hover({ position: { x: 300, y: 27 } });
  return page;
};
add('05b-home-first', firstVisit());
add('05b-home-first-light', firstVisit(LIGHT));
add('05b-home-first-phone', firstVisit(PHONE));
// As the third line of states; the browser version itself has no updates.
const update = "a.update = { version: '1.1.0', currentVersion: '1.0.0', notes: '* Something new' };";
add('05b-notice', run(update));
add('05b-notice-phone', run(update, { options: PHONE }));
add(
  '03-own-editmenu',
  then((page) => page.getByRole('button', { name: 'Choose the track to edit' }).click()),
);
add('03-own-edit', then(edit));

// As in menus and palette: a menu or a pop-up over the looped song, with the pointer on one of its lines.
const opened = (button: string | RegExp, line?: string | RegExp) => async (page: Page) => {
  await target(page);
  await page.getByRole('button', { name: button }).first().click();
  if (line) await page.getByRole('menu').getByText(line).first().hover();
};
/** Right-click on a bar of the first chorus: bar 8, or the one that is seen in a small window. */
const onBar = (bar: number) => async (page: Page) => {
  await target(page);
  const at = await page.evaluate((bar) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const a = (window as any).fretline;
    const b = a.player.barBounds(bar - 1).bar;
    const s = document.querySelector('.scroller .host')!.getBoundingClientRect();
    return { x: s.left + b.x + b.w / 3, y: s.top + b.y + b.h / 2 };
  }, bar);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.getByRole('menu').getByText('Loop this bar').hover();
};
async function search(page: Page): Promise<void> {
  await until(page, 'a.summaries.settled');
  await target(page);
  await app(page, 'a.paletteOpen = true;');
  await page.getByRole('dialog', { name: 'Command palette' }).getByRole('combobox').fill('ch');
}
const menus: [string, (page: Page) => Promise<unknown>][] = [
  ['song', opened(/^Harbour Lights/, 'Tracks and tuning')],
  ['part', opened(/the part you play$/)],
  ['edit', opened('Choose the track to edit')],
  ['view', opened(/score view$/)],
  ['bar', onBar(8)],
  ['loop', opened(/^Verse 1/)],
  ['speed', opened(/^Speed, /)],
  ['trainer', opened(/^Trainer/)],
  ['search', search],
];
for (const [name, steps] of menus) {
  add(`06b-${name}`, then(steps));
  if (['song', 'loop', 'trainer', 'search'].includes(name)) add(`06b-small-${name}`, then(steps, { options: SMALL }));
}
add('06b-small-bar', then(onBar(7), { options: SMALL }));
add('06b-light-song', then(opened(/^Harbour Lights/, 'Tracks and tuning'), { options: LIGHT }));
add('06b-light-trainer', then(opened(/^Trainer/), { options: LIGHT }));
add('06b-light-search', then(search, { options: LIGHT }));
add(
  '06b-phone-song',
  then((page) => page.getByRole('button', { name: 'More actions for Harbour Lights' }).click(), { page: 'songs', options: PHONE }),
);
add(
  '06b-phone-part',
  then((page) => page.getByRole('button', { name: /the part you play$/ }).click(), { options: PHONE }),
);
add('06b-phone-loop', then(opened(/^Verse 1/), { options: PHONE }));
add('06b-phone-speed', then(opened(/^Speed, /), { options: PHONE }));
add(
  '03-own-edit-inspector',
  // As in m1-edit: the verse looped, the caret on its first bar (bar 3), the details open.
  then(async (page) => {
    await loop(page);
    await app(page, "a.setMode('edit', 0);");
    await page.waitForTimeout(800);
    await page.locator('.side .song-part').waitFor();
    await until(page, 'a.editCaret && a.editCaret.bar === 2', 5000);
  }),
);
add(
  '03-own-edit-context',
  then(async (page) => {
    await edit(page);
    // On a fret number: the menu belongs to the bar under the pointer.
    await page.locator('#score svg text', { hasText: /^2$/ }).first().click({ button: 'right', force: true });
    await page.getByRole('menu').first().waitFor();
  }),
);
// As in the target of Edit: the caret on the 5 of the D string in bar 4. With the drums, a keys track and an empty song.
const write =
  (track: number, code = '') =>
  async (page: Page) => {
    await app(page, `a.setMode('edit', ${track});`);
    await page.waitForTimeout(800);
    await app(
      page,
      `a.editor.caret = { ...a.editor.caret, bar: 3, beat: 4, string: ${track ? 11 : 4} }; a.runEdit({ kind: 'move', move: 'prevBeat' }); ${code}`,
    );
    await page.locator('.edit-toolbar').waitFor();
    await page.waitForTimeout(400);
  };
const more = async (page: Page) => {
  await write(0)(page);
  await page.getByRole('button', { name: 'More', exact: true }).click();
};
const TABLET: BrowserContextOptions = { viewport: { width: 768, height: 1024 } };
const NARROW: BrowserContextOptions = { viewport: { width: 600, height: 800 } };
const drums = (page: Page) => app<number>(page, 'return a.mixer.findIndex((t) => /drum/i.test(t.name));').then((i) => write(i)(page));
add('08b-edit', then(write(0)));
add('08b-edit-light', then(write(0), { options: LIGHT }));
add('08b-edit-small', then(write(0), { options: SMALL }));
add('08b-edit-tablet', then(write(0), { options: TABLET }));
add('08b-edit-narrow', then(write(0), { options: NARROW }));
add('08b-more-small', then(more, { options: SMALL }));
add('08b-bend-small', then(write(0, "a.runEdit({ kind: 'bendPicker' });"), { options: SMALL }));
add('08b-bend-narrow', then(write(0, "a.runEdit({ kind: 'bendPicker' });"), { options: NARROW }));
add('08b-drums', then(drums));
add('08b-drums-small', then(drums, { options: SMALL }));
add('08b-keys', then(write(0, "a.runEdit({ kind: 'addTrack', trackKind: 'keys' });")));
/** The details with one of their buttons pressed. */
const details =
  (button: string, code = "a.openPanel('details');") =>
  async (page: Page) => {
    await write(0, code)(page);
    await page.locator('.side').getByRole('button', { name: button }).click();
  };
add('08b-details-small', then(write(0, "a.openPanel('details');"), { options: SMALL }));
add('08b-details-tablet', then(write(0, "a.openPanel('details');"), { options: TABLET }));
add('08b-details-rest', then(write(0, "a.runEdit({ kind: 'rest' });")));
add('08b-details-many', then(write(0, "a.runEdit({ kind: 'extend', move: 'nextBar' });")));
add('08b-details-part', then(details('More for the part')));
add('08b-details-rename', then(details('Rename')));
add('08b-details-repeat', then(details('Repeat 1×')));
add('08b-details-bend', then(details('More bends')));
add('08b-details-loudness', then(details('Loudness')));
add('08b-details-time', then(details('Time')));
add('08b-details-bar', then(details('More for the bar'), { options: LIGHT }));
add('08b-not-saved', then(write(0, "a.saveStatus = 'failed';")));
add(
  '08b-to-fix',
  // A stretch no hand can do is one thing to fix.
  then(async (page) => {
    await write(0, "a.runEdit({ kind: 'digit', digit: 2 }); a.runEdit({ kind: 'digit', digit: 2 });")(page);
    await page.getByRole('button', { name: /to fix$/ }).click();
  }),
);
const emptySong = (bars: number) => async (page: Page) => {
  await app(
    page,
    `await a.createSong({ title: 'Untitled', kind: 'guitar', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'], tempo: 120, timeSignature: [4, 4], bars: ${bars} });`,
  );
  await page.locator('.edit-hint').waitFor();
};
add('08b-empty', then(emptySong(8)));
add('08b-empty-long', then(emptySong(64)));
add('08b-empty-small', then(emptySong(16), { options: SMALL }));
add('08b-empty-narrow', then(emptySong(16), { options: NARROW }));
/** A window of the editor, once its fields are there. */
const editorWindow = (flag: string) =>
  then(async (page) => {
    await edit(page);
    await app(page, `a.${flag} = true;`);
    await page.getByRole('dialog').getByRole('textbox').first().waitFor();
  });
add('03-own-tracksetup', editorWindow('trackSetupOpen'));
add('03-own-songinfo', editorWindow('songInfoOpen'));
add(
  '03-own-tracksetup-hand',
  then(async (page) => {
    await edit(page);
    await app(page, 'a.trackSetupOpen = true;');
    await page.getByRole('dialog').getByLabel('Guitar tuning').selectOption('Another tuning');
  }),
);
add('03-own-tracks-empty', run("a.setMode('tracks');", { noTakes: true }));
add(
  '03-own-tracks-recording',
  then(
    async (page) => {
      await app(page, "a.setMode('tracks');");
      await page.waitForTimeout(500);
      await page.keyboard.press('Shift+R');
      await until(page, "a.rec.status === 'recording'", 15_000);
      await page.waitForTimeout(3000);
    },
    { noTakes: true },
  ),
  { moving: true },
);
// The count-in over the ruler: at its second beat.
add(
  '03-own-tracks-countin',
  then(async (page) => {
    await app(page, "if (!a.settings.practice.countIn) a.toggleCountIn(); a.setMode('tracks'); a.seekBar(2);");
    await until(page, 'a.rec.input');
    await page.keyboard.press('Shift+R');
    await page.locator('.count .now', { hasText: '2' }).waitFor();
  }),
  { moving: true },
);
add(
  '03-own-tracks-more',
  then(async (page) => {
    await app(page, "a.setMode('tracks');");
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menu').waitFor();
  }),
);
/** Why Record can't start, where Record is. */
add(
  '03-own-tracks-blocked',
  then(async (page) => {
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException('', 'NotAllowedError');
      };
    });
    await app(page, "a.setMode('tracks');");
    await until(page, 'a.rec.inputError');
  }),
);
// As in m1-tracks: with the same loop.
add(
  '03-own-tracks-takes',
  then(async (page) => {
    await loop(page);
    await app(page, "a.setMode('tracks');");
  }),
);

const windows: [string, string][] = [
  ['newsong', "a.run('newSong');"],
  ['palette', 'a.paletteOpen = true;'],
  ['shortcuts', 'a.helpOpen = true;'],
  // With a server that no one answers at: a version without accounts has no price to show.
  ['upgrade', "a.updateSettings((s) => (s.sharing.server = 'http://127.0.0.1:9')); a.proGating = true; a.requirePro('recording');"],
  ['upgrade-progress', "a.updateSettings((s) => (s.sharing.server = 'http://127.0.0.1:9')); a.proGating = true; a.requirePro('stats');"],
  ['export', 'a.openExport(a.current);'],
  ['share', 'a.openShare(a.current);'],
  ['share-offline', 'a.online = false; a.openShare(a.current);'],
  ['startband', 'a.shared.start(a.current);'],
  ['join', 'a.shared.joinOpen = true;'],
  ['history', 'await a.openHistory();'],
];
for (const [name, code] of windows) add(`04-dialogs-${name}`, run(code));

/** Presses a button of the open window. */
const press = (page: Page, name: string) => page.getByRole('dialog').getByRole('button', { name, exact: true }).click();
/** A made-up account and invite link. Nobody answers at that address, so nothing is sent. */
const SERVER = 'http://127.0.0.1:9';
const signedIn = `a.updateSettings((s) => { s.sharing.server = '${SERVER}'; s.profile.name = 'Robin'; }); a.account.refresh = async () => {};
  a.account.saved = { accountId: 'acc', email: 'robin@example.com', server: '${SERVER}', cert: '' }; a.account.status = 'signedIn'; a.account.email = 'robin@example.com';`;
const inviteTo = (app: string, names = '&n=Mika&t=Harbour%20Lights') =>
  `${app}?invite#s=${encodeURIComponent(SERVER)}&r=${'b'.repeat(64)}&i=${'x'.repeat(24)}${names}`;
const invited = `a.shared.pendingLink = '${inviteTo('https://example.com/')}'; a.shared.joinOpen = true;`;
const ended = "a.shared.errorStatus = 403; a.shared.error = 'This invite has expired or been used up.';";
const joining: [string, string][] = [
  ['link', `${signedIn} ${invited}`],
  ['signin', `a.updateSettings((s) => { s.sharing.server = '${SERVER}'; s.profile.name = ''; }); ${invited}`],
  ['offline', `${signedIn} a.online = false; ${invited}`],
  ['expired', `${signedIn} ${invited} await new Promise((r) => setTimeout(r, 500)); ${ended}`],
  [
    'already',
    `${signedIn} a.shared.list = [{ id: 'shared-0', server: '${SERVER}', room: '${'b'.repeat(64)}', song: 's0', key: 'k', title: 'Harbour Lights', role: 'editor', me: 'me', addedAt: 1, seen: 1, latest: 1, band: { owner: 'Mika', color: '#e07bb5', members: 3 } }]; ${invited}`,
  ],
];
for (const [name, code] of joining)
  add(
    `04-dialogs-join-${name}`,
    then(async (page) => {
      await app(page, code);
      // Signing in is the step after Join.
      if (name === 'signin') await press(page, 'Join');
    }),
  );

const newBass = async (page: Page) => {
  await app(page, "a.run('newSong');");
  await press(page, 'Bass');
  await page.getByRole('dialog').getByLabel('Tuning').selectOption('Drop D');
  await page.getByRole('dialog').getByLabel('Meter').selectOption('3/4');
};
add('04-dialogs-newsong-bass', then(newBass));
add('06-light-newsong', then(newBass, { options: LIGHT }));
add('07-small-newsong', then(newBass, { options: SMALL }));
add('04-dialogs-tags', run('a.tagsEntry = a.current;'));
/** A song with a few versions behind it, by you and by Claude. */
const history = async (page: Page) => {
  await app(
    page,
    `const changes = [
      (s) => (s.sections[1].bars[2].tracks.gtr = { beats: [{ d: 1, notes: [{ s: 6, f: 3 }] }] }),
      (s) => ((s.tempo = 124), (s.meta.artist = 'Night Ferry and friends')),
      (s) => s.tracks.push({ id: 'keys', name: 'Organ', kind: 'keys' }),
      (s) => (s.tracks[1].tuning = ['G2', 'D2', 'A1', 'D1']),
    ];
    for (const [i, change] of changes.entries()) {
      const now = await a.library.read(a.current.id);
      const song = JSON.parse(typeof now.data === 'string' ? now.data : new TextDecoder().decode(now.data));
      change(song);
      const revision = song.meta.revision ?? 1;
      Object.assign(song.meta, { updatedBy: i === 2 ? 'claude' : 'user', revision: revision + 1, updatedAt: new Date(Date.now() - (4 - i) * 47 * 6e4).toISOString() });
      await a.library.saveSong(a.current.id, JSON.stringify(song), revision, false);
    }
    await a.openHistory();`,
  );
  await page.getByText('Added Organ').waitFor();
};
add('04-dialogs-history-changes', then(history));
add('06-light-history', then(history, { options: LIGHT }));
add('08-phone-history', then(history, { options: PHONE }));
const harmonize = async (page: Page) => {
  await edit(page);
  await app(page, 'a.updateSettings((s) => (s.display.harmonize = true)); a.openHarmonize();');
  await page.getByRole('dialog').getByLabel('Put it on').waitFor();
};
add('04-dialogs-harmonize', then(harmonize));
add(
  '04-dialogs-harmonize-save',
  then(async (page) => {
    await harmonize(page);
    await page.getByRole('dialog').getByLabel('Key of Intro').fill('G');
    await press(page, 'Harmonize');
  }),
);
/** Deleting a take that the band has too. */
const deleteTake = async (page: Page) => {
  await app(page, 'a.rec.deletesForEveryone = () => true; a.takesOpen = true;');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Delete/ })
    .first()
    .click();
};
add('08-phone-deletetake', then(deleteTake, { options: PHONE }));

// Settings over the song: a window.
const sections = ['look', 'sound', 'practice', 'recording', 'shortcuts', 'account', 'bands', 'backup', 'claude', 'about', 'advanced'];
for (const s of sections) add(`05-settings-${s}`, run(`a.openSettings('${s}');`));
// The same from a page, where it is a page itself. Two sections are enough: both show the same content.
for (const s of ['look', 'practice'])
  add(
    `05-settings-page-${s}`,
    then(async (page) => {
      await songs(page);
      await app(page, `a.openSettings('${s}');`);
    }),
  );

// The main screens again in light, in a small window and on a phone. Where a screen isn't there (Edit on a
// phone), the picture shows what the app does instead.
const screens: [string, (page: Page) => Promise<unknown>][] = [
  ['play', async () => {}],
  ['edit', edit],
  ['tracks', (page) => app(page, "a.setMode('tracks');")],
  ['songs', songs],
  ['window', (page) => app(page, 'a.openShare(a.current);')],
  ['settings', (page) => app(page, 'a.settingsOpen = true;')],
];
for (const [screen, steps] of screens) {
  add(`06-light-${screen}`, then(steps, { options: LIGHT }));
  add(screen === 'play' ? '07-small-1024' : `07-small-${screen}`, then(steps, { options: SMALL }));
  // A phone has no Tracks screen: its menu opens the takes in a window instead.
  let onPhone = steps;
  if (screen === 'tracks') onPhone = (page) => app(page, 'a.takesOpen = true;');
  if (screen === 'edit') onPhone = (page) => app(page, "a.setMode('edit', 0);");
  add(`08-phone-${screen}`, then(onPhone, { options: PHONE }));
}
add(
  '08-phone-menu',
  then((page) => page.getByRole('button', { name: /^More/ }).first().click(), { options: PHONE }),
);
// The phone lying down, and what its ⋮ opens.
const LYING = { ...PHONE, viewport: { width: 812, height: 375 } };
const inMore = (name: RegExp) => async (page: Page) => {
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name }).click();
};
const asks = (page: Page) => app(page, 'a.loopSection(1, true); a.passCount = 4; a.awaitingGrade = true;');
for (const [name, tile] of [
  ['view', /^Tab view/],
  ['trainer', /^Trainer/],
] as const)
  add(`08-phone-${name}`, then(inMore(tile), { options: PHONE }));
add('08-phone-ask', then(asks, { options: PHONE }));
add(
  '08-phone-lying',
  then(async () => {}, { options: LYING }),
);
add('08-phone-lying-ask', then(asks, { options: LYING }));
add(
  '08-phone-lying-menu',
  then((page) => page.getByRole('button', { name: 'More', exact: true }).click(), { options: LYING }),
);

// The pages along the bottom, an invite link, and the same with much larger text.
const go = (page: string) => async (p: Page) => {
  await quiet(p);
  await app(p, `a.go('${page}');`);
};
for (const page of ['bands', 'settings']) add(`05b-${page}-phone`, then(go(page), { page: 'home', options: PHONE }));
const PHONE_LIGHT = { ...PHONE, ...LIGHT };
for (const page of ['home', 'songs', 'band'] as const) add(`08c-phone-light-${page}`, then(quiet, { page, options: PHONE_LIGHT }));
for (const page of ['home', 'songs'] as const) add(`08c-phone-lying-${page}`, then(quiet, { page, options: LYING }));
add('08c-phone-bands-none', async () => {
  const page = await newVisitor(PHONE);
  await app(page, "a.go('bands');");
  return page;
});
/** A first visit from a link in a message. */
const fromLink = (steps: (page: Page) => Promise<unknown>, options: BrowserContextOptions, names?: string) => async () => {
  const page = await profile(browser, options);
  await page.clock.setFixedTime(NOW);
  await page.goto(inviteTo(URL_, names));
  await page.getByRole('dialog').getByRole('button', { name: 'Join', exact: true }).waitFor();
  await steps(page);
  return page;
};
const nothing = async () => {};
add('08c-phone-invite', fromLink(nothing, PHONE));
add('08c-phone-invite-light', fromLink(nothing, PHONE_LIGHT));
add('08c-phone-invite-lying', fromLink(nothing, LYING));
add('08c-phone-invite-no-names', fromLink(nothing, PHONE, ''));
add(
  '08c-phone-invite-signin',
  fromLink(async (page) => {
    await app(page, `a.updateSettings((s) => (s.sharing.server = '${SERVER}'));`);
    await press(page, 'Join');
  }, PHONE),
);
add(
  '08c-phone-invite-ended',
  fromLink((page) => app(page, ended), PHONE),
);
add(
  '08c-phone-invite-offline',
  fromLink((page) => app(page, 'a.online = false;'), PHONE),
);
for (const page of ['home', 'songs', 'band'] as const)
  add(
    `08c-phone-large-${page}`,
    then(async (p) => (await quiet(p), await enlarge(p)), { page, options: PHONE }),
  );
add('08c-phone-large-player', then(enlarge, { options: PHONE }));
add('08c-phone-large-lying', then(enlarge, { options: LYING }));
add('08c-phone-large-invite', fromLink(enlarge, PHONE));

for (const [way, width, height] of [
  ['', 768, 1024],
  ['wide-', 1024, 768],
] as const) {
  const options = { viewport: { width, height }, hasTouch: true, isMobile: true };
  for (const page of ['home', 'songs', 'band'] as const) add(`08c-tablet-${way}${page}`, then(quiet, { page, options }));
  add(`08c-tablet-${way}settings`, then(go('settings'), { page: 'home', options }));
  add(`08c-tablet-${way}play`, then(nothing, { options }));
  add(`08c-tablet-${way}mix`, run("a.openPanel('mix');", { options }));
  add(`08c-tablet-${way}edit`, then(edit, { options }));
  add(`08c-tablet-${way}tracks`, run("a.setMode('tracks');", { options }));
  add(`08c-tablet-${way}invite`, fromLink(nothing, options));
}

const BAND_VIEWS: [string, string | null][] = [
  ['09-band-play', "a.shared.rename(a.shared.conn.shared.room, 'Night Ferry');"],
  ['09-band-people', null],
  ['09-band-notes', 'a.shared.showNotes(a.shared.notes[1].bar); a.noteHere();'],
  ['09-band-share', 'a.closePanel(); a.openShare(a.current);'],
  // A link of the server's own would be different every time, and the list of links shows real dates.
  [
    '09-band-invite',
    "a.closePanel(); await a.shared.invite(a.shared.conn.shared.id); a.shared.invites = []; a.shared.link = 'https://fretline.villejokinen.fi/#join=demo';",
  ],
];

/** The band's pictures, one after another on the same room. */
async function bandPictures(): Promise<void> {
  const todo = BAND_VIEWS.filter(([name]) => wanted(name));
  if (!todo.length) return;
  let band: Band;
  try {
    band = await startBand(browser, URL_);
  } catch (e) {
    for (const [name] of todo) fail(name, e);
    return;
  }
  for (const [name, code] of todo) {
    try {
      const page = band.owner;
      if (code === null) await page.getByRole('button', { name: /^Band/ }).first().click();
      else await app(page, code);
      await save(page, name);
      await page.keyboard.press('Escape');
      await app(page, 'a.closePanel();');
    } catch (e) {
      fail(name, e);
    }
  }
  await band.close();
}

const SITE_PAGES: [string, string][] = [
  ['10-site-home', ''],
  ['10-site-pricing', 'pricing/'],
];

/** The website, built and served from a temporary folder. */
async function sitePictures(): Promise<void> {
  const pages = SITE_PAGES.filter(([name]) => wanted(name));
  if (!pages.length) return;
  const dist = join(temp, 'site');
  let files: ReturnType<typeof Bun.serve> | undefined;
  try {
    const built = Bun.spawn([process.execPath, '--bun', 'astro', 'build', '--outDir', dist], {
      cwd: SITE,
      stdout: 'ignore',
      stderr: 'inherit',
    });
    onEnd(() => built.kill());
    if ((await built.exited) !== 0) throw new Error('the website did not build');
    files = Bun.serve({
      port: 0,
      fetch: (request) => {
        let file = join(dist, decodeURIComponent(new URL(request.url).pathname));
        if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
        return existsSync(file) ? new Response(Bun.file(file)) : new Response('not found', { status: 404 });
      },
    });
    const site = files;
    onEnd(() => site.stop(true));
  } catch (e) {
    for (const [name] of pages) fail(name, e);
    return;
  }
  for (const [name, path] of pages) {
    try {
      const page = await profile(browser);
      await page.goto(`http://localhost:${files.port}/${path}`);
      // Pictures further down would otherwise load only when scrolled to.
      await page.evaluate(async () => {
        const images = [...document.images];
        for (const image of images) image.loading = 'eager';
        await Promise.all(images.map((image) => image.decode().catch(() => {})));
        await document.fonts.ready;
      });
      await save(page, name, { fullPage: true });
      await page.context().close();
    } catch (e) {
      fail(name, e);
    }
  }
}

// A filter that matches nothing is most likely a slip: say which groups there are.
const names = [...shots.map((shot) => shot.name), ...[...BAND_VIEWS, ...SITE_PAGES].map(([name]) => name)];
const unmatched = only?.filter((o) => !names.some((name) => name.startsWith(o)));
if (unmatched?.length) {
  const groups = [...new Set(names.map((name) => name.split('-').slice(0, 2).join('-')))].sort();
  console.error(`no picture's name starts with "${unmatched.join('", "')}". The groups are:\n  ${groups.join('\n  ')}`);
  process.exit(1);
}

async function takeAll(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  temp = mkdtempSync(join(tmpdir(), 'design-shots-'));
  const remove = () => rmSync(temp, { recursive: true, force: true });
  onEnd(remove);
  // Again at the very end: a build that was still running when it was interrupted may have written more.
  process.once('exit', remove);

  const outDir = join(temp, 'app');
  const configFile = join(DESKTOP, 'vite.config.ts');
  // The build must not know a real sync server.
  delete process.env.VITE_SYNC_SERVER;
  process.chdir(DESKTOP);
  await build({ configFile, logLevel: 'error', build: { outDir, emptyOutDir: true } });
  const server = await preview({ configFile, logLevel: 'error', build: { outDir }, preview: { port: 4390 } });
  onEnd(() => server.close());
  URL_ = server.resolvedUrls!.local[0]!;
  // Playwright's own folders go inside ours, so they are removed too, also when the browser doesn't start.
  const tmp = process.env.TMPDIR;
  process.env.TMPDIR = temp;
  try {
    browser = await launch();
  } finally {
    if (tmp === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = tmp;
  }
  onEnd(() => browser.close());

  const jobs: (() => Promise<void>)[] = [
    bandPictures,
    sitePictures,
    ...shots
      .filter((shot) => wanted(shot.name))
      .map((shot) => async () => {
        let page: Page | undefined;
        try {
          page = await shot.open();
          await save(page, shot.name, shot);
        } catch (e) {
          fail(shot.name, e);
        }
        await page?.context().close();
      }),
  ];
  // Four pages at a time.
  await Promise.all(
    [0, 1, 2, 3].map(async () => {
      for (let job = jobs.shift(); job && !interrupted; job = jobs.shift()) await job();
    }),
  );
}

try {
  await takeAll();
} finally {
  await cleanUp();
}
// Interrupted: the signal's own handler ends the process, once it has cleaned up.
if (interrupted) await new Promise(() => {});
console.log(`${taken} pictures in ${OUT}`);
if (failed.length) console.error(`failed:\n  ${failed.sort().join('\n  ')}`);
process.exit(failed.length ? 1 : 0);
