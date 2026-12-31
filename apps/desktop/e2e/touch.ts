// A finger that moves: Playwright's touchscreen only taps.
import type { Page } from '@playwright/test';

/** Down at `from`, along to `to` in `ms`, and up. `hold` waits there before it lets go. */
export async function swipe(page: Page, from: [number, number], to: [number, number], { ms = 160, hold = 0 } = {}) {
  const client = await page.context().newCDPSession(page);
  const steps = 8;
  const at = (i: number) => [{ x: from[0] + ((to[0] - from[0]) * i) / steps, y: from[1] + ((to[1] - from[1]) * i) / steps }];
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
  for (let i = 1; i <= steps; i++) {
    await page.waitForTimeout(ms / steps);
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(i) });
  }
  if (hold) await page.waitForTimeout(hold);
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await client.detach();
}

/** A finger that rests at a point for `held` ms and is lifted there. `during` runs before it is. */
export async function longPress(page: Page, x: number, y: number, held = 700, during?: () => Promise<unknown>): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await page.waitForTimeout(held);
  await during?.();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}
