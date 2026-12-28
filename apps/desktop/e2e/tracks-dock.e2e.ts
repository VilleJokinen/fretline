// The dock in Tracks (docs/38-design.md, docs/16-recording.md): Record as its main button, what is behind More, why it can't
// record, and what the screen shows while a take is recorded. The ways a take can end are in take-ends.e2e.ts.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as songs from './songs.ts';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');
const app = <T>(page: Page, code: string) => page.evaluate(`((a) => ${code})(window.fretline)`) as Promise<T>;
const dock = (page: Page) => page.locator('.transport');
const record = (page: Page) => dock(page).getByRole('button', { name: 'Record rhythm guitar' });
const view = (page: Page) => page.getByRole('region', { name: 'Backing tracks' });
const status = (page: Page) => app<string>(page, 'a.rec.status');

/** One of the user's own songs, in Tracks. The microphone is a tone, or fails with `fails` until `window.mic` is set. */
async function start(page: Page, fails?: string): Promise<void> {
  await page.addInitScript((error) => {
    navigator.mediaDevices.getUserMedia = async () => {
      if (error && !(window as any).mic) throw new DOMException('no', error);
      const audio = new AudioContext();
      const tone = audio.createOscillator();
      const out = audio.createMediaStreamDestination();
      tone.connect(out);
      tone.start();
      return out.stream;
    };
  }, fails);
  await songs.start(page);
  await songs.importFile(page, { name: 'dock.json', mimeType: 'application/json', buffer: readFileSync(FIXTURE) });
  await expect.poll(() => app(page, "a.current?.source === 'imported' && !!a.score && a.soundFontReady"), { timeout: 20_000 }).toBe(true);
  await page.getByRole('tab', { name: 'Tracks', exact: true }).click();
  await expect(view(page)).toBeVisible();
}

test('one press records, the lane fills, and Stop is in the same place', async ({ page }) => {
  await start(page);
  await expect(page.locator('.sections')).toHaveCount(0);
  await expect(page.getByRole('toolbar', { name: 'Tracks' }).getByRole('button', { name: /Record|Input…/ })).toHaveCount(0);
  await expect(page.locator('button.primary:visible')).toHaveCount(1);
  const before = (await record(page).boundingBox())!;
  await record(page).click();
  const stop = dock(page).getByRole('button', { name: 'Stop recording' });
  await expect(stop).toBeVisible();
  await expect(stop).toBeFocused();
  await expect(dock(page)).toContainText('Recording rhythm guitar');
  await expect(dock(page).getByRole('button', { name: 'More', exact: true })).toHaveCount(0);
  const now = (await stop.boundingBox())!;
  expect(Math.abs(now.x + now.width - before.x - before.width)).toBeLessThan(2);

  // How far the waveform goes, from the left edge of the lane.
  const filled = () =>
    page.locator('.live canvas').evaluate((c: HTMLCanvasElement) => {
      const { width, height } = c;
      const px = c.getContext('2d')!.getImageData(0, Math.round(height / 2), width, 1).data;
      let last = 0;
      for (let x = 0; x < width; x++) if (px[x * 4 + 3]) last = x;
      return last;
    });
  await expect.poll(filled).toBeGreaterThan(5);
  const first = await filled();
  await expect.poll(filled).toBeGreaterThan(first + 5);
  await stop.click();
  await expect.poll(() => status(page)).toBe('idle');
  await expect(record(page)).toBeFocused();
  await expect(page.locator('.live')).toHaveCount(0);
  await expect(view(page).getByRole('button', { name: /^Take 1,/ })).toBeVisible();
});

for (const place of ['Play', 'Tracks'])
  test(`while a take is recorded only Stop is red (${place})`, async ({ page }) => {
    await start(page);
    await page.getByRole('tab', { name: place, exact: true }).click();
    const red = () =>
      page.evaluate(() => {
        // Not from .app, which has no red for anything else then.
        const css = getComputedStyle(document.documentElement);
        const probe = document.body.appendChild(document.createElement('i'));
        const reds = ['--record', '--danger'].map((name) => {
          probe.style.color = css.getPropertyValue(name);
          return getComputedStyle(probe).color;
        });
        probe.remove();
        return [...document.querySelectorAll<HTMLElement>('.app *')]
          .filter((e) => e.checkVisibility({ visibilityProperty: true }))
          .filter((e) => {
            const s = getComputedStyle(e);
            return reds.some((r) => [s.color, s.backgroundColor, s.borderTopColor].includes(r));
          })
          .map((e) => e.className.toString() || e.tagName);
      });
    expect((await red()).length).toBeGreaterThan(0);
    await page.keyboard.press('Shift+R');
    await expect.poll(() => status(page)).toBe('recording');
    await app(page, 'a.rec.clipped = true');
    await app(page, "a.rec.message = 'The input isn’t there.'");
    await expect.poll(red).toEqual([expect.stringMatching(/^stop/)]);
    await page.keyboard.press('Shift+R');
    await expect.poll(() => status(page)).toBe('idle');
  });

test('the count-in stands over the ruler, one number for every beat', async ({ page }) => {
  await start(page);
  await app(page, 'a.settings.practice.countIn || a.toggleCountIn()');
  // Numbers come and go quickly: noted as they do.
  await page.evaluate(() => {
    const seen = ((window as any).seen = [] as string[]);
    new MutationObserver(() => {
      const now = document.querySelector('.count .now')?.textContent;
      if (now && seen.at(-1) !== now) seen.push(now);
    }).observe(document.querySelector('.lanes')!, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  await record(page).click();
  await expect(page.locator('.count')).toBeVisible();
  const [count, ruler] = [(await page.locator('.count').boundingBox())!, (await page.locator('.ruler').boundingBox())!];
  expect([count.y, count.height]).toEqual([ruler.y, ruler.height]);
  await expect.poll(() => app(page, 'a.rec.takeMs > 300'), { timeout: 15_000 }).toBe(true);
  await expect(page.locator('.count')).toHaveCount(0);
  const beats = await app<number>(page, 'a.timeline.bars[0].timeSignature[0]');
  expect(await page.evaluate(() => (window as any).seen)).toEqual(Array.from({ length: beats }, (_, i) => String(i + 1)));
  await page.keyboard.press('Shift+R');
  await expect.poll(() => status(page)).toBe('idle');
});

test('More has the trainer, Mute me and the panels, and gets the focus back from them', async ({ page }) => {
  await start(page);
  const more = dock(page).getByRole('button', { name: 'More', exact: true });
  const panel = (name: string) => page.getByRole('complementary', { name, exact: true });
  await expect(dock(page).getByRole('button', { name: /^(Trainer|Mute me|Mix|Progress)/ })).toHaveCount(0);

  await more.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu', { name: 'More' });
  await expect(menu.getByRole('menuitemcheckbox')).toHaveCount(5);
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Take and input' })).toBeChecked();
  await expect(menu.getByRole('menuitemcheckbox', { name: 'Mix' })).not.toBeChecked();
  await menu.getByRole('menuitemcheckbox', { name: 'Mix' }).press('Enter');
  await expect(panel('Mix')).toBeVisible();
  await panel('Mix').getByRole('button', { name: 'Close' }).press('Enter');
  await expect(more).toBeFocused();

  await more.click();
  await menu.getByRole('menuitemcheckbox', { name: 'Mute me' }).click();
  expect(await app(page, 'a.myPartMuted')).toBe(true);
  await expect(dock(page).locator('.more .dot')).toBeVisible();

  await page.keyboard.press('Escape');
  await more.click();
  await menu.getByRole('menuitemcheckbox', { name: 'Trainer' }).click();
  await expect(page.getByRole('dialog', { name: 'Trainer' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();

  // Their keys work as they do in Play, and there is a way to the input in a narrow window too.
  await page.keyboard.press('s');
  await expect(panel('Progress')).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 640 });
  await more.click();
  await menu.getByRole('menuitemcheckbox', { name: 'Take and input' }).click();
  await expect(page.getByRole('region', { name: 'Input', exact: true })).toBeVisible();
});

test('no input: the button’s place says why, and Try again opens it', async ({ page }) => {
  await start(page, 'NotAllowedError');
  const place = dock(page).getByRole('group', { name: 'Recording' });
  await expect(place).toContainText('The browser blocks the microphone.');
  await expect(record(page)).toHaveCount(0);
  await expect(view(page).getByRole('button', { name: 'Record rhythm guitar' })).toBeDisabled();
  await place.getByRole('button', { name: 'Try again' }).focus();
  await page.evaluate(() => ((window as any).mic = true));
  await page.keyboard.press('Enter');
  await expect(record(page)).toBeEnabled();
  await expect(record(page)).toBeFocused();
});

test('no input is there: Change input opens the recording window, and nothing leaves a small window', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  await start(page, 'NotFoundError');
  const change = dock(page).getByRole('button', { name: 'Change input' });
  await expect(change).toBeVisible();
  const box = (await change.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(1024);
  await change.click();
  await expect(page.getByRole('dialog', { name: 'Recording', exact: true })).toBeVisible();
});

test('a demo song says so, and Make a copy goes on in Tracks', async ({ page }) => {
  await songs.start(page);
  await expect.poll(() => app(page, '!!a.score && a.soundFontReady'), { timeout: 20_000 }).toBe(true);
  await page.getByRole('tab', { name: 'Tracks', exact: true }).click();
  await expect(dock(page)).toContainText('A demo song can’t hold takes.');
  await expect(view(page).getByRole('heading', { name: 'Record yourself over the song' })).toHaveCount(0);
  await dock(page).getByRole('button', { name: 'Make a copy' }).click();
  await expect.poll(() => app(page, '[a.current?.source, a.mode]')).toEqual(['imported', 'tracks']);
  await expect(dock(page)).not.toContainText('A demo song');
});

test('a song with nothing recorded says what goes here, and records from there', async ({ page }) => {
  await start(page);
  await expect(view(page).getByRole('heading', { name: 'Record yourself over the song' })).toBeVisible();
  await expect(view(page)).toContainText('or bring in a backing track');
  await view(page).getByRole('button', { name: 'Record rhythm guitar' }).click();
  await expect.poll(() => app(page, 'a.rec.takeMs > 500'), { timeout: 15_000 }).toBe(true);
  await page.keyboard.press('Shift+R');
  await expect.poll(() => status(page)).toBe('idle');
  await expect(view(page).getByRole('heading', { name: 'Record yourself over the song' })).toHaveCount(0);
  await expect(view(page).getByRole('button', { name: 'Add audio' })).toBeVisible();
});

test('from Tracks to Edit and Play: no error on the page, and the map’s playhead stays', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await start(page);
  await app(page, 'a.seekBar(2)');
  const head = () => page.evaluate(() => (document.querySelector('.transport .run') as HTMLElement).style.transform);
  await app(page, "a.setMode('play')");
  await expect.poll(head).toMatch(/translateX\([1-9]/);
  for (const mode of ['edit', 'play', 'edit']) {
    const before = await head();
    await app(page, "a.setMode('tracks')");
    await expect(page.locator('.bt')).toBeVisible();
    // By the keys: E asks for the track the first time, in a menu over the toolbar that goes.
    if (mode === 'edit') await page.keyboard.press('e');
    else await app(page, "a.setMode('play')");
    if (mode === 'edit' && !(await app(page, 'a.lastEditedTrack !== null'))) {
      await expect(page.getByRole('menu')).toBeVisible();
      await page.keyboard.press('Enter');
    }
    await expect(page.locator('.bt')).toHaveCount(0);
    await expect.poll(head).toBe(before);
  }
  expect(errors).toEqual([]);
});

test('a small window: the invitation of an empty song is all in sight, also beside the panel', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  await start(page);
  for (const panel of [false, true]) {
    await app(page, panel ? "a.openPanel('take')" : 'a.closePanel()');
    for (const name of [/^Record/, 'Import']) {
      const button = view(page).getByRole('button', { name }).last();
      await expect(button).toBeInViewport({ ratio: 1 });
      await button.click({ trial: true });
    }
  }
});

test('Record pressed again while the browser’s question has no answer says what it waits for', async ({ page }) => {
  await start(page);
  await app(page, "a.setMode('play')");
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () => new Promise(() => {});
  });
  await app(page, 'a.rec.setOpen(false)');
  await page.keyboard.press('Shift+R');
  await expect.poll(() => app(page, 'a.rec.opening')).toBe(true);
  await page.keyboard.press('Shift+R');
  await expect(page.locator('.toast')).toContainText('Waiting for the microphone. Answer the browser’s question about it');
});
