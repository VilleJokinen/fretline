/**
 * Every picture of the app: the website's (public/screenshots/), the read-me's (docs/img/) and those for the Microsoft
 * Store page (apps/desktop/msix/store-listing/).
 *
 *   bun run site:screenshots              all of them, and the WebP copies of the website's (webp.ts)
 *   bun run site:screenshots store,phone  only the files whose path has one of these in it
 *
 * It builds the browser version of the branch you are on and opens it in fresh profiles with a fixed date, so your own songs
 * are not touched and two runs give the same pictures, but for a few pixels at the edge of a name in Focus. The songs, the
 * people and the takes are made up; they and the way the app is brought into each state are those of `bun run design:shots`
 * (apps/desktop/scripts/design-shots/). The two people in a song are two browsers on the local sync server of the end-to-end
 * tests, which needs wrangler to be downloadable once.
 * Nothing is drawn on the page: only the clock stands still, so that a song that plays is caught on the same beat.
 */
import type { Browser, BrowserContextOptions, Page } from 'playwright';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { startBand, type Pair } from '../../desktop/scripts/design-shots/band.ts';
import { app, PHONE, player } from '../../desktop/scripts/design-shots/browser.ts';
import { cleanUp, interrupted, onEnd } from '../../desktop/scripts/design-shots/cleanup.ts';
import { start } from '../../desktop/scripts/design-shots/start.ts';
import { focus, quiet, still, target, write } from '../../desktop/scripts/design-shots/states.ts';
import { playedTakes } from '../../desktop/scripts/design-shots/takes.ts';
import { PRODUCT_NAME, WORKING_NAME } from '../src/site.config.ts';
import { writeWebp } from './webp.ts';

const ROOT = join(import.meta.dirname, '../../..');
const SITE = 'apps/site/public/screenshots';
const README = 'docs/img';
const STORE = 'apps/desktop/msix/store-listing';

/** The Store's: 1920 × 1080, drawn a quarter larger than on a screen of that size, so that the words can be read in the listing. */
const WIDE: BrowserContextOptions = { viewport: { width: 1536, height: 864 }, deviceScaleFactor: 1.25 };
/** The verse looped at 70 %. The trainer began at 65 %, so on the fourth pass this is where it is. */
async function play(page: Page): Promise<void> {
  await app(page, 'a.setTrainer({ startPercent: 65 });');
  await target(page);
}
async function focused(page: Page): Promise<void> {
  await app(page, 'a.setTrainer({ startPercent: 65 });');
  await focus()(page);
  // Focus scrolls while the names of the parts are still being placed. The row being played, where it wants it.
  await page.waitForTimeout(1500);
  await app(page, "document.querySelector('.scroller').scrollTop = a.player.barBounds(3).system.y - 12;");
}
/** The same on a phone, scrolled up to where the verse begins. */
async function thumb(page: Page): Promise<void> {
  await play(page);
  await app(page, "document.querySelector('.scroller').scrollTop = a.player.barBounds(2).system.y - 8;");
}
/** The trainer's window over it. */
async function trainer(page: Page): Promise<void> {
  await play(page);
  await page.getByRole('button', { name: /^Trainer/ }).click();
}
async function progress(page: Page): Promise<void> {
  await play(page);
  await app(page, "a.openPanel('progress');");
}
/** The caret in the verse, with the song where the caret is. */
async function edit(page: Page): Promise<void> {
  await write(0)(page);
  await app(page, 'a.seekTick(a.timeline.bars[3].startTick + 1440);');
}
async function takes(page: Page): Promise<void> {
  await app(
    page,
    "a.setMode('tracks'); a.updateSettings((s) => (s.recording.channel = 1)); a.seekTick(a.timeline.bars[7].startTick + 1440);",
  );
  await page.waitForTimeout(1000);
}

const own = playedTakes('gtr', [
  { n: 1, bars: [3, 6], at: '2026-12-23T16:20:00Z' },
  { n: 2, bars: [3, 10], at: '2026-12-23T17:45:00Z', offsetMs: -12 },
]);
const theirs = playedTakes('bass', [{ n: 3, bars: [1, 26], at: '2026-12-22T19:10:00Z' }]);

interface Picture {
  /** From the repository's root. */
  files: string[];
  options?: BrowserContextOptions;
  /** With a bandmate in the song. They come one after another, on one server. */
  band?: boolean;
  /** Where the bandmate is, if not in the bridge. */
  place?: Pair['place'];
  page?: 'home';
  steps: (page: Page) => Promise<unknown>;
}
/** Where the tab is whole in every size of the picture, so that the bandmate's name is too. */
const VERSE_2 = { bar: 12, string: 5 };
const PICTURES: Picture[] = [
  { files: [`${SITE}/play.png`, `${README}/player.png`], band: true, steps: play },
  { files: [`${SITE}/edit.png`], band: true, place: VERSE_2, steps: edit },
  { files: [`${SITE}/takes.png`], band: true, steps: takes },
  { files: [`${SITE}/practice.png`], steps: focused },
  { files: [`${README}/speed-trainer.png`], steps: trainer },
  { files: [`${SITE}/phone.png`], options: PHONE, steps: thumb },
  { files: [`${SITE}/phone-home.png`], options: PHONE, page: 'home', steps: quiet },
  { files: [`${STORE}/1-play.png`], options: WIDE, band: true, steps: play },
  { files: [`${STORE}/2-edit.png`], options: WIDE, band: true, place: VERSE_2, steps: edit },
  { files: [`${STORE}/3-tracks.png`], options: WIDE, band: true, steps: takes },
  { files: [`${STORE}/4-focus.png`], options: WIDE, steps: focused },
  { files: [`${STORE}/5-progress.png`], options: WIDE, steps: progress },
  { files: [`${STORE}/6-home.png`], options: WIDE, page: 'home', steps: quiet },
];

const only = process.argv[2]?.split(',');
const wanted = (file: string) => !only || only.some((o) => file.includes(o));
const todo = PICTURES.map((p) => ({ ...p, files: p.files.filter(wanted) })).filter((p) => p.files.length);
if (!todo.length) {
  console.error(`no picture has "${only!.join('" or "')}" in its path. They are:\n  ${PICTURES.flatMap((p) => p.files).join('\n  ')}`);
  process.exit(1);
}

let browser: Browser;
let url = '';
const failed: string[] = [];

async function take(page: Page, picture: Picture): Promise<void> {
  await picture.steps(page);
  // The app's working name, should a rename still be on its way.
  await page.evaluate(
    ([from, to]) => {
      const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = texts.nextNode(); n; n = texts.nextNode())
        if (n.nodeValue?.includes(from)) n.nodeValue = n.nodeValue.replaceAll(from, to);
    },
    [WORKING_NAME, PRODUCT_NAME] as const,
  );
  const png = await still(page);
  for (const file of picture.files) {
    mkdirSync(dirname(join(ROOT, file)), { recursive: true });
    writeFileSync(join(ROOT, file), png);
    console.log(`${file} (${Math.round(png.length / 1024)} KB)`);
  }
}

/** Each picture has its own page, or for those with a band its own band, so none depends on another. */
async function one(picture: Picture): Promise<void> {
  try {
    if (picture.band) {
      const band = await startBand(browser, url, {
        owner: ['Vera', '#a070d8'],
        mate: ['Mika', '#e07bb5'],
        visit: { options: picture.options, takes: own },
        theirs,
        place: picture.place,
      });
      try {
        await take(band.owner, picture);
      } finally {
        await band.close();
      }
    } else {
      const page = await player(browser, url, { options: picture.options, page: picture.page });
      await take(page, picture);
      await page.context().close();
    }
  } catch (e) {
    failed.push(`${picture.files.join(', ')}: ${String(e).split('\n')[0]}`);
  }
}

try {
  const temp = mkdtempSync(join(tmpdir(), 'site-screenshots-'));
  const remove = () => rmSync(temp, { recursive: true, force: true });
  onEnd(remove);
  process.once('exit', remove);
  ({ url, browser } = await start(temp));
  const bands = async () => {
    for (const p of todo) if (p.band && !interrupted) await one(p);
  };
  await Promise.all([bands(), ...todo.filter((p) => !p.band).map(one)]);
} finally {
  await cleanUp();
}
if (interrupted) await new Promise(() => {});
if (failed.length) {
  console.error(`failed:\n  ${failed.join('\n  ')}`);
  process.exit(1);
}
if (todo.some((p) => p.files.some((f) => f.startsWith(SITE)))) await writeWebp();
