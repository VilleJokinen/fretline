// The ways a take can end (docs/16#ending-a-take), with a tone instead of a microphone: nothing that was played is dropped,
// and where nothing was, the message says so. What the session does by itself is in test/recording-ends.test.ts.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as songs from './songs.ts';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');
const NOTHING = 'Stopped before the first bar, so there is no take.';

const app = <T>(page: Page, code: string) => page.evaluate(`((a) => ${code})(window.fretline)`) as Promise<T>;
const status = (page: Page) => app<string>(page, 'a.rec.status');
const toast = (page: Page) => page.locator('.toast');
const takes = (page: Page) => app<{ startMs: number; durationMs: number }[]>(page, 'a.rec.takesOf(Math.max(0, a.rec.armed))');

/** One of the user's own songs, with a count-in, the playhead in its second bar. */
async function start(page: Page): Promise<void> {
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
  await songs.start(page);
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = 'Ends';
  await songs.importFile(page, { name: 'ends.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(() => app(page, "a.current?.title === 'Ends' && !!a.score && a.soundFontReady"), { timeout: 20_000 }).toBe(true);
  await app(page, 'a.settings.practice.countIn || a.toggleCountIn()');
  await app(page, 'a.seekBar(1)');
}
async function record(page: Page, until: 'count-in' | 'song'): Promise<void> {
  await page.keyboard.press('Shift+R');
  await expect.poll(() => status(page)).toBe('recording');
  const there = until === 'song' ? 'a.playing && !a.player.countingIn && a.rec.takeMs > 400' : 'a.playing && a.player.countingIn';
  await expect.poll(() => app(page, there), { timeout: 15_000, intervals: [30] }).toBe(true);
}

for (const place of ['Play', 'Tracks', 'Focus'] as const)
  test(`Esc never ends a take, and Home keeps it and goes to where it began (${place})`, async ({ page }) => {
    await start(page);
    if (place === 'Tracks') await app(page, "a.setMode('tracks')");
    if (place === 'Focus') await app(page, 'a.togglePracticeMode()');
    await record(page, 'count-in');
    await page.keyboard.press('Escape');
    await expect(toast(page)).toContainText('Still recording. Stop or Shift+R ends the take.');
    expect(await status(page)).toBe('recording');
    await expect.poll(() => app(page, '!a.player.countingIn && a.rec.takeMs > 400'), { timeout: 15_000 }).toBe(true);
    await page.keyboard.press('Escape');
    expect(await status(page)).toBe('recording');
    expect(await app(page, 'a.mode')).toBe(place === 'Tracks' ? 'tracks' : 'play');

    await page.keyboard.press('Home');
    await expect.poll(() => status(page)).toBe('idle');
    expect(await app(page, 'a.rec.message')).toContain('Take 1 saved');
    const [take] = await takes(page);
    const bar = await app<number>(page, 'a.timeline.bars[1].startMs');
    expect(take!.startMs).toBeGreaterThanOrEqual(bar - 1001);
    expect(take!.startMs + take!.durationMs).toBeGreaterThan(bar + 400);
    await expect.poll(() => app(page, 'Math.abs(a.player.tickPosition - a.timeline.bars[1].startTick) < 3')).toBe(true);

    // Nothing was played yet: it says so, and not that something failed.
    for (const key of ['Home', 'Shift+R']) {
      await record(page, 'count-in');
      await page.keyboard.press(key);
      await expect.poll(() => status(page)).toBe('idle');
      expect(await app(page, 'a.rec.message')).toBe(NOTHING);
      await expect.poll(() => app(page, 'a.playing')).toBe(false);
      await expect.poll(() => app(page, 'Math.abs(a.player.tickPosition - a.timeline.bars[1].startTick) < 3')).toBe(true);
    }
    expect(await takes(page)).toHaveLength(1);
  });

test('Esc closes the pop-up that is open over a take first', async ({ page }) => {
  await start(page);
  await record(page, 'song');
  await page.getByRole('button', { name: /^Speed,/ }).click();
  await expect(page.getByRole('dialog', { name: 'Speed' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Speed' })).toHaveCount(0);
  await expect(toast(page)).toHaveCount(0);
  expect(await status(page)).toBe('recording');
  await page.keyboard.press('Shift+R');
  await expect(toast(page)).toContainText('Take 1 saved');
});

test('Space in the very first moment stops it, before the player says that it plays', async ({ page }) => {
  await start(page);
  await page.evaluate(`((a) => {
    const playTake = a.playTake.bind(a);
    a.playTake = () => {
      a.playTake = playTake;
      playTake();
      window.early = a.rec.status === 'recording' && !a.playing;
      a.playPause();
    };
  })(window.fretline)`);
  await page.keyboard.press('Shift+R');
  await expect.poll(() => page.evaluate('window.early')).toBe(true);
  await expect.poll(() => status(page)).toBe('idle');
  expect(await app(page, 'a.rec.message')).toBe(NOTHING);
  await page.waitForTimeout(500);
  expect(await app(page, 'a.playing')).toBe(false);
  // And the next one is a take.
  await record(page, 'song');
  await page.keyboard.press('Space');
  await expect(toast(page)).toContainText('Take 1 saved');
});

for (const key of ['Space', 'Play'] as const)
  test(`${key} pressed while the take is starting: it starts, and the song plays`, async ({ page }) => {
    await start(page);
    await app(page, "a.setMode('tracks')");
    // Pressed in the very step in which the session says that it starts.
    await page.evaluate((key) => {
      const a = (window as any).fretline;
      const w = window as any;
      const capture = a.rec.backend.begin.bind(a.rec.backend);
      a.rec.backend.begin = (...args: unknown[]) => {
        w.asked = [a.rec.status, a.playing];
        if (key === 'Space')
          document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));
        else a.playPause();
        return capture(...args);
      };
    }, key);
    await record(page, 'song');
    expect(await page.evaluate(() => (window as any).asked)).toEqual(['starting', false]);
    await page.keyboard.press('Shift+R');
    await expect.poll(() => status(page)).toBe('idle');
    expect(await app(page, 'a.rec.message')).toContain('Take 1 saved');
  });

test('the sound falls asleep in the count-in: the take goes on', async ({ page }) => {
  await start(page);
  await record(page, 'count-in');
  await app(page, 'a.player.audioContext.suspend()');
  await expect.poll(() => app(page, '!a.player.countingIn && a.rec.takeMs > 400'), { timeout: 15_000 }).toBe(true);
  expect(await status(page)).toBe('recording');
  await page.keyboard.press('Shift+R');
  await expect.poll(() => status(page)).toBe('idle');
  expect(await app(page, 'a.rec.message')).toContain('Take 1 saved');
});

test('another song opened in the middle of a take: the take is in the song it was played on', async ({ page }) => {
  await start(page);
  await record(page, 'song');
  await app(page, "void a.openSong(a.entries.find((e) => e.source === 'builtin'))");
  await expect(toast(page)).toContainText(/Take 1 saved .* It is in Ends\./);
  await expect.poll(() => app(page, "a.current.source === 'builtin' && !!a.score")).toBe(true);
  // And its button goes there.
  await toast(page).getByRole('button', { name: 'Show in Tracks' }).click();
  await expect.poll(() => app(page, "a.current.title === 'Ends' && a.mode")).toBe('tracks');
  await expect.poll(async () => (await takes(page)).length).toBe(1);
});

test('Record pressed again while the browser asks for the microphone changes nothing', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const ask = navigator.mediaDevices.getUserMedia;
    navigator.mediaDevices.getUserMedia = async (c) => {
      await new Promise((r) => setTimeout(r, 1200));
      return ask(c);
    };
  });
  await page.keyboard.press('Shift+R');
  await page.waitForTimeout(150);
  await page.keyboard.press('Shift+R');
  await expect.poll(() => app(page, 'a.rec.takeMs > 400'), { timeout: 15_000 }).toBe(true);
  await expect(toast(page)).toHaveCount(0);
  await page.keyboard.press('Shift+R');
  await expect(toast(page)).toContainText('Take 1 saved');
});
