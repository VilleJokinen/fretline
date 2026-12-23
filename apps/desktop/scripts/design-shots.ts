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
 *          (a phone has no Edit, so the picture shows what the app says, and no Tracks, so it shows the takes)
 *   09     the band
 *   10     the website's home and price pages, the whole page
 *
 * Two runs on one computer give the same files, byte for byte, except 03-own-tracks-recording, which is taken
 * while a take is being recorded. The 09 pictures say "just now" only when the computer's clock is past
 * 23 December 2026, the date the app is shown.
 */
import type { Browser, BrowserContextOptions, Page } from 'playwright';
import { build, preview } from 'vite';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startBand, type Band } from './design-shots/band.ts';
import { app, fakeMicrophone, launch, LIGHT, NOW, PHONE, player, profile, SMALL, until, type Visit } from './design-shots/browser.ts';

const DESKTOP = join(import.meta.dirname, '..');
const SITE = join(DESKTOP, '../site');
const OUT = resolve(process.argv[2] ?? '.shots');
const only = process.argv[3]?.split(',');
const wanted = (name: string) => !only || only.some((o) => name.startsWith(o));

mkdirSync(OUT, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), 'design-shots-'));
const outDir = join(temp, 'app');
const configFile = join(DESKTOP, 'vite.config.ts');
// The build must not know a real sync server.
delete process.env.VITE_SYNC_SERVER;
process.chdir(DESKTOP);
await build({ configFile, logLevel: 'error', build: { outDir, emptyOutDir: true } });
const server = await preview({ configFile, logLevel: 'error', build: { outDir }, preview: { port: 4390 } });
const URL_ = server.resolvedUrls!.local[0]!;
const browser: Browser = await launch();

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
const closedWelcome = async (options?: BrowserContextOptions) => {
  const page = await newVisitor(options);
  await app(page, 'a.finishWelcome();');
  return page;
};

add('01-first-run', async () => {
  const page = await newVisitor();
  await page.waitForTimeout(1500);
  return page;
});
add('01-first-after-close', () => closedWelcome());
add('08-phone-first', () => newVisitor(PHONE));
add('08-phone-after', () => closedWelcome(PHONE));

/** A loop on the first verse, slowed down to 75 %. */
async function loop(page: Page): Promise<void> {
  await app(page, 'a.loopSection(1, true); a.setSpeed(0.75);');
}
add('02-play-page', () => visit());
add('02-play-loop', then(loop));
/** The looped song with `code` run on it, and `ms` for what that loads. */
const looped = (code: string, ms = 0) =>
  then(async (page) => {
    await loop(page);
    await app(page, code);
    await page.waitForTimeout(ms);
  });
add('02-play-strip', looped("a.setView('horizontal');"));
add('02-play-highway', looped("a.setView('highway');", 1000));
add('02-play-fretboard', looped('a.updateSettings((s) => { s.display.fretboard = true; });'));
add('02-play-mix', looped('a.tracksOpen = true;'));
add('02-play-stats', looped('a.statsOpen = true;', 800));
add('02-play-practice', looped('a.togglePracticeMode();'));

/** Edit on the guitar, three notes in. */
async function edit(page: Page): Promise<void> {
  await app(page, "a.setMode('edit', 0);");
  await page.waitForTimeout(800);
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
}
/** The song list: beside the song on a wide screen, over it on a narrower one. */
async function songs(page: Page): Promise<void> {
  const button = page.getByRole('button', { name: /^(Library|Songs)$/ }).first();
  if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
}
add('03-own-library', () => visit());
add(
  '03-own-songmenu',
  then((page) => page.getByRole('button', { name: 'More actions for Harbour Lights' }).click()),
);
add(
  '03-own-editmenu',
  then((page) => page.getByRole('tab', { name: /^Edit/ }).click()),
);
add('03-own-edit', then(edit));
add(
  '03-own-edit-inspector',
  then(async (page) => {
    await edit(page);
    await app(page, 'a.inspectorOpen = true;');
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
/** A window of the editor, once its fields are there. */
const editorWindow = (flag: string) =>
  then(async (page) => {
    await edit(page);
    await app(page, `a.${flag} = true;`);
    await page.getByRole('dialog').getByRole('textbox').first().waitFor();
  });
add('03-own-tracksetup', editorWindow('trackSetupOpen'));
add('03-own-songinfo', editorWindow('songInfoOpen'));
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
add('03-own-tracks-takes', run("a.setMode('tracks');"));

const windows: [string, string][] = [
  ['newsong', "a.run('newSong');"],
  ['palette', 'a.paletteOpen = true;'],
  ['shortcuts', 'a.helpOpen = true;'],
  ['upgrade', "a.proGating = true; a.requirePro('recording');"],
  ['export', 'a.openExport(a.current);'],
  ['share', 'await a.openShare(a.current);'],
  ['startband', 'a.shared.start(a.current);'],
  ['join', 'a.shared.joinOpen = true;'],
  ['history', 'await a.openHistory();'],
];
for (const [name, code] of windows) add(`04-dialogs-${name}`, run(code));

for (const s of ['general', 'audio', 'practice', 'backup', 'claude', 'account', 'sharing', 'shortcuts', 'help', 'about'])
  add(`05-settings-${s}`, run(`a.settingsPage = '${s}'; a.settingsOpen = true;`));

// The main screens again in light, in a small window and on a phone. Where a screen isn't there (Edit on a
// phone), the picture shows what the app does instead.
const screens: [string, (page: Page) => Promise<unknown>][] = [
  ['play', async () => {}],
  ['edit', edit],
  ['tracks', (page) => app(page, "a.setMode('tracks');")],
  ['songs', songs],
  ['window', (page) => app(page, 'await a.openShare(a.current);')],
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

/** The band's pictures, one after another on the same room. */
async function bandPictures(): Promise<void> {
  const views: [string, string | null][] = [
    ['09-band-play', ''],
    ['09-band-people', null],
    ['09-band-notes', 'a.shared.bandOpen = false; a.shared.showNotes();'],
    // A link of the server's own would be different every time, and the list of links shows real dates.
    [
      '09-band-invite',
      "a.shared.bandOpen = false; await a.shared.invite(a.shared.conn.shared.id); a.shared.invites = []; a.shared.link = 'https://fretline.villejokinen.fi/#join=demo';",
    ],
  ];
  const todo = views.filter(([name]) => wanted(name));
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
    } catch (e) {
      fail(name, e);
    }
  }
  await band.close();
}

/** The website, built and served from a temporary folder. */
async function sitePictures(): Promise<void> {
  const pages = [
    ['10-site-home', ''],
    ['10-site-pricing', 'pricing/'],
  ].filter(([name]) => wanted(name!)) as [string, string][];
  if (!pages.length) return;
  const dist = join(temp, 'site');
  let files: ReturnType<typeof Bun.serve> | undefined;
  try {
    const built = Bun.spawn([process.execPath, '--bun', 'astro', 'build', '--outDir', dist], {
      cwd: SITE,
      stdout: 'ignore',
      stderr: 'inherit',
    });
    if ((await built.exited) !== 0) throw new Error('the website did not build');
    files = Bun.serve({
      port: 0,
      fetch: (request) => {
        let file = join(dist, decodeURIComponent(new URL(request.url).pathname));
        if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
        return existsSync(file) ? new Response(Bun.file(file)) : new Response('not found', { status: 404 });
      },
    });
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
  void files.stop(true);
}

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
    for (let job = jobs.shift(); job; job = jobs.shift()) await job();
  }),
);
await browser.close();
await server.close();
rmSync(temp, { recursive: true, force: true });
console.log(`${taken} pictures in ${OUT}`);
if (failed.length) console.error(`failed:\n  ${failed.sort().join('\n  ')}`);
process.exit(failed.length ? 1 : 0);
