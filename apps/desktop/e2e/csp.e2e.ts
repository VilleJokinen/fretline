// The browser build's content security policy (vite.config.ts): a song loads and plays without the
// browser refusing anything. The other suites run under the same policy.
import { expect, test } from '@playwright/test';

test('a song loads and plays with nothing refused by the content security policy', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { refused: string[] };
    w.refused = [];
    document.addEventListener('securitypolicyviolation', (e) => w.refused.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  await page.goto('/');
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveCount(1);
  await page.locator('.library li', { hasText: 'Low Tide Chug' }).locator('.row').click();
  await expect.poll(() => page.evaluate(() => (window as any).fretline.soundFontReady), { timeout: 30_000 }).toBe(true);
  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => (window as any).fretline.playing as boolean)).toBe(true);
  expect(await page.evaluate(() => (window as unknown as { refused: string[] }).refused)).toEqual([]);
});
