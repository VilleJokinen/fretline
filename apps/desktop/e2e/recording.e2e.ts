// Recording takes (docs/16) with a fake recorder backend: the browser build has no native capture,
// so this covers the Tracks view's recording controls, the recording run, placing the take and playing it instead of the synth.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openSettings, toPlay } from './modes.ts';
import * as songs from './songs.ts';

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
      const clicks: { when: number; ctx: BaseAudioContext }[] = (window as any).__clicks ?? [];
      clearInterval((window as any).__heardTimer);
      (window as any).__heardTimer = 0;
      if (clicks.length) {
        // Calibration: the clicks come back `__fakeLatencyMs` after they are heard. "Heard" uses the
        // app's own mapping (the median of getOutputTimestamp() samples, see outputMap in timing.ts),
        // sampled while the clicks played. A single performance.now() − currentTime reading at this
        // point wanders over ~10 ms in headless Chromium, which made two calibrations differ by more
        // than the latency change being measured.
        const lat = (window as any).__fakeLatencyMs ?? 0;
        const heard: number[] = ((window as any).__heard ?? []).slice().sort((x: number, y: number) => x - y);
        const hostMinusCtx = heard.length ? heard[heard.length >> 1]! : performance.now() - clicks[0]!.ctx.currentTime * 1000;
        for (const c of clicks) {
          const at = Math.round((c.when * 1000 + hostMinusCtx + lat - beganHost) * 48);
          for (let j = 0; j < 240; j++)
            if (at + j >= 0 && at + j < frames)
              samples[at + j] = 0.5 * Math.sin((2 * Math.PI * 1000 * j) / 48000) * (0.5 - 0.5 * Math.cos((2 * Math.PI * j) / 239));
        }
        (window as any).__clicks = [];
        (window as any).__heard = [];
      } else {
        for (let i = 0; i < frames; i++) samples[i] = 0.3 * Math.sin(i / 20);
      }
      const stamps: [number, number][] = [];
      for (let f = 0; f < frames; f += 480) stamps.push([f, beganHost - 5000 + f / 48]);
      return { info: { frames, sampleRate: 48000, overruns: 0, stamps, beganAtMs: beganHost - 5000 }, samples: samples.buffer };
    },
    onLevel: async (fn: (l: unknown) => void) => {
      (window as any).__emitLevel = fn;
      return () => {};
    },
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
    // Model stand-in: an A2 quarter note every 0.5 s.
    activations: async (audio: Float32Array) => {
      const frames = Math.floor(audio.length / 256);
      const note = new Float32Array(frames * 88);
      const onset = new Float32Array(frames * 88);
      for (let s = 20; s + 30 < frames; s += 43) {
        for (let f = s; f < s + 30; f++) note[f * 88 + 24] = 0.8;
        onset[s * 88 + 24] = 0.9;
      }
      return { frames, note, onset };
    },
  };
  (window as any).__fretlineTestRecorder = fake;
  // Log the clicks the calibration schedules (short buffer sources) so the fake can hear them.
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, when?: number, ...rest: number[]) {
    if (this.buffer && this.buffer.duration < 0.02) {
      const w = window as any;
      (w.__clicks ??= []).push({ when: when ?? 0, ctx: this.context });
      // Sample how context time maps to heard host time until the recording ends, as the app does: over a
      // shorter stretch, a step in the output clock (an underrun under load) leaves the two 20 ms apart.
      if (!w.__heardTimer) {
        const ctx = this.context as AudioContext;
        w.__heard = [];
        w.__heardTimer = setInterval(() => {
          const ts = ctx.getOutputTimestamp?.();
          if (ts?.contextTime && ts.performanceTime) w.__heard.push(ts.performanceTime - ts.contextTime * 1000);
        }, 100);
      }
    }
    return start.call(this, when, ...rest);
  } as typeof start;
}

const app = (page: Page) => page.evaluate(() => (window as any).fretline);

// R opens Tracks. A take's controls are in the side panel once you click the take, and the input's are in the recording
// window, which the card at the bottom of the panel opens.
const view = (page: Page) => page.getByRole('region', { name: 'Backing tracks' });
/** The main button of the dock in Tracks. */
const record = (page: Page) => page.locator('.transport').getByRole('button', { name: 'Record rhythm guitar' });
const toolbar = (page: Page) => page.getByRole('toolbar', { name: 'Tracks' });
const openInput = (page: Page, way = 'Change') =>
  page.getByRole('region', { name: 'Input', exact: true }).getByRole('button', { name: way }).click();
const recording = (page: Page) => page.getByRole('dialog', { name: 'Recording', exact: true });
const selectTake = (page: Page, name: string) =>
  view(page)
    .getByRole('button', { name: new RegExp(`^${name},`) })
    .click();
/** ⋯ in the head of the track's lane. */
async function useSynth(page: Page, track: number) {
  const name = await page.evaluate((i) => (window as any).fretline.mixer[i].name as string, track);
  await view(page)
    .getByRole('button', { name: `More for ${name}` })
    .click();
  await page.getByRole('dialog', { name }).getByRole('button', { name: 'Use the synth part' }).click();
  await page.keyboard.press('Escape');
}
const inspector = (page: Page, name: string) => page.getByRole('complementary', { name, exact: true });
const takeCount = (page: Page) => page.evaluate(() => (window as any).fretline.rec.takesOf((window as any).fretline.rec.armed).length);

async function importSong(page: Page, spessa = false) {
  await page.addInitScript(installFake);
  await songs.start(page);
  if (spessa) {
    await page.evaluate(() => (window as any).fretline.updateSettings((s: any) => (s.audio.experimentalEngine = true)));
    await songs.reload(page);
  }
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = 'Recording E2E';
  await songs.importFile(page, { name: 'rec.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(async () => await page.evaluate(() => (window as any).fretline.current?.title)).toBe('Recording E2E');
  await expect
    .poll(async () => page.evaluate(() => !!(window as any).fretline.score && (window as any).fretline.soundFontReady), { timeout: 20_000 })
    .toBe(true);
}

test('Record works on a song whose tracks came after Tracks was opened', async ({ page }) => {
  await importSong(page);
  // Another song, and back: Tracks opens while the song is being read, before it has any tracks.
  await page.evaluate(async () => {
    const a = (window as any).fretline;
    const song = a.current;
    await a.open(a.entries.find((e: any) => e.source === 'builtin'));
    while (!a.score) await new Promise((r) => setTimeout(r, 10));
    const load = a.player.loadTex.bind(a.player);
    a.player.loadTex = (...args: unknown[]) => {
      a.setMode('tracks');
      load(...args);
    };
    await a.open(song);
    delete a.player.loadTex;
  });
  await expect.poll(async () => page.evaluate(() => !!(window as any).fretline.score)).toBe(true);
  await expect(record(page)).toBeEnabled();
  await page.keyboard.press('Shift+R');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status)).toBe('recording');
  await page.waitForTimeout(1000);
  await page.keyboard.press('Shift+R');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.message)).toContain('Take 1 saved');
});

for (const engine of ['alphasynth', 'spessasynth'])
  test(`records a take, plays it instead of the synth, nudges and deletes it (${engine})`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await importSong(page, engine === 'spessasynth');
    void app;

    await page.keyboard.press('r');
    await expect(view(page)).toBeVisible();
    await expect(record(page)).toBeEnabled();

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
    await expect.poll(() => takeCount(page)).toBe(1);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });

    // The take plays when playback runs.
    await page.evaluate(() => (window as any).fretline.playPause());
    await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.player.tracks.length)).toBe(1);
    await page.waitForTimeout(500);
    await page.evaluate(() => (window as any).fretline.stop());

    // Nudge, then back to the synth, then delete.
    await selectTake(page, 'Take 1');
    await inspector(page, 'Take 1').getByRole('button', { name: 'Earlier' }).click();
    await expect
      .poll(async () => page.evaluate(() => (window as any).fretline.rec.activeOf((window as any).fretline.rec.armed).offsetMs))
      .toBe(-1);
    await useSynth(page, take.armed);
    await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.replaced.size)).toBe(0);
    const wavs = () =>
      page.evaluate(() => [...(window as any).__fretlineTestRecorder.files.keys()].filter((k) => (k as string).endsWith('.wav')).length);
    await inspector(page, 'Take 1').getByRole('button', { name: 'Delete take' }).click();
    await expect.poll(() => takeCount(page)).toBe(0);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect.poll(() => takeCount(page)).toBe(1);
    expect(await wavs()).toBe(1);
    // The audio goes only once the Undo toast has expired.
    await selectTake(page, 'Take 1');
    await inspector(page, 'Take 1').getByRole('button', { name: 'Delete take' }).click();
    await expect.poll(() => takeCount(page)).toBe(0);
    expect(await wavs()).toBe(1);
    await expect.poll(wavs, { timeout: 12_000 }).toBe(0);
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
  await selectTake(page, 'Take 1');
  await expect(page.getByText('Takes play at 100 % speed only')).toBeVisible();
});

test('recording from Play turns Record into Stop, and stays in Play (docs/27 M3)', async ({ page }) => {
  await importSong(page);
  const record = page.locator('.transport').getByRole('button', { name: 'Record', exact: true });
  await record.focus();
  await page.keyboard.press('Enter');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status)).toBe('recording');
  expect(await page.evaluate(() => (window as any).fretline.mode)).toBe('play');
  const strip = page.getByRole('group', { name: 'Recording' });
  const stop = strip.getByRole('button', { name: 'Stop' });
  // The keyboard goes along with the button.
  await expect(stop).toBeFocused();
  await expect(page.getByRole('group', { name: 'Position' })).toContainText(/Recording \w/);
  await expect(page.locator('.transport').getByRole('button', { name: /^(Record|Mix|Progress|Trainer|Mute me)/ })).toHaveCount(0);
  await expect(view(page)).toHaveCount(0);
  await expect(stop).toHaveText('Stop, 0:01');
  // The take goes straight on, so a loop that is on says that it waits.
  await page.evaluate(() => (window as any).fretline.setLoop(1, 2, true));
  await expect(page.locator('button.loop')).toContainText('Waits while recording');
  // Only Stop is red.
  const red = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.color = 'var(--record)';
    const record = getComputedStyle(probe).color;
    probe.remove();
    return [...document.querySelectorAll('body *')]
      .filter((e) => e.checkVisibility() && [getComputedStyle(e).backgroundColor, getComputedStyle(e).color].includes(record))
      .map((e) => e.textContent!.slice(0, 5));
  });
  expect(red).toEqual(['Stop,']);
  // A message (the offer of better sounds, say) stays clear of the dock: a real click reaches Stop.
  await page.evaluate(() => (window as any).fretline.notify('A long message. '.repeat(6), { label: 'Download', run: () => {} }));
  await expect(page.locator('.toast')).toBeVisible();
  const wide = page.viewportSize()!;
  await page.setViewportSize({ width: 800, height: 700 });
  expect((await page.locator('.toast').boundingBox())!.height).toBeLessThan(120);
  await page.setViewportSize(wide);
  await stop.click();
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status), { timeout: 10_000 }).toBe('idle');
  await expect(strip).toHaveCount(0);
  await expect(record).toBeFocused();
  expect(await page.evaluate(() => (window as any).fretline.rec.message)).toContain('saved');
  expect(await page.evaluate(() => (window as any).fretline.mode)).toBe('play');
  // What to do with it: the take is in Tracks.
  await page.locator('.toast').getByRole('button', { name: 'Show in Tracks' }).click();
  await expect(view(page)).toBeVisible();
  await selectTake(page, 'Take 1');
  // Recording again clears the message above the tracks: the take's panel stays above the transport.
  await page.keyboard.press('Shift+R');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status)).toBe('recording');
  const panel = await inspector(page, 'Take 1').boundingBox();
  const bar = await page.locator('.play').boundingBox();
  expect(panel!.y + panel!.height).toBeLessThan(bar!.y);
});

test('a take that ends by itself in Play says what became of it: a lost input, a jump', async ({ page }) => {
  await importSong(page);
  const start = async () => {
    await page.keyboard.press('Shift+R');
    await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status)).toBe('recording');
    await page.waitForTimeout(900);
  };
  await start();
  await page.evaluate(() => (window as any).fretline.rec.onFault({ kind: 'deviceLost', message: 'gone', atMs: 0 }));
  await expect(page.locator('.toast')).toContainText(/was disconnected, so the recording stopped there\. Take 1 saved/);
  await page.evaluate(() => (window as any).fretline.dismissToast());
  await start();
  await page.keyboard.press('Space');
  await expect(page.locator('.toast')).toContainText('Take 2 saved');
  await expect(page.locator('.toast').getByRole('button', { name: 'Show in Tracks' })).toBeVisible();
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
  await openInput(page);
  await page.getByLabel('Record only the loop, bars 2–3').check();
  await page.keyboard.press('Escape');
  await record(page).click();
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

    await toolbar(page).getByRole('button', { name: 'Export mix' }).click();
    await recording(page).locator('button.primary').click();
    await expect(recording(page).getByRole('button', { name: 'Show folder' })).toBeVisible({ timeout: 60_000 });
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

test('calibration measures the input latency, sets the default offset and asks before replacing a different one', async ({ page }) => {
  // Four calibrations of about 6 s each.
  test.setTimeout(60_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await importSong(page);
  // Start the audio output once so the player has a context.
  await page.evaluate(() => (window as any).fretline.playPause());
  await page.waitForTimeout(500);
  await page.evaluate(() => (window as any).fretline.stop());
  await page.keyboard.press('r');
  await openInput(page, 'Test timing');
  const calibrate = recording(page).getByRole('button', { name: 'Test timing' });
  await expect(calibrate).toBeEnabled();

  const run = async (latency: number) => {
    await page.evaluate((l) => ((window as any).__fakeLatencyMs = l), latency);
    await calibrate.click();
    await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.calibrating), { timeout: 15_000 }).toBe(false);
    return page.evaluate(() => {
      const r = (window as any).fretline.rec;
      return { cal: r.calibration, pending: r.pendingCalibration, message: r.message, def: r.defaultOffset };
    });
  };
  const a = await run(20);
  expect(a.cal.used).toBe(10);
  // The fake hears the clicks 20 ms late on the app's own clock mapping, so that is what it measures.
  expect(Math.abs(a.cal.offsetMs + 20)).toBeLessThanOrEqual(2);
  expect(a.cal.spreadMs).toBeLessThan(1);
  expect(a.pending).toBeNull();
  expect(a.def).toBe(a.cal.offsetMs);
  expect(a.message).toContain('Offset set to');

  // 25 ms more latency: more than 3 ms from the stored offset, so it asks.
  const b = await run(45);
  expect(b.pending).not.toBeNull();
  expect(Math.abs(b.cal.offsetMs - a.cal.offsetMs + 25)).toBeLessThanOrEqual(2);
  expect(b.def).toBe(a.cal.offsetMs);
  await page.getByRole('button', { name: /^Keep/ }).click();
  expect(await page.evaluate(() => (window as any).fretline.rec.defaultOffset)).toBe(a.cal.offsetMs);
  const c = await run(45);
  await page.getByRole('button', { name: /^Use/ }).click();
  expect(await page.evaluate(() => (window as any).fretline.rec.defaultOffset)).toBe(c.cal.offsetMs);

  // A new take starts with the calibrated offset, and the take's own timing still overrides it.
  await recording(page).getByRole('button', { name: 'Close' }).click();
  await page.keyboard.press('Shift+R');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status)).toBe('recording');
  await page.waitForTimeout(800);
  await page.keyboard.press('Shift+R');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status), { timeout: 10_000 }).toBe('idle');
  const off = () =>
    page.evaluate(() => {
      const r = (window as any).fretline.rec;
      return r.activeOf(r.armed).offsetMs;
    });
  expect(await off()).toBe(c.cal.offsetMs);
  await selectTake(page, 'Take 1');
  await inspector(page, 'Take 1').getByRole('button', { name: 'Later' }).click();
  // Offsets are kept to 0.1 ms (setOffset in takes.ts): −2.7 + 1 is −1.7, not −1.7000000000000002.
  await expect.poll(off).toBe(Math.round((c.cal.offsetMs + 1) * 10) / 10);

  // No clicks reaching the input: it says so and changes nothing.
  await page.evaluate(() => {
    (window as any).__fretlineTestRecorder.end = async () => ({
      info: { frames: 0, sampleRate: 48000, overruns: 0, stamps: [], beganAtMs: 0 },
      samples: new ArrayBuffer(48000 * 4 * 6),
    });
  });
  await openInput(page, 'Test timing');
  await calibrate.click();
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.calibrating), { timeout: 15_000 }).toBe(false);
  expect(await page.evaluate(() => (window as any).fretline.rec.message)).toContain('heard nothing');
  expect(await page.evaluate(() => (window as any).fretline.rec.defaultOffset)).toBe(c.cal.offsetMs);
  expect(errors).toEqual([]);
});

test('Line up with the tab moves a late take onto the grid, and Undo puts it back', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await importSong(page);
  await page.keyboard.press('r');
  await page.evaluate(() => (window as any).fretline.seekBar(1));
  await page.keyboard.press('Shift+R');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status)).toBe('recording');
  await page.waitForTimeout(2500);
  await page.keyboard.press('Shift+R');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status), { timeout: 10_000 }).toBe('idle');

  // Swap the take's audio for plucks 40 ms behind the tab's notes.
  const before = await page.evaluate(() => {
    const f = (window as any).fretline;
    const rec = f.rec;
    const take = rec.activeOf(rec.armed);
    const msAt = (tick: number) => {
      const b = f.timeline.bars.find((x: any) => tick >= x.startTick && tick < x.endTick) ?? f.timeline.bars.at(-1);
      return b.startMs + ((tick - b.startTick) * 60000) / (b.tempo * 960);
    };
    const notes: number[] = f.player.noteStartTicks(rec.armed).map(msAt);
    const samples = new Float32Array(Math.round(take.durationMs * 48));
    for (const ms of notes) {
      const at = Math.round((ms + 40 - take.startMs - take.offsetMs) * 48);
      for (let j = 0; j < 9600; j++) {
        const i = at + j;
        if (i < 0 || i >= samples.length) continue;
        const env = Math.min(1, j / 48) * Math.exp(-j / 4800);
        samples[i]! += 0.3 * env * (Math.sin((2 * Math.PI * 110 * j) / 48000) + 0.5 * Math.sin((2 * Math.PI * 220 * j) / 48000));
      }
    }
    rec.audio.set(take.id, samples);
    return take.offsetMs;
  });

  await selectTake(page, 'Take 1');
  await page.getByRole('button', { name: 'Line up with the tab' }).click();
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.message)).toContain('Lined up Take 1 with the tab');
  if (process.env.SHOT_ALIGN) await page.screenshot({ path: process.env.SHOT_ALIGN });
  const after = await page.evaluate(() => (window as any).fretline.rec.activeOf((window as any).fretline.rec.armed).offsetMs);
  expect(Math.abs(after - (before - 40))).toBeLessThan(3);

  await page.getByRole('button', { name: 'Undo lining up' }).click();
  await expect
    .poll(async () => page.evaluate(() => (window as any).fretline.rec.activeOf((window as any).fretline.rec.armed).offsetMs))
    .toBe(before);
  expect(errors).toEqual([]);
});

test('the tuner reads the input pitch against the armed track tuning', async ({ page }) => {
  await importSong(page);
  await page.keyboard.press('r');
  await openInput(page, 'Tune');
  const tuner = page.getByTestId('tuner');
  await expect(tuner).toContainText('play one open string');
  // The fixture is in Drop C#: its low string is C#2 (69.3 Hz). Play it 8 cents flat.
  const hz = 69.296 * 2 ** (-8 / 1200);
  for (let i = 0; i < 4; i++)
    await page.evaluate((hz) => (window as any).__emitLevel({ peak: 0.3, rms: 0.1, pitch: { hz, clarity: 0.97 } }), hz);
  await expect(tuner).toContainText('C#2');
  await expect(tuner).toContainText('−8 ¢');
  await expect(tuner).toContainText('string 6');
  await expect(tuner.getByRole('meter', { name: 'Tuning' })).toHaveAttribute('aria-valuenow', '-8');
  // In tune.
  await page.evaluate(() => (window as any).__emitLevel({ peak: 0.3, rms: 0.1, pitch: { hz: 69.296, clarity: 0.97 } }));
  for (let i = 0; i < 4; i++)
    await page.evaluate(() => (window as any).__emitLevel({ peak: 0.3, rms: 0.1, pitch: { hz: 69.3, clarity: 0.97 } }));
  await expect(tuner).toHaveClass(/ok/);
  if (process.env.SHOT) await recording(page).screenshot({ path: process.env.SHOT });
});

test('per-input meters, the clip light and Test your input find the input the guitar is on', async ({ page }) => {
  await importSong(page);
  await page.keyboard.press('r');
  await openInput(page);
  const dialog = recording(page);
  // The fake is a 2-in interface; the guitar is on input 2 and the take mixes both.
  await expect(dialog.getByRole('combobox').nth(1)).toHaveValue('mix');
  await page.evaluate(() => (window as any).__emitLevel({ peak: 0.5, rms: 0.1, channels: [0.001, 0.99] }));
  await expect(dialog.getByRole('button', { name: 'CLIP: the input clipped, click to clear' })).toBeVisible();
  await dialog.getByRole('button', { name: 'CLIP: the input clipped, click to clear' }).click();
  await expect(dialog.getByRole('button', { name: 'CLIP light, off' })).toBeVisible();
  await expect(dialog.getByRole('group', { name: 'Level of each input' }).getByRole('button')).toHaveCount(2);

  await dialog.getByRole('button', { name: 'Test your input' }).click();
  await expect(dialog).toContainText('Don’t play');
  // Quiet for the first step, then loud on input 2 only.
  await page.evaluate(() => {
    const w = window as any;
    const t0 = performance.now();
    w.__testTimer = setInterval(() => {
      const playing = performance.now() - t0 > 2100;
      w.__emitLevel(
        playing ? { peak: 0.2, rms: 0.05, channels: [0.0005, 0.4] } : { peak: 0.0004, rms: 0.0001, channels: [0.0004, 0.0004] },
      );
    }, 50);
  });
  await expect(dialog).toContainText('Play hard now', { timeout: 4000 });
  const result = dialog.getByTestId('input-test-result');
  await expect(result).toContainText('Your guitar is on input 2', { timeout: 8000 });
  await page.evaluate(() => clearInterval((window as any).__testTimer));
  await dialog.getByRole('button', { name: 'Use input 2' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).fretline.settings.recording.channel)).toBe(2);
  await expect(dialog.getByRole('combobox').nth(1)).toHaveValue('2');
});

test('Write it as tab is hidden until the experimental setting is on', async ({ page }) => {
  await importSong(page);
  await page.keyboard.press('r');
  await page.evaluate(() => (window as any).fretline.seekBar(1));
  await page.keyboard.press('Shift+R');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status)).toBe('recording');
  await page.waitForTimeout(1500);
  await page.keyboard.press('Shift+R');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status), { timeout: 10_000 }).toBe('idle');
  await selectTake(page, 'Take 1');
  await expect(page.getByRole('button', { name: 'Line up with the tab' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Write it as tab' })).toHaveCount(0);
  await page.evaluate(() => (window as any).fretline.updateSettings((s: any) => (s.display.transcription = true)));
  await expect(page.getByRole('button', { name: 'Write it as tab' })).toBeVisible();
});

test('transcribes a take into a new draft song and opens it in the editor', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await importSong(page);
  await page.evaluate(() => (window as any).fretline.updateSettings((s: any) => (s.display.transcription = true)));
  await page.keyboard.press('r');
  await page.evaluate(() => (window as any).fretline.seekBar(1));
  await page.keyboard.press('Shift+R');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status)).toBe('recording');
  await page.waitForTimeout(2500);
  await page.keyboard.press('Shift+R');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status), { timeout: 10_000 }).toBe('idle');

  await selectTake(page, 'Take 1');
  await page.getByRole('button', { name: 'Write it as tab' }).click();
  // A preview first: notes per sensitivity, then Create draft.
  const create = page.getByRole('button', { name: 'Create draft' });
  await expect(create).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('group', { name: 'Sensitivity' }).getByRole('button', { name: /Normal \d+/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page
    .getByRole('group', { name: 'Sensitivity' })
    .getByRole('button', { name: /Strict/ })
    .click();
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.settings.recording.transcribeSensitivity)).toBe('strict');
  await page
    .getByRole('group', { name: 'Sensitivity' })
    .getByRole('button', { name: /Normal/ })
    .click();
  await create.click();
  await expect
    .poll(async () => page.evaluate(() => (window as any).fretline.current?.title), { timeout: 15_000 })
    .toBe('Recording E2E (Take 1 transcription)');
  const song = await page.evaluate(() => (window as any).fretline.songData);
  expect(song.meta.tags).toContain('draft');
  expect(song.tracks[0].tuning).toEqual(['D#4', 'A#3', 'F#3', 'C#3', 'G#2', 'C#2']);
  const notes = song.sections.flatMap((s: any) =>
    s.bars.flatMap((b: any) => (b.tracks.gtr?.beats ?? []).flatMap((x: any) => x.notes ?? [])),
  );
  // A2 in Drop C#: string 6 fret 8 or string 5 fret 1.
  expect(notes.filter((n: any) => !n.tie).length).toBeGreaterThan(2);
  for (const n of notes) expect([`6:8`, `5:1`]).toContain(`${n.s}:${n.f}`);
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.editing)).toBe(true);
  expect(errors).toEqual([]);
});

test('right-click menus: take (rename, nudge, delete) and track (mute, solo)', async ({ page }) => {
  await importSong(page);
  await page.keyboard.press('r');
  await expect(record(page)).toBeEnabled();
  await page.keyboard.press('Shift+R');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status)).toBe('recording');
  await page.waitForTimeout(1000);
  await page.keyboard.press('Shift+R');
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.status), { timeout: 10_000 }).toBe('idle');
  await expect.poll(() => takeCount(page)).toBe(1);

  const offset = () => page.evaluate(() => (window as any).fretline.rec.activeOf((window as any).fretline.rec.armed).offsetMs);
  const takeRow = view(page).getByRole('button', { name: /^Take 1,/ });
  await takeRow.click({ button: 'right' });
  const menu = page.getByRole('menu');
  await expect(menu).toHaveAttribute('aria-label', 'Take 1');
  await menu.getByRole('menuitem', { name: 'Nudge earlier 1 ms' }).click();
  await expect.poll(offset).toBe(-1);

  // Rename is reachable from the keyboard: it selects the take, and the name in the panel's head is typed in.
  await takeRow.focus();
  await page.keyboard.press('Shift+F10');
  await menu.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByLabel('Take name').fill('Keeper');
  await page.getByLabel('Take name').press('Enter');
  await expect(page.getByRole('button', { name: 'Rename take' })).toBeFocused();
  await expect(view(page).getByRole('button', { name: /^Keeper,/ })).toBeVisible();

  await view(page)
    .getByRole('button', { name: /^Keeper,/ })
    .click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Delete take' }).click();
  await expect.poll(() => takeCount(page)).toBe(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => takeCount(page)).toBe(1);

  // Track rows in Mix.
  await toPlay(page);
  await page.getByRole('button', { name: /^Mix/ }).first().click();
  await page.locator('.trk .name').first().click({ button: 'right' });
  await menu.getByRole('menuitemcheckbox', { name: /^Mute/ }).click();
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.mixer[0].mute)).toBe(true);
});

test('Record right after a take records again, even when the player reports the stop late', async ({ page }) => {
  await importSong(page);
  const rec = <T>(fn: string) => page.evaluate(`(r => ${fn})(window.fretline.rec)`) as Promise<T>;
  // A slow player (a busy machine): "stopped" arrives 300 ms after playback was stopped. Until then
  // the app still thinks it is playing, which made Record pause instead of play and lose the take.
  await page.evaluate(() => {
    const s = (window as any).fretline.player.onState;
    const emit = s.emit.bind(s);
    s.emit = (e: { playing: boolean }) => (e.playing ? emit(e) : setTimeout(() => emit(e), 300));
  });
  await page.keyboard.press('r');
  for (let i = 1; i <= 2; i++) {
    await page.keyboard.press('Shift+R');
    await expect.poll(() => rec('r.status')).toBe('recording');
    // Playback starts with the run (it used to stay paused, or stop the run at once).
    await expect.poll(() => page.evaluate(() => (window as any).fretline.playing), { timeout: 2000 }).toBe(true);
    await page.waitForTimeout(600);
    await page.keyboard.press('Shift+R');
    await expect.poll(() => rec('r.status'), { timeout: 10_000 }).toBe('idle');
    expect(await rec('r.message')).toContain(`Take ${i} saved`);
  }
  // Both takes are as long as the run: about 0.6 s.
  for (const ms of await rec<number[]>('r.takesOf(r.armed).map(t => t.durationMs)')) expect(ms).toBeLessThan(3000);
});

test('Tracks view (docs/27 M2): every take of a track, pick which plays, nudge, undo', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await importSong(page);
  const rec = <T>(fn: string) => page.evaluate(`(r => ${fn})(window.fretline.rec)`) as Promise<T>;
  await page.keyboard.press('r');
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press('Shift+R');
    await expect.poll(() => rec('r.status')).toBe('recording');
    await page.waitForTimeout(600);
    await page.keyboard.press('Shift+R');
    await expect.poll(() => rec('r.status'), { timeout: 10_000 }).toBe('idle');
  }
  const armed = await rec<number>('r.armed');
  const [t1, t2] = await rec<string[]>(`r.takesOf(r.armed).map(t => t.id)`);
  expect(await rec(`r.activeOf(r.armed).id`)).toBe(t2);

  await page.getByRole('tab', { name: 'Tracks', exact: true }).click();
  const view = page.getByRole('region', { name: 'Backing tracks' });
  // The one that plays says so; the other one is under it.
  await expect(view.getByRole('button', { name: /^Take 2, plays now,/ })).toBeVisible();
  await selectTake(page, 'Take 1');
  const insp = inspector(page, 'Take 1');
  await expect(insp).toBeVisible();
  await insp.getByRole('switch', { name: 'Play this take' }).check();
  await expect.poll(() => rec(`r.activeOf(${armed}).id`)).toBe(t1);
  if (process.env.SHOT_TRACKS) await page.screenshot({ path: process.env.SHOT_TRACKS });
  await insp.getByRole('button', { name: 'Later' }).click();
  await insp.getByRole('button', { name: 'Later' }).click();
  await expect.poll(() => rec(`r.takesOf(${armed}).find(t => t.id === '${t1}').offsetMs`)).toBe(2);
  // Ctrl+Z: the nudges are one step, then the take choice.
  await view.getByRole('button', { name: /^Take 1,/ }).focus();
  await page.keyboard.press('Control+z');
  await expect.poll(() => rec(`r.takesOf(${armed}).find(t => t.id === '${t1}').offsetMs`)).toBe(0);
  await page.keyboard.press('Control+z');
  await expect.poll(() => rec(`r.activeOf(${armed}).id`)).toBe(t2);
  // The track's ⋯ plays the tab again.
  await useSynth(page, armed);
  await expect.poll(() => rec(`r.activeOf(${armed})`)).toBeNull();
  expect(errors).toEqual([]);
});

test('Report a problem lists the recording input, its formats and its last fault, without owner names', async ({ page }) => {
  await importSong(page);
  await page.evaluate(() => {
    const fake = (window as any).__fretlineTestRecorder;
    fake.inputs = async () => [
      { id: 'fake:in', name: 'Fake input', isDefault: true, channels: 2, sampleRate: 48000 },
      { id: 'fake:bt', name: "Headset (Ville's AirPods)", isDefault: false, channels: 1, sampleRate: 16000 },
    ];
    fake.faults = async () => [{ kind: 'deviceLost', message: 'The requested device is no longer available', atMs: 0 }];
  });
  await page.keyboard.press('r');
  await openInput(page);
  await expect.poll(async () => page.evaluate(() => (window as any).fretline.rec.input?.name)).toBe('Fake input');
  await recording(page).getByRole('button', { name: 'Close' }).click();
  await openSettings(page);
  const dialog = page.locator('dialog[open]');
  await dialog
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('button', { name: 'About and updates', exact: true })
    .click();
  await dialog.getByRole('button', { name: 'Report a problem' }).click();
  await dialog.getByRole('button', { name: 'Prepare report' }).click();
  const report = dialog.locator('textarea.report');
  await expect(report).toHaveValue(/Recording input:/);
  const text = await report.inputValue();
  expect(text).toContain('open: Fake input, 48000 Hz');
  expect(text).toContain('deviceLost');
  expect(text).toContain("<name>'s AirPods");
  expect(text).not.toContain('Ville');
});

for (const [flac, type] of [
  [true, 'FLAC'],
  [false, 'WAV'],
] as const) {
  test(`the export names the files it writes (${type})`, async ({ page }) => {
    await importSong(page);
    await page.evaluate((can) => {
      const w = window as any;
      w.__fretlineTestRecorder.caps = { flac: can };
      w.fretline.updateSettings((s: any) => (s.recording.exportFormat = 'flac'));
    }, flac);
    await page.keyboard.press('r');
    await toolbar(page).getByRole('button', { name: 'Export mix' }).click();
    const input = recording(page);
    await expect(input.getByRole('heading', { name: `Export ${type}` })).toBeVisible();
    await expect(input.locator('button.primary')).toHaveAttribute('title', new RegExp(` ${type} files`));
  });
}

test('Line up with the tab and Test timing without a connection say so, and work once it is back', async ({ page }) => {
  let offline = true;
  const tried = new Set<string>();
  await page.route(/assets\/(autoAlign|calibrate)-.*\.js/, (route) => {
    if (!offline) return route.continue();
    tried.add(route.request().resourceType());
    return route.abort();
  });
  await importSong(page);
  await page.keyboard.press('Shift+R');
  await expect.poll(() => page.evaluate(() => (window as any).fretline.rec.status)).toBe('recording');
  await page.waitForTimeout(1500);
  await page.keyboard.press('Shift+R');
  await expect.poll(() => takeCount(page), { timeout: 10_000 }).toBe(1);
  await page.keyboard.press('r');
  await expect.poll(() => page.evaluate(() => !!(window as any).fretline.rec.input)).toBe(true);
  const said = (what: 'lineUp' | 'timing') =>
    page.evaluate(async (what) => {
      const { rec } = (window as any).fretline;
      await (what === 'timing' ? rec.calibrate() : rec.autoAlign(rec.armed, rec.takesOf(rec.armed)[0].id));
      return [rec.message as string, rec.aligning, rec.calibrating];
    }, what);
  const cant = ['Couldn’t open that. Check your connection and try again.', null, false];
  expect(await said('lineUp')).toEqual(cant);
  expect(await said('timing')).toEqual(cant);
  // Not imported before they have arrived: a browser may remember an import that failed (platform/chunks.ts).
  expect([...tried]).toEqual(['fetch']);
  offline = false;
  expect((await said('lineUp'))[0]).toMatch(/Lined up|Line up with the tab” left|already on the grid/);
  expect((await said('timing'))[0]).not.toMatch(/Couldn’t|failed/);
});
