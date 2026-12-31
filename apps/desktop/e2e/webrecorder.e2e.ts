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
  // Write it as tab runs Basic Pitch in WASM (downloads the runtime on first use).
  await page
    .getByRole('region', { name: 'Backing tracks' })
    .getByRole('button', { name: /^Take 1,/ })
    .click();
  await page.getByRole('button', { name: 'Write it as tab' }).click();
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

test('the microphone is off when Tracks is left, however late the browser gets its answers', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as any;
    w.asked = [];
    w.streams = [];
    navigator.mediaDevices.getUserMedia = async () => {
      await new Promise<void>((done) => w.asked.push(done));
      const stream = new AudioContext().createMediaStreamDestination().stream;
      w.streams.push(stream);
      return stream;
    };
  });
  await songs.start(page);
  const run = <T>(js: string) => page.evaluate(js) as Promise<T>;
  const asked = (n: number) => expect.poll(() => run('asked.length')).toBe(n);
  const live = () => run<number>('streams.filter((s) => s.getTracks().some((t) => t.readyState === "live")).length');
  // Asked, left, and back: it asks once more. The first answer comes last.
  await run('void fretline.rec.setOpen(true)');
  await asked(1);
  await run('void fretline.rec.setOpen(false)');
  await run('void fretline.rec.setOpen(true)');
  await asked(2);
  await run('asked[1]()');
  await expect.poll(() => run('!!fretline.rec.input')).toBe(true);
  await run('asked[0]()');
  await expect.poll(() => run('streams.length')).toBe(2);
  await expect.poll(live).toBe(1);
  expect(await run('[!!fretline.rec.input, fretline.rec.inputError]')).toEqual([true, null]);
  await run('fretline.rec.setOpen(false)');
  await expect.poll(live).toBe(0);
  // Left for good before the answer.
  await run('void fretline.rec.setOpen(true)');
  await asked(3);
  await run('void fretline.rec.setOpen(false)');
  await run('asked[2]()');
  await expect.poll(() => run('streams.length')).toBe(3);
  await expect.poll(live).toBe(0);
  expect(await run('fretline.rec.input')).toBeNull();
  // The sound never starts: the microphone goes off all the same, when the answer comes after Tracks was left and before it.
  await run('void (AudioContext.prototype.resume = () => new Promise(() => {}))');
  await run('void fretline.rec.setOpen(true)');
  await asked(4);
  await run('void fretline.rec.setOpen(false)');
  await run('asked[3]()');
  await expect.poll(() => run('streams.length')).toBe(4);
  await expect.poll(live).toBe(0);
  await run('void fretline.rec.setOpen(true)');
  await asked(5);
  await run('asked[4]()');
  await expect.poll(live).toBe(1);
  await run('void fretline.rec.setOpen(false)');
  await expect.poll(live).toBe(0);
});

test('Record, and then Home or another song before the browser gets its answer: no take begins there, and the microphone goes off', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const w = window as any;
    w.asked = [];
    w.streams = [];
    navigator.mediaDevices.getUserMedia = async () => {
      await new Promise<void>((done) => w.asked.push(done));
      const stream = new AudioContext().createMediaStreamDestination().stream;
      w.streams.push(stream);
      return stream;
    };
  });
  await songs.start(page);
  const run = <T>(js: string) => page.evaluate(js) as Promise<T>;
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  for (const title of ['First', 'Second']) {
    song.meta.title = title;
    await songs.importFile(page, { name: 'rec.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
    await expect.poll(() => run('fretline.current?.title')).toBe(title);
  }
  await expect.poll(() => run('!!fretline.score && fretline.soundFontReady'), { timeout: 20_000 }).toBe(true);
  /** What the recorder did since Record was pressed. */
  await run(`{
    const { rec } = fretline, start = rec.start.bind(rec);
    window.started = 0;
    rec.start = () => (window.started++, start());
  }`);
  const nothing = async (answers: number) => {
    await run(`asked[${answers - 1}]()`);
    await expect.poll(() => run('streams.length')).toBe(answers);
    await expect.poll(() => run('streams.filter((s) => s.getTracks().some((t) => t.readyState === "live")).length')).toBe(0);
    expect(await run('[started, fretline.rec.status, fretline.rec.input, fretline.rec.open]')).toEqual([0, 'idle', null, false]);
  };
  await page.keyboard.press('Shift+R');
  await expect.poll(() => run('asked.length')).toBe(1);
  await page.keyboard.press('Control+b');
  await expect.poll(() => run('fretline.place')).not.toBe('song');
  await nothing(1);

  await run('fretline.showSong()');
  await page.keyboard.press('Shift+R');
  await expect.poll(() => run('asked.length')).toBe(2);
  await run('fretline.open(fretline.entries.find((s) => s.title === "First"))');
  await expect.poll(() => run('[fretline.current.title, !!fretline.score]')).toEqual(['First', true]);
  await nothing(2);

  // There it is pressed again, and stays: the take begins.
  await page.keyboard.press('Shift+R');
  await expect.poll(() => run('asked.length')).toBe(3);
  await run('asked[2]()');
  await expect.poll(() => run('fretline.rec.status'), { timeout: 10_000 }).toBe('recording');
  await run('fretline.rec.finish()');
});
