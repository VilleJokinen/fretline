/**
 * Takes the same pictures of the app every time, for the "before" and "after" of a design step
 * (docs/design/README.md).
 *
 *   bun run design:shots <folder>              every picture
 *   bun run design:shots <folder> 02,06-light  only the groups whose name starts like that
 *
 * Builds the browser version of the branch you are on into a temporary folder and opens it in fresh
 * browser profiles, so your own songs are not touched. A picture that fails is reported and left out.
 * CHROME_PATH picks another Chrome than Playwright's own.
 */
import { chromium, type BrowserContextOptions, type Page } from 'playwright';
import { build, preview } from 'vite';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const DESKTOP = join(import.meta.dir, '..');
const SONG = readFileSync(join(import.meta.dir, 'design-shots/harbour-lights.json'), 'utf8');
const OUT = resolve(process.argv[2] ?? '.shots');
const only = process.argv[3]?.split(',');
const NOW = new Date('2026-12-23T18:00:00');

type Shoot = (name: string) => Promise<void>;

mkdirSync(OUT, { recursive: true });
const outDir = mkdtempSync(join(tmpdir(), 'design-shots-'));
const configFile = join(DESKTOP, 'vite.config.ts');
process.chdir(DESKTOP);
await build({ configFile, logLevel: 'error', build: { outDir, emptyOutDir: true } });
const server = await preview({ configFile, logLevel: 'error', build: { outDir }, preview: { port: 4390 } });
const URL_ = server.resolvedUrls!.local[0]!;
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  args: ['--autoplay-policy=no-user-gesture-required', '--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
});

/** Runs `code` in the page with the app as `a`. */
const app = (page: Page, code: string) => page.evaluate(`(() => { const a = window.fretline; ${code} })()`);
/** Waits until `code` is true in the page. (Not waitForFunction: the app's content policy blocks it.) */
async function until(page: Page, code: string, timeout = 30_000): Promise<void> {
  for (const end = Date.now() + timeout; ; await page.waitForTimeout(100)) {
    if (await page.evaluate(`(() => { const a = window.fretline; return !!a && !!(${code}); })()`)) return;
    if (Date.now() > end) throw new Error(`waited in vain for ${code}`);
  }
}

/** A new visitor: its own profile, a fixed date, fixed random numbers and a tone instead of a microphone. */
async function visitor(options: BrowserContextOptions = {}): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: 'dark',
    serviceWorkers: 'block',
    ...options,
  });
  const page = await context.newPage();
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(() => {
    let seed = 1;
    Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    if (!navigator.mediaDevices) return;
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext();
      const tone = audio.createOscillator();
      const level = audio.createGain();
      const out = audio.createMediaStreamDestination();
      tone.frequency.value = 110;
      level.gain.value = 0.3;
      tone.connect(level).connect(out);
      tone.start();
      return out.stream;
    };
  });
  await page.goto(URL_);
  await until(page, 'a.score && a.soundFontReady');
  return page;
}

/** Someone who has the demo song open and no first-time messages. */
async function player(options: BrowserContextOptions = {}): Promise<Page> {
  const page = await visitor(options);
  await app(page, 'a.finishWelcome(); a.updateSettings((s) => { s.display.practiceHint = false; });');
  const chooser = page.waitForEvent('filechooser');
  await app(page, 'a.pickFile();');
  await (await chooser).setFiles({ name: 'harbour-lights.json', mimeType: 'application/json', buffer: Buffer.from(SONG) });
  await until(page, "a.current?.title === 'Harbour Lights' && a.score && a.soundFontReady");
  await app(page, 'a.dismissToast?.();');
  return page;
}

const groups: Record<string, (shoot: (page: Page) => Shoot) => Promise<Page>> = {
  '01-first': async (at) => {
    const page = await visitor();
    const shoot = at(page);
    await page.waitForTimeout(1500);
    await shoot('01-first-run');
    await app(page, 'a.finishWelcome();');
    await shoot('01-first-after-close');
    return page;
  },
  '02-play': async (at) => {
    const page = await player();
    const shoot = at(page);
    await shoot('02-play-page');
    await page
      .getByRole('button', { name: /^(Pick|Loop) Verse/ })
      .first()
      .click();
    await page.keyboard.press('l');
    for (let i = 0; i < 5; i++) await page.getByRole('button', { name: 'Slower' }).click();
    await shoot('02-play-loop');
    await app(page, "a.setView('horizontal');");
    await shoot('02-play-strip');
    await app(page, "a.setView('highway');");
    await page.waitForTimeout(1000);
    await shoot('02-play-highway');
    await app(page, "a.setView('page'); a.updateSettings((s) => { s.display.fretboard = true; });");
    await shoot('02-play-fretboard');
    await app(page, 'a.updateSettings((s) => { s.display.fretboard = false; }); a.tracksOpen = true;');
    await shoot('02-play-mix');
    await app(page, 'a.tracksOpen = false; a.statsOpen = true;');
    await shoot('02-play-stats');
    await app(page, 'a.statsOpen = false; a.togglePracticeMode();');
    await shoot('02-play-practice');
    return page;
  },
  '03-own': async (at) => {
    const page = await player();
    const shoot = at(page);
    await shoot('03-own-library');
    await page.locator('.library li', { hasText: 'Harbour Lights' }).locator('.row-more').click();
    await shoot('03-own-songmenu');
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: /^Edit/ }).click();
    await shoot('03-own-editmenu');
    await page.getByRole('menuitemradio').first().click();
    await page.waitForTimeout(800);
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
    await shoot('03-own-edit');
    await app(page, 'a.inspectorOpen = true;');
    await shoot('03-own-edit-inspector');
    await app(page, 'a.inspectorOpen = false;');
    await page
      .locator('#score svg, #score canvas')
      .first()
      .click({ button: 'right', position: { x: 60, y: 60 } });
    await shoot('03-own-edit-context');
    await page.keyboard.press('Escape');
    await app(page, 'a.trackSetupOpen = true;');
    await shoot('03-own-tracksetup');
    await app(page, 'a.trackSetupOpen = false; a.songInfoOpen = true;');
    await shoot('03-own-songinfo');
    await app(page, "a.songInfoOpen = false; a.setMode('tracks');");
    await shoot('03-own-tracks-empty');
    for (const first of [true, false]) {
      await page.keyboard.press('Shift+R');
      await until(page, "a.rec.status === 'recording'", 15_000);
      await page.waitForTimeout(3000);
      if (first) await shoot('03-own-tracks-recording');
      await page.keyboard.press('Shift+R');
      await until(page, "a.rec.status === 'idle'", 15_000);
    }
    await app(page, 'a.dismissToast?.();');
    await shoot('03-own-tracks-takes');
    return page;
  },
  '04-dialogs': async (at) => {
    const page = await player();
    const shoot = at(page);
    const open: [string, string][] = [
      ['newsong', "a.run('newSong');"],
      ['palette', 'a.paletteOpen = true;'],
      ['shortcuts', 'a.helpOpen = true;'],
      ['upgrade', "a.proGating = true; a.requirePro?.('recording');"],
      ['export', 'a.openExport(a.current);'],
      ['share', 'a.openShare(a.current);'],
      ['startband', 'a.shared.start(a.current);'],
      ['join', 'a.shared.joinOpen = true;'],
      ['history', 'a.openHistory();'],
    ];
    for (const [name, code] of open) {
      await app(page, code);
      await shoot(`04-dialogs-${name}`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);
    }
    return page;
  },
  '05-settings': async (at) => {
    const page = await player();
    const shoot = at(page);
    for (const s of ['general', 'audio', 'practice', 'backup', 'claude', 'account', 'sharing', 'shortcuts', 'help', 'about']) {
      await app(page, `a.settingsPage = '${s}'; a.settingsOpen = true;`);
      await shoot(`05-settings-${s}`);
    }
    return page;
  },
  '06-light': async (at) => {
    const page = await player({ colorScheme: 'light' });
    const shoot = at(page);
    await shoot('06-light-play');
    await app(page, 'a.settingsOpen = true;');
    await shoot('06-light-settings');
    return page;
  },
  '07-small': async (at) => {
    const page = await player({ viewport: { width: 1024, height: 640 } });
    await at(page)('07-small-1024');
    return page;
  },
  '08-phone': async (at) => {
    const page = await visitor({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const shoot = at(page);
    await shoot('08-phone-first');
    await app(page, 'a.finishWelcome();');
    await shoot('08-phone-after');
    await page.context().close();
    const own = await player({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    await at(own)('08-phone-play');
    await own.getByRole('button', { name: /^More/ }).first().click();
    await at(own)('08-phone-menu');
    return own;
  },
};

let taken = 0;
const failed: string[] = [];
const shooter =
  (page: Page): Shoot =>
  async (name) => {
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(OUT, `${name}.png`), animations: 'disabled' });
    taken++;
  };
const queue = Object.entries(groups).filter(([name]) => !only || only.some((o) => name.startsWith(o) || o.startsWith(name)));
await Promise.all(
  [0, 1, 2, 3].map(async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [name, run] = next;
      try {
        await (await run(shooter)).context().close();
      } catch (e) {
        failed.push(`${name}: ${String(e).split('\n')[0]}`);
      }
    }
  }),
);
await browser.close();
await server.close();
rmSync(outDir, { recursive: true, force: true });
console.log(`${taken} pictures in ${OUT}`);
if (failed.length) console.error(`failed:\n  ${failed.join('\n  ')}`);
process.exit(failed.length ? 1 : 0);
