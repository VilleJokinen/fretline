// Spike checks for the experimental SpessaSynth engine (docs/06#spessasynth-engine):
// alphaTab in external-media mode follows SpessaSynth's clock, and each track has its own channel output.
import { expect, test, type Page } from '@playwright/test';

const app = (page: Page) =>
  page.evaluate(() => {
    const a = (window as any).fretline;
    return { score: !!a.score, playing: a.playing as boolean, speed: a.speed as number };
  });
/** alphaTab's tick, driven by the engine's reported position (not the app's interpolated cursor). */
const tick = (page: Page) => page.evaluate((): number => (window as any).fretline.player.api.tickPosition);
/** SpessaSynth's own song time in ms. */
const engineMs = (page: Page) => page.evaluate((): number => (window as any).fretline.player.engine.seq.currentTime * 1000);

/** Ticks per real second, measured over `ms`. */
async function tickRate(page: Page, ms = 1500): Promise<number> {
  const a = await tick(page);
  const t0 = Date.now();
  await page.waitForTimeout(ms);
  const b = await tick(page);
  return ((b - a) / (Date.now() - t0)) * 1000;
}

/** Peak level on each engine channel input over ~600 ms of playback. */
const channelPeaks = (page: Page) =>
  page.evaluate(async () => {
    const engine = (window as any).fretline.player.engine;
    const ctx: AudioContext = engine.context;
    const analysers = engine.channelIn.map((g: GainNode) => {
      const an = ctx.createAnalyser();
      g.connect(an);
      return an;
    });
    const peaks = new Array(analysers.length).fill(0);
    const buf = new Float32Array(2048);
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 50));
      analysers.forEach((an: AnalyserNode, ch: number) => {
        an.getFloatTimeDomainData(buf);
        for (const x of buf) peaks[ch] = Math.max(peaks[ch], Math.abs(x));
      });
    }
    return peaks as number[];
  });

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => (window as any).fretline.updateSettings((s: any) => (s.audio.experimentalEngine = true)));
  await page.reload();
  await page.locator('.library li', { hasText: 'Low Tide Chug' }).locator('.row').click();
  await expect.poll(async () => (await app(page)).score, { timeout: 15_000 }).toBeTruthy();
  await expect.poll(() => page.evaluate(() => (window as any).fretline.soundFontReady), { timeout: 30_000 }).toBe(true);
  expect(await page.evaluate(() => !!(window as any).fretline.player.engine.seq)).toBe(true);
});

test('plays in sync, per-track channels carry sound, guitar goes through the amp', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  expect(await page.evaluate(() => (window as any).fretline.player.engineName)).toBe('spessasynth');
  await page.keyboard.press('Space');
  await expect.poll(async () => (await app(page)).playing).toBe(true);
  await expect.poll(() => tick(page), { timeout: 10_000 }).toBeGreaterThan(0);
  // 140 bpm, 960 ticks per quarter → 2240 ticks/s.
  const rate = await tickRate(page);
  console.log('tick rate at 1x', Math.round(rate));
  expect(rate).toBeGreaterThan(2240 * 0.9);
  expect(rate).toBeLessThan(2240 * 1.1);
  // alphaTab's position follows the engine's clock (140 bpm: 1 tick = 60000 / 140 / 960 ms).
  const [t, ms] = [await tick(page), await engineMs(page)];
  console.log('alphaTab tick', Math.round(t), 'engine ms', Math.round(ms), 'as ticks', Math.round((ms * 140 * 960) / 60000));
  expect(Math.abs(t - (ms * 140 * 960) / 60000)).toBeLessThan(2240 * 0.05);

  const master = await page.evaluate(async () => {
    const e = (window as any).fretline.player.engine;
    const an = e.context.createAnalyser();
    e.master.dry.connect(an);
    const buf = new Float32Array(2048);
    let pk = 0;
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 50));
      an.getFloatTimeDomainData(buf);
      for (const x of buf) pk = Math.max(pk, Math.abs(x));
    }
    return pk;
  });
  console.log('master peak', master.toFixed(3));
  expect(master).toBeLessThan(1);
  const peaks = await channelPeaks(page);
  console.log('channel peaks', peaks.map((p, i) => `${i}:${p.toFixed(3)}`).join(' '));
  const tracks = await page.evaluate(() =>
    (window as any).fretline.player.engine.tracks.map((t: any) => ({ channels: t.channels, amp: !!t.amp })),
  );
  console.log('tracks', JSON.stringify(tracks));
  expect(tracks[0].amp).toBe(true);
  for (const t of tracks) expect(Math.max(...t.channels.map((c: number) => peaks[c]))).toBeGreaterThan(0.001);
  expect(errors).toEqual([]);
});

test('seek, half speed and mute', async ({ page }) => {
  const a = await page.evaluate(() => (window as any).fretline.timeline.bars[1].startTick as number);
  await page.evaluate((t) => (window as any).fretline.player.seekTick(t), a);
  await page.keyboard.press('Space');
  await expect.poll(async () => (await app(page)).playing).toBe(true);
  await page.waitForTimeout(300);
  const after = await tick(page);
  console.log('seek target', a, 'tick 300 ms later', after);
  expect(after).toBeGreaterThanOrEqual(a);
  expect(after).toBeLessThan(a + 2240);

  for (let i = 0; i < 10; i++) await page.getByRole('button', { name: 'Slower' }).click();
  await expect.poll(async () => (await app(page)).speed).toBeCloseTo(0.5);
  await page.waitForTimeout(400);
  const rate = await tickRate(page);
  console.log('tick rate at 0.5x', Math.round(rate));
  expect(rate).toBeGreaterThan(1120 * 0.85);
  expect(rate).toBeLessThan(1120 * 1.15);

  await page.evaluate(() => (window as any).fretline.player.setMute(1, true));
  await page.waitForTimeout(150); // 10 ms gain ramp
  const peaks = await channelPeaks(page);
  const bass = await page.evaluate(() => (window as any).fretline.player.engine.tracks[1].channels as number[]);
  console.log('peaks with bass muted', peaks.map((p, i) => `${i}:${p.toFixed(3)}`).join(' '));
  for (const c of bass) expect(peaks[c]).toBeLessThan(0.001);
});

test('pans a track live and sends it to the reverb by its own amount', async ({ page }) => {
  await page.keyboard.press('Space');
  await expect.poll(async () => (await app(page)).playing).toBe(true);
  await page.evaluate(() => {
    const f = (window as any).fretline;
    f.updateTrack(0, { pan: -1, reverb: 0 });
  });
  await page.waitForTimeout(150);
  // Left and right peaks after the guitar's panner.
  const lr = await page.evaluate(async () => {
    const e = (window as any).fretline.player.engine;
    const ch = e.tracks[0].channels[0];
    const ctx: AudioContext = e.context;
    const split = ctx.createChannelSplitter(2);
    e.channelPan[ch].connect(split);
    const [l, r] = [ctx.createAnalyser(), ctx.createAnalyser()];
    split.connect(l, 0);
    split.connect(r, 1);
    const buf = new Float32Array(2048);
    const pk = [0, 0];
    for (let i = 0; i < 12; i++) {
      await new Promise((res) => setTimeout(res, 50));
      [l, r].forEach((an, k) => {
        an.getFloatTimeDomainData(buf);
        for (const x of buf) pk[k] = Math.max(pk[k]!, Math.abs(x));
      });
    }
    return { pk, send: e.channelSend[ch].amount, metronome: e.metronomeChannel === null ? null : e.channelSend[e.metronomeChannel].amount };
  });
  console.log('guitar hard left', JSON.stringify(lr));
  expect(lr.pk[0]).toBeGreaterThan(0.001);
  expect(lr.pk[1]!).toBeLessThan(lr.pk[0]! * 0.05);
  expect(lr.send).toBe(0);
  if (lr.metronome !== null) expect(lr.metronome).toBe(0);
});

test('a loop wraps back to its start', async ({ page }) => {
  const bars = await page.evaluate(() => (window as any).fretline.timeline.bars.map((b: any) => [b.startTick, b.endTick]));
  const range = { startTick: bars[1][0], endTick: bars[2][1] };
  await page.evaluate((r) => (window as any).fretline.player.setLoop(r, true), range);
  await page.evaluate((t) => (window as any).fretline.player.seekTick(t), range.startTick);
  await page.keyboard.press('Space');
  await expect.poll(async () => (await app(page)).playing).toBe(true);
  // Two bars of 4/4 at 140 bpm last ~3.4 s; sample past the end.
  const seen: number[] = [];
  for (let i = 0; i < 30; i++) {
    seen.push(await tick(page));
    await page.waitForTimeout(200);
  }
  console.log('loop range', JSON.stringify(range), 'ticks', seen.join(','));
  const wrapped = seen.some((t, i) => i > 0 && t < seen[i - 1]!);
  expect(wrapped).toBe(true);
  expect(Math.max(...seen)).toBeLessThan(range.endTick + 2240 * 0.1);
});

/** Peak on the engine's metronome channel over `ms`. */
const metronomePeak = (page: Page, ms: number) =>
  page.evaluate(async (ms) => {
    const e = (window as any).fretline.player.engine;
    const an = e.context.createAnalyser();
    e.channelIn[e.metronomeChannel].connect(an);
    const buf = new Float32Array(2048);
    let pk = 0;
    for (let t = 0; t < ms; t += 40) {
      await new Promise((r) => setTimeout(r, 40));
      an.getFloatTimeDomainData(buf);
      for (const x of buf) pk = Math.max(pk, Math.abs(x));
    }
    return pk;
  }, ms);

test('the metronome clicks on its own channel and follows the setting', async ({ page }) => {
  expect(await page.evaluate(() => (window as any).fretline.player.engine.metronomeChannel)).not.toBeNull();
  await page.evaluate(() => (window as any).fretline.player.setMetronome(true, 1));
  await page.keyboard.press('Space');
  await expect.poll(async () => (await app(page)).playing).toBe(true);
  const on = await metronomePeak(page, 1200);
  await page.evaluate(() => (window as any).fretline.player.setMetronome(false, 1));
  await page.waitForTimeout(100);
  const off = await metronomePeak(page, 1200);
  console.log('metronome peak on', on.toFixed(3), 'off', off.toFixed(3));
  expect(on).toBeGreaterThan(0.01);
  expect(off).toBeLessThan(0.001);
});

test('count-in plays one bar of clicks before the song starts', async ({ page }) => {
  await page.evaluate(() => ((window as any).fretline.player.countIn = true));
  await page.keyboard.press('Space');
  // 4/4 at 140 bpm: one bar is ~1.71 s. The song must not move during it, and clicks must sound.
  const clicks = metronomePeak(page, 1200);
  await page.waitForTimeout(600);
  const during = await page.evaluate(() => (window as any).fretline.player.engine.seq.currentTime);
  expect(await page.evaluate(() => (window as any).fretline.player.countingIn)).toBe(true);
  expect(await clicks).toBeGreaterThan(0.01);
  await page.waitForTimeout(1600);
  const after = await page.evaluate(() => (window as any).fretline.player.engine.seq.currentTime);
  console.log('song time during count-in', during.toFixed(2), 'after', after.toFixed(2));
  expect(during).toBeLessThan(0.05);
  expect(after).toBeGreaterThan(0.2);
  expect(after).toBeLessThan(1.2);
});

test('switching SoundFont keeps playing without a restart', async ({ page }) => {
  await page.evaluate(() => (window as any).fretline.setSoundFont('default'));
  await expect.poll(() => page.evaluate(() => (window as any).fretline.soundFontReady), { timeout: 15_000 }).toBe(true);
  await page.keyboard.press('Space');
  await expect.poll(async () => (await app(page)).playing).toBe(true);
  const peaks = await channelPeaks(page);
  console.log('peaks after SoundFont switch', peaks.map((p, i) => `${i}:${p.toFixed(3)}`).join(' '));
  expect(Math.max(...peaks)).toBeGreaterThan(0.01);
});
