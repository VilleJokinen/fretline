// The browser build's own recorder (recording/webRecorder.ts): getUserMedia + AudioWorklet. The mic is
// replaced by a 110 Hz oscillator so the tuner has something to read; no fake recorder backend here.
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as songs from './songs.ts';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');

test('records a take from the browser microphone and the tuner reads the pitch', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 110;
      const gain = ctx.createGain();
      gain.gain.value = 0.3;
      const dest = ctx.createMediaStreamDestination();
      osc.connect(gain).connect(dest);
      osc.start();
      return dest.stream;
    };
  });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await songs.start(page);
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = 'Web recording E2E';
  await songs.importFile(page, { name: 'rec.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(() => page.evaluate(() => (window as any).fretline.current?.title)).toBe('Web recording E2E');
  await expect
    .poll(async () => page.evaluate(() => !!(window as any).fretline.score && (window as any).fretline.soundFontReady), { timeout: 20_000 })
    .toBe(true);

  await page.keyboard.press('r');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.input?.name ?? null)).not.toBeNull();
  // Tuner: ~110 Hz within a few cents.
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.tunerHz), { timeout: 10_000 }).toBeGreaterThan(109);
  expect(await page.evaluate(() => (window as any).fretline.rec.tunerHz)).toBeLessThan(111);

  await page.keyboard.press('Shift+R');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status)).toBe('recording');
  await page.waitForTimeout(2000);
  await page.keyboard.press('Shift+R');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status), { timeout: 10_000 }).toBe('idle');
  expect(await page.evaluate(() => (window as any).fretline.rec.message)).toContain('Take 1 saved');

  await page.evaluate(() => (window as any).fretline.updateSettings((s: any) => (s.display.transcription = true)));
  // Transcribe to tab runs Basic Pitch in WASM (downloads the runtime on first use).
  await page
    .getByRole('region', { name: 'Backing tracks' })
    .getByRole('button', { name: /^Take 1,/ })
    .click();
  await page.getByRole('button', { name: 'Transcribe to tab' }).click();
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.transcribing), { timeout: 60_000 }).toBeNull();
  const t = await page.evaluate(() => (window as any).fretline.rec.transcription);
  expect(t, await page.evaluate(() => (window as any).fretline.rec.message)).not.toBeNull();
  console.log('transcription preview:', JSON.stringify(t.counts));

  // Takes survive a reload (IndexedDB).
  await songs.reload(page);
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.current?.title)).toBe('Web recording E2E');
  await expect
    .poll(async () =>
      page.evaluate(() => (window as any).fretline.rec.takes.tracks && Object.keys((window as any).fretline.rec.takes.tracks).length),
    )
    .toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
