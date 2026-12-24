// The colours of a song's parts and the box around the beat being played (docs/38-design.md#the-colours-of-song-parts).
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as songs from './songs.ts';

const HARBOUR_LIGHTS = readFileSync(join(import.meta.dirname, '../scripts/design-shots/harbour-lights.json'), 'utf8');

const app = <T = unknown>(page: Page, code: string): Promise<T> =>
  page.evaluate(`(async () => { const a = window.fretline; ${code} })()`) as Promise<T>;

async function open(page: Page, name: string, text: string) {
  await songs.start(page);
  await expect.poll(() => app(page, 'return !!a?.score && a.renderVersion > 0'), { timeout: 15_000 }).toBe(true);
  await page.evaluate(([n, t]) => (window as any).fretline.importFiles([new File([t!], n!)]), [name, text]);
  await expect.poll(() => app(page, 'return a.current.source')).toBe('imported');
  await expect.poll(() => app(page, 'return !!a.score && !!a.timeline && !a.rendering'), { timeout: 15_000 }).toBe(true);
}
const openHarbourLights = (page: Page) => open(page, 'harbour-lights.json', HARBOUR_LIGHTS);

const css = (page: Page, name: string) =>
  page.evaluate((n) => {
    const el = document.body.appendChild(document.createElement('i'));
    el.style.background = `var(${n})`;
    const color = getComputedStyle(el).backgroundColor;
    el.remove();
    return color;
  }, name);
const fill = (page: Page, selector: string, nth = 0) =>
  page
    .locator(selector)
    .nth(nth)
    .evaluate((el) => getComputedStyle(el).backgroundColor);

/** Goes to a tick of a played bar; the numbers in the box and the ones that stick into it. */
async function inBox(page: Page, bar: number, tick: number) {
  await app(page, `a.seekTick(a.timeline.bars[${bar}].startTick + ${tick});`);
  await page.waitForTimeout(150);
  return page.evaluate(() => {
    const box = document.querySelector('.beat')!.getBoundingClientRect();
    const numbers = [...document.querySelectorAll('.scroller svg text')].filter((t) => /^\d+$/.test(t.textContent!.trim()));
    const inside: string[] = [];
    let cut = 0;
    for (const t of numbers) {
      const r = t.getBoundingClientRect();
      const over = r.right > box.left && r.left < box.right && r.bottom > box.top + 3 && r.top < box.bottom - 3;
      if (!over) continue;
      if (r.left >= box.left - 0.5 && r.right <= box.right + 0.5) inside.push(t.textContent!.trim());
      else cut++;
    }
    return { inside: inside.sort(), cut, box: [box.left, box.width, box.height] };
  });
}

/** Waits until the box is on the first beat of a bar: it moves with the next frame, not with the seek. */
const boxAtBar = (page: Page, bar: number) =>
  expect
    .poll(() =>
      app(
        page,
        `const { beat } = a.player.cursorAt(a.timeline.bars[${bar}].startTick);
         const x = new DOMMatrix(getComputedStyle(document.querySelector('.beat')).transform).e;
         return Math.abs(x - a.player.beatBox(beat).x) < 0.5 && a.bar === ${bar};`,
      ),
    )
    .toBe(true);

for (const view of ['page', 'horizontal'] as const)
  test(`the box is around the beat being played, in ${view === 'page' ? 'Page' : 'Strip'}`, async ({ page }) => {
    // Two-digit frets, a rest, sixteenths close together, and a repeated bar.
    const bar = ':8 5.3 (12.2 14.3) r 10.5 :16 7.4 8.4 7.4 9.4 7.4 8.4 7.4 9.4 |';
    await open(
      page,
      'box.atex',
      `\\title "Box" \\tempo 120 \\track "G" \\staff {tabs} \\section "Riff" \\ro ${bar} \\rc 2 ${bar} ${bar} ${bar}`,
    );
    await app(page, `a.setView('${view}');`);
    await expect.poll(() => app(page, 'return !a.rendering && !!document.querySelector(".scroller svg text")')).toBe(true);
    await page.waitForTimeout(500);
    for (const played of [0, 1, 4]) {
      expect(await inBox(page, played, 0)).toMatchObject({ inside: ['5'], cut: 0 });
      expect(await inBox(page, played, 480)).toMatchObject({ inside: ['12', '14'], cut: 0 });
      // On a rest it stays on the rest.
      expect(await inBox(page, played, 960)).toMatchObject({ inside: [], cut: 0 });
      expect(await inBox(page, played, 1440)).toMatchObject({ inside: ['10'], cut: 0 });
      const first = await inBox(page, played, 1920 + 240);
      expect(first).toMatchObject({ inside: ['8'], cut: 0 });
      // It stands still within the beat.
      expect((await inBox(page, played, 1920 + 460)).box).toEqual(first.box);
      expect(await inBox(page, played, 1920 + 720)).toMatchObject({ inside: ['9'], cut: 0 });
    }
  });

test('the box follows playback from beat to beat', async ({ page }) => {
  await openHarbourLights(page);
  await expect.poll(() => app(page, 'return a.soundFontReady'), { timeout: 20_000 }).toBe(true);
  await app(page, 'if (a.settings.practice.countIn) a.toggleCountIn(); a.playPause();');
  const places = new Set<number>();
  await expect
    .poll(
      async () => {
        places.add(await page.locator('.beat').evaluate((el) => Math.round(el.getBoundingClientRect().left)));
        return places.size;
      },
      { timeout: 10_000, intervals: [60] },
    )
    .toBeGreaterThan(5);
  // Each place is a beat's: nothing between them.
  const beats = await page.evaluate(() => {
    const p = (window as any).fretline.player;
    const host = document.querySelector('.scroller .host')!.getBoundingClientRect().left;
    return [0, 1, 2, 3, 4, 5].flatMap((b) =>
      p.api.boundsLookup.findMasterBarByIndex(b).bars[0].beats.map((x: any) => Math.round(host + p.beatBox(x).x)),
    );
  });
  for (const x of places) expect(beats.some((b: number) => Math.abs(b - x) <= 1)).toBe(true);
});

test('the box waits on the first beat during a count-in', async ({ page }) => {
  await openHarbourLights(page);
  await expect.poll(() => app(page, 'return a.soundFontReady'), { timeout: 20_000 }).toBe(true);
  await app(page, 'if (!a.settings.practice.countIn) a.toggleCountIn(); a.setSpeed(0.5); a.seekBar(2);');
  await boxAtBar(page, 2);
  await app(page, 'a.playPause();');
  const seen = await page.evaluate(async () => {
    const a = (window as any).fretline;
    const places = () => [document.querySelector<HTMLElement>('.beat')!.style.transform, Math.round(a.clock.now())].join(' ');
    const waiting = new Set<string>();
    let n = 0;
    while (!a.playing) await new Promise((r) => setTimeout(r, 10));
    for (; a.player.countingIn && n < 200; n++) {
      waiting.add(places());
      await new Promise((r) => setTimeout(r, 50));
    }
    const last = places();
    await new Promise((r) => setTimeout(r, 1500));
    return { n, waiting: [...waiting], moved: places() !== last };
  });
  // Four beats at half speed are about four seconds.
  expect(seen.n).toBeGreaterThan(40);
  expect(seen.waiting).toHaveLength(1);
  expect(seen.moved).toBe(true);
});

test('a late sound never shows the part before the loop: not after the count-in, nor when it starts again', async ({ page }) => {
  await openHarbourLights(page);
  await expect.poll(() => app(page, 'return a.soundFontReady'), { timeout: 20_000 }).toBe(true);
  // As late as Bluetooth headphones. Bar 7 is the first of a part, and comes round every second.
  await app(page, 'a.updateSettings((s) => { s.audio.latencyOffsetMs = 234; s.practice.countIn = true; }); a.setSpeed(2);');
  await app(page, 'a.setLoop(6, 6, true); a.seekBar(6);');
  await boxAtBar(page, 6);
  const seen = await page.evaluate(async () => {
    const a = (window as any).fretline;
    const x = () => new DOMMatrix(getComputedStyle(document.querySelector('.beat')!).transform).e;
    const first = x();
    const bars = new Set<number>();
    let least = first;
    let starts = 0;
    let last = first;
    a.playPause();
    const until = performance.now() + 6000;
    while (performance.now() < until) {
      await new Promise((r) => requestAnimationFrame(r));
      const now = x();
      if (now === first && last !== first) starts++;
      last = now;
      least = Math.min(least, now);
      bars.add(a.bar);
    }
    return { bars: [...bars], before: first - least, starts };
  });
  expect(seen.starts).toBeGreaterThan(1);
  expect(seen.bars).toEqual([6]);
  expect(seen.before).toBe(0);
});

test('flags keep off the bend labels and off each other, and the box holds the notes with their beams', async ({ page }) => {
  await openHarbourLights(page);
  await app(page, 'a.seekBar(18);');
  const flags = page.locator('.flag');
  await expect(flags.filter({ hasText: 'Chorus 2' })).toBeVisible();
  const hits = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll('.flag')].map((f) => f.getBoundingClientRect());
    const bends = [...document.querySelectorAll('.scroller svg text')]
      .filter((t) => t.textContent === 'full')
      .map((t) => t.getBoundingClientRect());
    // A line of text has room above and below its letters: two lines right under each other meet a little.
    const over = (a: DOMRect, b: DOMRect) => a.left < b.right && a.right > b.left && a.top + 3 < b.bottom && a.bottom > b.top + 3;
    return {
      bends: bends.length,
      over: boxes.flatMap((f, i) => {
        const at = (r: DOMRect) => [r.left, r.top, r.width, r.height].map(Math.round).join(' ');
        const others = [...bends, ...boxes.slice(i + 1)].filter((o) => over(f, o));
        return others.map((o) => `${document.querySelectorAll('.flag')[i]!.textContent} at ${at(f)} is over ${at(o)}`);
      }),
      cut: [...document.querySelectorAll<HTMLElement>('.flag')].filter((f) => f.scrollWidth > f.clientWidth).map((f) => f.textContent),
    };
  });
  expect(hits.bends).toBeGreaterThan(1);
  expect(hits).toMatchObject({ over: [], cut: [] });

  // From above the palm mute line to below the beams, which end 26 px under the staff.
  const reach = await app<number[]>(
    page,
    `a.seekBar(3);
     const { beat } = a.player.cursorAt(a.timeline.bars[3].startTick);
     const box = a.player.beatBox(beat);
     const { y, h } = beat.barBounds.realBounds;
     const { wash } = a.player.barBounds(3);
     return [y - box.y, box.y + box.h - y - h, box.y - wash.y, wash.y + wash.h - box.y - box.h];`,
  );
  expect(reach[0]).toBeGreaterThan(16);
  expect(reach[1]).toBeGreaterThan(28);
  expect(reach[2]).toBeGreaterThan(0);
  expect(reach[3]).toBeGreaterThan(0);
});

test('the keyboard focus on the map is a ring inside the block, and the loop button says which bars are picked', async ({ page }) => {
  await openHarbourLights(page);
  const loop = page.getByTitle(/^Toggle loop/);
  await app(page, 'a.setLoop(3, 5, false);');
  await expect(loop).toHaveText(/Loop\s*Bars 4–6/i);
  await app(page, 'a.setLoop(2, 5, false);');
  await expect(loop).toHaveText(/Loop\s*Verse 1/);
  const verse = page.getByRole('button', { name: /^Pick Verse 1/ });
  for (let i = 0; i < 80 && !(await verse.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(verse).toBeFocused();
  const ring = await verse.evaluate((e) => [getComputedStyle(e).outlineStyle, parseFloat(getComputedStyle(e).outlineOffset)] as const);
  expect(ring[0]).toBe('solid');
  expect(ring[1]).toBeLessThan(-3);
});

test('a part has the same name and colour on the map, its flag, the loop button and the Tracks ruler', async ({ page }) => {
  await openHarbourLights(page);
  const names = ['Intro', 'Verse 1', 'Chorus 1', 'Verse 2', 'Bridge', 'Solo', 'Chorus 2'];
  await expect(page.locator('.sections .span .name')).toHaveText(names);
  // The rows that are on the screen have their flags; the rest come with their rows.
  await expect(page.locator('.flag')).toContainText(['Intro', 'Verse 1', 'Chorus 1']);
  const blue = await css(page, '--part-blue');
  const coral = await css(page, '--part-coral');
  expect(await fill(page, '.flag', 1)).toBe(blue);
  expect(await fill(page, '.flag', 2)).toBe(coral);

  await page.getByRole('button', { name: /^Pick Verse 1, bars 3–6/ }).click();
  const loop = page.getByTitle(/^Toggle loop/);
  await expect(loop).toHaveText(/Loop\s*Verse 1/);
  await loop.click();
  await expect(loop).toHaveText(/Verse 1\s*Looping bars 3–6/);
  expect(await fill(page, 'button.loop')).toBe(blue);
  expect(await fill(page, '.sections .span', 1)).toBe(blue);
  expect(await fill(page, '.sections .span', 2)).not.toBe(coral);
  await expect(page.locator('.layer .loop')).toHaveCount(4);

  // More than one part: ink, and every bar in its own part's colour.
  await app(page, 'a.setLoop(4, 7, true);');
  await expect(loop).toHaveText(/Verse 1 to Chorus 1\s*Looping bars 5–8/);
  expect(await fill(page, 'button.loop')).toBe(await css(page, '--ink'));
  const washes = await page.locator('.layer .loop').evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundColor));
  expect(new Set(washes).size).toBe(2);
  expect(washes[0]).toBe(washes[1]);
  expect(washes[2]).toBe(washes[3]);

  // The screen reader's text names it the same.
  await app(page, 'a.seekBar(10);');
  await expect(page.locator('#score-text')).toContainText('section Verse 2');

  await app(page, "a.setMode('tracks');");
  await expect(page.locator('.bt canvas')).toBeVisible();
  await page.waitForTimeout(400);
  const ruler = await page.evaluate(() => {
    const a = (window as any).fretline;
    const c = document.querySelector<HTMLCanvasElement>('.bt canvas')!;
    const ctx = c.getContext('2d')!;
    const scale = c.width / c.clientWidth;
    const colors: string[] = [];
    const row = ctx.getImageData(0, Math.round(4 * scale), c.width, 1).data;
    for (let x = 0; x < c.width; x++) {
      const rgb = `rgb(${row[x * 4]}, ${row[x * 4 + 1]}, ${row[x * 4 + 2]})`;
      if (row[x * 4 + 3] === 255 && colors.at(-1) !== rgb) colors.push(rgb);
    }
    return { colors, parts: a.partColors as string[] };
  });
  expect(ruler.colors.filter((c) => c === blue || c === coral)).toEqual([blue, coral, blue, coral]);
});

test('a flag names the time through that is playing where a repeat goes over several parts', async ({ page }) => {
  await open(
    page,
    'twice.atex',
    '\\title "Twice" \\track "G" \\staff {tabs} \\ro \\section "Verse" 1.3*4 | \\rc 2 \\section "Chorus" 2.3*4 | \\section "End" 3.3*4',
  );
  await expect(page.locator('.flag')).toHaveText(['Verse 1', 'Chorus 1', 'End']);
  await app(page, 'a.seekBar(3);');
  await expect(page.locator('.flag')).toHaveText(['Verse 2', 'Chorus 2', 'End']);
});

test('a song without parts is one grey block with bar numbers, and its loop is in ink', async ({ page }) => {
  await open(page, 'none.atex', `\\title "None" \\track "G" \\staff {tabs} ${Array(10).fill('1.3*4').join(' | ')}`);
  await expect(page.locator('.sections .span')).toHaveCount(1);
  await expect(page.locator('.sections .number')).toHaveText(['1', '5', '9']);
  await expect(page.locator('.flag')).toHaveCount(0);
  await page.getByRole('button', { name: 'Pick the whole song, bars 1–10' }).click();
  await app(page, 'a.toggleLoop();');
  await expect(page.getByTitle(/^Toggle loop/)).toHaveText(/Bars 1–10/);
  expect(await fill(page, 'button.loop')).toBe(await css(page, '--ink'));
});

test('the map shows how close each part is to full speed, and only where practice history is in the plan', async ({ page }) => {
  await openHarbourLights(page);
  await expect(page.locator('.sections small')).toHaveCount(0);
  const id = await app<string>(page, 'return a.current.id');
  await page.evaluate((song) => {
    const pass = (s: number) => ({
      t: new Date(Date.now() - 60_000 + s * 1000).toISOString(),
      e: 'pass',
      range: { section: 'verse', fromBar: 1, toBar: 4 },
      speed: 0.5,
      bpm: 59,
      ms: 1000,
      grade: 'good',
    });
    localStorage.setItem(`fretline.stats.${song}`, [1, 2, 3].map((s) => `${JSON.stringify(pass(s))}\n`).join(''));
  }, id);
  await songs.reload(page);
  // Both verses are the same bars of the song: practising one is practising the other.
  await expect(page.locator('.sections small')).toHaveText(['50 %', '50 %']);
  await expect(page.getByRole('button', { name: 'Pick Verse 1, bars 3–6, clean at 50 %' })).toBeVisible();
  await app(page, 'a.proGating = true;');
  await expect(page.locator('.sections small')).toHaveCount(0);
});
