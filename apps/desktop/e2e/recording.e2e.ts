// Recording takes (docs/16) with a fake recorder backend: the browser build has no native capture,
// so this covers the panel, the recording run, placing the take and playing it instead of the synth.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');

/** Fake RecorderBackend: a 48 kHz input whose clock is performance.now() − 5000, stamps every 10 ms. */
function installFake() {
  const files = new Map<string, Uint8Array>();
  let beganHost = 0;
  const fake = {
    files,
    inputs: async () => [{ id: 'fake:in', name: 'Fake input', isDefault: true, channels: 2, sampleRate: 48000 }],
    open: async () => ({ id: 'fake:in', name: 'Fake input', sampleRate: 48000, channels: 2 }),
    close: async () => {},
    clockNow: async () => performance.now() - 5000,
    begin: async () => {
      beganHost = performance.now();
      return beganHost - 5000;
    },
    end: async () => {
      const ms = performance.now() - beganHost;
      const frames = Math.round(ms * 48);
      const samples = new Float32Array(frames);
      for (let i = 0; i < frames; i++) samples[i] = 0.3 * Math.sin(i / 20);
      const stamps: [number, number][] = [];
      for (let f = 0; f < frames; f += 480) stamps.push([f, beganHost - 5000 + f / 48]);
      return { info: { frames, sampleRate: 48000, overruns: 0, stamps, beganAtMs: beganHost - 5000 }, samples: samples.buffer };
    },
    onLevel: async () => () => {},
    onError: async () => () => {},
    read: async (song: string, file: string) => files.get(`${song}/${file}`) ?? null,
    write: async (song: string, file: string, bytes: Uint8Array) => void files.set(`${song}/${file}`, bytes.slice()),
    delete: async (song: string, file: string) => void files.delete(`${song}/${file}`),
    exportDir: async () => '/fake/export',
    exportDefaultFolder: async () => '/fake/Downloads/Fretline',
    pickExportFolder: async () => null,
    exportWrite: async (dir: string, name: string, bytes: Uint8Array) => {
      files.set(`export/${name}`, bytes.slice());
      return `${dir}/${name}`;
    },
    reveal: async () => {},
  };
  (window as any).__fretlineTestRecorder = fake;
}

const app = (page: Page) => page.evaluate(() => (window as any).fretline);

async function importSong(page: Page, spessa = false) {
  await page.addInitScript(installFake);
  await page.goto('/');
  if (spessa) {
    await page.evaluate(() => (window as any).fretline.updateSettings((s: any) => (s.audio.experimentalEngine = true)));
    await page.reload();
  }
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = 'Recording E2E';
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.library').getByRole('button', { name: 'Import' }).click();
  await (await chooser).setFiles({ name: 'rec.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(async () => await page.evaluate(() => (window as any).fretline.current?.title)).toBe('Recording E2E');
  await expect
    .poll(async () => page.evaluate(() => !!(window as any).fretline.score && (window as any).fretline.soundFontReady), { timeout: 20_000 })
    .toBe(true);
}

for (const engine of ['alphasynth', 'spessasynth'])
  test(`records a take, plays it instead of the synth, nudges and deletes it (${engine})`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await importSong(page, engine === 'spessasynth');
    void app;

    await page.keyboard.press('r');
    await expect(page.getByRole('complementary', { name: 'Record' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Record', exact: true }).last()).toBeEnabled();

    // Record about 2 s from bar 2.
    await page.evaluate(() => (window as any).fretline.seekBar(1));
    const fromMs = await page.evaluate(() => (window as any).fretline.timeline.bars[1].startMs);
    await page.keyboard.press('Shift+R');
    await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status)).toBe('recording');
    await page.waitForTimeout(2000);
    await page.keyboard.press('Shift+R');
    await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status), { timeout: 10_000 }).toBe('idle');

    const take = await page.evaluate(() => {
      const r = (window as any).fretline.rec;
      return { message: r.message, take: r.activeOf(r.armed), replaced: [...r.replaced], armed: r.armed };
    });
    expect(take.message).toContain('Take 1 saved');
    expect(take.take).not.toBeNull();
    // Recording starts a little before playback: the take begins between 1 s before the play position and it.
    expect(take.take.startMs).toBeGreaterThanOrEqual(fromMs - 1000 - 1);
    expect(take.take.startMs).toBeLessThan(fromMs);
    expect(take.replaced).toEqual([take.armed]);
    await expect(page.locator('.takes li')).toHaveCount(2);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });

    // The take plays when playback runs.
    await page.evaluate(() => (window as any).fretline.playPause());
    await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.player.tracks.length)).toBe(1);
    await page.waitForTimeout(500);
    await page.evaluate(() => (window as any).fretline.stop());

    // Nudge, then back to the synth, then delete.
    await page.getByRole('button', { name: 'Earlier' }).click();
    await expect
      .poll(async () => page.evaluate(() => (window as any).fretline.rec.activeOf((window as any).fretline.rec.armed).offsetMs))
      .toBe(-1);
    await page.getByText('Synth (no take)').click();
    await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.replaced.size)).toBe(0);
    await page.getByRole('button', { name: 'Delete Take 1' }).click();
    await expect(page.locator('.takes li')).toHaveCount(1);
    const stored = await page.evaluate(() => [...(window as any).__fretlineTestRecorder.files.keys()]);
    expect(stored.some((k: string) => k.endsWith('.wav'))).toBe(false);
    expect(errors).toEqual([]);
  });

test('at other speeds the synth plays', async ({ page }) => {
  await importSong(page);
  await page.keyboard.press('r');
  await page.keyboard.press('Shift+R');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status)).toBe('recording');
  await page.waitForTimeout(800);
  await page.keyboard.press('Shift+R');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.replaced.size), { timeout: 10_000 }).toBe(1);
  await page.evaluate(() => (window as any).fretline.setSpeed(0.8));
  expect(await page.evaluate(() => (window as any).fretline.rec.replaced.size)).toBe(0);
  await expect(page.getByText('Takes play at 100 % speed only')).toBeVisible();
});

test('the Record panel sits beside the score and hides while recording goes on', async ({ page }) => {
  await importSong(page);
  await page.keyboard.press('r');
  const panel = page.getByRole('complementary', { name: 'Record' });
  await expect(panel).toBeVisible();
  // Beside the score, not over it: the score's right edge stops at the panel's left edge.
  await expect
    .poll(async () => {
      const p = await panel.boundingBox();
      const m = await page.locator('main').boundingBox();
      return p && m ? m.x + m.width - p.x : 999;
    })
    .toBeLessThanOrEqual(1);
  await page.keyboard.press('Shift+R');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status)).toBe('recording');
  await panel.getByRole('button', { name: 'Hide' }).click();
  await expect(panel).toBeHidden();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as any).fretline.rec.status)).toBe('recording');
  // Shift+R still stops it with the panel hidden, and the take is saved.
  await page.keyboard.press('Shift+R');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status), { timeout: 10_000 }).toBe('idle');
  expect(await page.evaluate(() => (window as any).fretline.rec.message)).toContain('saved');
});

test('punch-in replaces the loop range in a new take', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await importSong(page);
  await page.keyboard.press('r');
  await page.keyboard.press('Shift+R');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status)).toBe('recording');
  await page.waitForTimeout(1500);
  await page.keyboard.press('Shift+R');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status), { timeout: 10_000 }).toBe('idle');

  await page.evaluate(() => (window as any).fretline.setLoop(1, 2));
  await page.getByLabel(/Punch in on the loop/).check();
  await page.locator('button.record').click();
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status)).toBe('recording');
  // Stops by itself a bar after the range.
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status), { timeout: 15_000 }).toBe('idle');
  const r = await page.evaluate(() => {
    const rec = (window as any).fretline.rec;
    const takes = rec.takesOf(rec.armed);
    return { message: rec.message, takes, active: rec.activeOf(rec.armed), loop: (window as any).fretline.loop };
  });
  expect(r.message).toContain('Take 2 saved: Take 1 with bars 2–3 replaced');
  expect(r.takes.length).toBe(2);
  expect(r.active.punch).toEqual({ from: 1, to: 2, base: r.takes[0].id });
  expect(r.active.offsetMs).toBe(r.takes[0].offsetMs);
  // The base was 1.5 s from bar 1; the punch runs to the end of bar 3, so the new take is longer.
  expect(r.active.durationMs).toBeGreaterThan(r.takes[0].durationMs);
  expect(r.loop).toMatchObject({ firstBar: 1, lastBar: 2 });
  expect(errors).toEqual([]);
});

for (const engine of ['alphasynth', 'spessasynth'])
  test(`exports each track and a mix, all the same length (${engine})`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await importSong(page, engine === 'spessasynth');
    await page.keyboard.press('r');
    await page.keyboard.press('Shift+R');
    await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status)).toBe('recording');
    await page.waitForTimeout(1000);
    await page.keyboard.press('Shift+R');
    await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.replaced.size), { timeout: 10_000 }).toBe(1);

    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Show folder' })).toBeVisible({ timeout: 60_000 });
    const files = await page.evaluate(() => {
      const out: Record<string, { channels: number; frames: number; rate: number; peak: number }> = {};
      for (const [k, b] of (window as any).__fretlineTestRecorder.files as Map<string, Uint8Array>) {
        if (!k.startsWith('export/')) continue;
        const v = new DataView(b.buffer, b.byteOffset);
        const ch = v.getUint16(22, true);
        let peak = 0;
        for (let p = 44; p + 2 < b.length; p += 3)
          peak = Math.max(peak, Math.abs(((b[p + 2]! << 24) | (b[p + 1]! << 16) | (b[p]! << 8)) >> 8));
        out[k.slice(7)] = { channels: ch, rate: v.getUint32(24, true), frames: v.getUint32(40, true) / (ch * 3), peak: peak / 8388608 };
      }
      return out;
    });
    const names = Object.keys(files).sort();
    const tracks = await page.evaluate(() => (window as any).fretline.mixer.length);
    expect(names.length).toBe(tracks + 1);
    expect(names).toContain('Mix.wav');
    const lengths = new Set(Object.values(files).map((f) => f.frames));
    expect(lengths.size).toBe(1);
    const tl = await page.evaluate(() => (window as any).fretline.timeline.totalMs);
    expect([...lengths][0]).toBe(Math.round((tl + 2000) * 48));
    expect(Object.values(files).every((f) => f.rate === 48000)).toBe(true);
    // The recorded track is a mono take; synth parts and the mix are stereo.
    expect(Object.values(files).filter((f) => f.channels === 1).length).toBe(1);
    expect(files['Mix.wav']!.channels).toBe(2);
    // Synth stems have sound in them.
    expect(Object.values(files).every((f) => f.peak > 0.01)).toBe(true);
    expect(errors).toEqual([]);
  });
