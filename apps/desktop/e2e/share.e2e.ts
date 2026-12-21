// Song bundles (docs/09#song-bundles): share a song with its takes as one .fretline file and
// import it back as a new song. The browser build downloads the bundle; the takes live in a fake
// recorder backend, as in recording.e2e.ts.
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

const app = (page: Page, fn: string) => page.evaluate(`(() => { const a = window.fretline; return ${fn}; })()`);

async function songWithTake(page: Page) {
  await page.addInitScript(installFake);
  await page.goto('/');
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = 'Share E2E';
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.library').getByRole('button', { name: 'Import', exact: true }).click();
  await (await chooser).setFiles({ name: 'share.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(() => app(page, 'a.current?.title')).toBe('Share E2E');
  await expect.poll(() => app(page, '!!a.score && a.soundFontReady'), { timeout: 20_000 }).toBe(true);
  await page.keyboard.press('r');
  await page.keyboard.press('Shift+R');
  await expect.poll(() => app(page, 'a.rec.status')).toBe('recording');
  await page.waitForTimeout(1000);
  await page.keyboard.press('Shift+R');
  await expect.poll(() => app(page, 'a.rec.status'), { timeout: 10_000 }).toBe('idle');
  // Nudge it so the offset has to travel too.
  await page.getByRole('region', { name: 'Backing tracks' }).getByRole('button', { name: 'Take 1', exact: true }).click();
  await page.getByLabel('Take Take 1', { exact: true }).getByRole('button', { name: 'Earlier' }).click();
  await expect.poll(() => app(page, 'a.rec.activeOf(a.rec.armed).offsetMs')).toBe(-1);
  const id = (await app(page, 'a.current.id')) as string;
  // The offset is saved to takes.json, not just shown.
  const stored = `Object.values(JSON.parse(new TextDecoder().decode(window.__fretlineTestRecorder.files.get('${id}/takes.json'))).tracks)[0].takes[0].offsetMs`;
  await expect.poll(() => app(page, stored)).toBe(-1);
  return id;
}

async function share(page: Page, includeTakes: boolean): Promise<Buffer> {
  await page.locator('.library li', { hasText: 'Share E2E' }).first().hover();
  await page.getByRole('button', { name: 'Share Share E2E' }).first().click();
  const dialog = page.getByRole('dialog', { name: /Share/ });
  // The active take is ticked by default; "None" leaves it out.
  const box = dialog.getByRole('checkbox');
  await expect(box).toBeChecked();
  await expect(dialog).toContainText('1 of 1 takes');
  if (!includeTakes) {
    await dialog.getByRole('button', { name: 'None' }).click();
    await expect(box).not.toBeChecked();
  }
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Share', exact: true }).click();
  const d = await download;
  expect(d.suggestedFilename()).toBe('Share E2E.fretline');
  await expect(dialog).toBeHidden();
  return readFileSync(await d.path());
}

test('shares a song with its take and imports it back as a new song', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const firstId = await songWithTake(page);
  const original = await app(
    page,
    `JSON.parse(new TextDecoder().decode(window.__fretlineTestRecorder.files.get('${firstId}/takes.json')))`,
  );

  const bundle = await share(page, true);
  expect(bundle.subarray(0, 2).toString()).toBe('PK');
  expect(bundle.includes('recordings/takes.json')).toBe(true);
  await expect(page.locator('.toast')).toContainText('Shared Share E2E with 1 take');

  const chooser = page.waitForEvent('filechooser');
  await page.locator('.library').getByRole('button', { name: 'Import', exact: true }).click();
  await (await chooser).setFiles({ name: 'Share E2E.fretline', mimeType: 'application/zip', buffer: bundle });
  await expect.poll(() => app(page, 'a.current?.id')).not.toBe(firstId);
  await expect(page.locator('.toast')).toContainText('Imported Share E2E with 1 take');
  const newId = (await app(page, 'a.current.id')) as string;
  expect(await app(page, 'a.current.title')).toBe('Share E2E');
  const copied = await app(page, `JSON.parse(new TextDecoder().decode(window.__fretlineTestRecorder.files.get('${newId}/takes.json')))`);
  expect(copied).toEqual(original);
  const wav = (original as any).tracks[Object.keys((original as any).tracks)[0]!].takes[0].file;
  expect(await app(page, `window.__fretlineTestRecorder.files.get('${newId}/${wav}')?.length`)).toBe(
    await app(page, `window.__fretlineTestRecorder.files.get('${firstId}/${wav}').length`),
  );
  // The imported song opens with the take active, ready to play instead of the synth.
  await expect.poll(() => app(page, 'a.rec.activeOf(a.rec.armed)?.offsetMs')).toBe(-1);
  expect(errors).toEqual([]);
});

test('shares without takes when the box is unchecked; rejects a damaged bundle', async ({ page }) => {
  await songWithTake(page);
  const bundle = await share(page, false);
  expect(bundle.includes('recordings/')).toBe(false);
  await expect(page.locator('.toast')).toContainText('without takes');

  const chooser = page.waitForEvent('filechooser');
  await page.locator('.library').getByRole('button', { name: 'Import', exact: true }).click();
  await (await chooser).setFiles({ name: 'broken.fretline', mimeType: 'application/zip', buffer: bundle.subarray(0, bundle.length - 40) });
  await expect(page.locator('.toast')).toContainText("Can't import broken.fretline");
});
