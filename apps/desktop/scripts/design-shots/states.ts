/** What the app shows in the pictures of design-shots.ts and of the website (apps/site/scripts/screenshots.ts), step by step. */
import type { Page } from 'playwright';
import { app } from './browser.ts';

/** The picture once two in a row are alike, so that nothing is caught half drawn. With `moving` it is the first. */
export async function still(page: Page, { moving = false, fullPage = false } = {}): Promise<Buffer> {
  const take = () => page.screenshot({ animations: 'disabled', fullPage });
  await page.waitForTimeout(400);
  let picture = await take();
  for (let i = 0; i < 10 && !moving; i++) {
    await page.waitForTimeout(250);
    const next = await take();
    const same = next.equals(picture);
    picture = next;
    if (same) break;
  }
  return picture;
}

/** A loop on the first verse, slowed down to 70 %, as in the targets. */
export async function loop(page: Page): Promise<void> {
  await app(page, 'a.loopSection(1, true); a.setSpeed(0.7);');
}
/** The zoom 110 %, the fourth eighth of bar 4. */
export async function place(page: Page): Promise<void> {
  await app(page, 'a.setZoom(1.1); a.seekTick(a.timeline.bars[3].startTick + 1440);');
  await page.waitForTimeout(800);
}
/**
 * As the targets play, play-light and small are: with the count-in and the trainer on. The app only says that it plays,
 * so that every picture shows the same beat.
 */
export async function target(page: Page): Promise<void> {
  await app(
    page,
    "a.updateSettings((s) => { s.practice.countIn = true; s.practice.trainer = { ...s.practice.trainer, advance: 'everyN', n: 3 }; });",
  );
  await loop(page);
  await app(page, 'a.toggleTrainer(); a.setSpeed(0.7); a.dismissToast();');
  await place(page);
  // Last: what the player still says after a seek would start the clock.
  await app(page, 'a.playing = true;');
}
/** Focus as in its target: the loop plays in a verse, on the second beat, with `more` on top. */
export const focus =
  (more = '', view = 'page') =>
  async (page: Page) => {
    await target(page);
    await app(page, `a.playing = false; a.passCount = 3; a.setView('${view}'); a.togglePracticeMode();`);
    await page.waitForTimeout(1000);
    await app(page, `${more} a.playing = true;`);
  };
/** Edit on the guitar, three notes in. */
export async function edit(page: Page): Promise<void> {
  await app(page, "a.setMode('edit', 0);");
  await page.waitForTimeout(800);
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
}
// As in the target of Edit: the caret on the 5 of the D string in bar 4. With the drums, a keys track and an empty song.
export const write =
  (track: number, code = '') =>
  async (page: Page) => {
    await app(page, `a.setMode('edit', ${track});`);
    await page.waitForTimeout(800);
    await app(
      page,
      `a.editor.caret = { ...a.editor.caret, bar: 3, beat: 4, string: ${track ? 11 : 4} }; a.runEdit({ kind: 'move', move: 'prevBeat' }); ${code}`,
    );
    await page.locator('.edit-toolbar').waitFor();
    await page.waitForTimeout(400);
  };
/** Without the note that songs are kept in this browser only. */
export const quiet = (page: Page) => app(page, 'a.backup.dismiss();');
