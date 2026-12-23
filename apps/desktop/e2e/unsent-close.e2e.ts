// An edit to a shared song that never reached the server lives only in the tab: closing asks first.
// Needs the local sync server.
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, device, shareSong, signIn } from './accounts.ts';
import { editTrack } from './modes.ts';
import { setBands, SYNC_E2E } from './sync.ts';

test.skip(!SYNC_E2E, 'needs the local sync server: E2E_SYNC=1');

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');

test('closing the tab asks while an edit is unsent', async ({ browser }) => {
  const email = `unsent-${Date.now().toString(36)}@example.test`;
  const p = await device(browser, 'Ville');
  await signIn(p, email);
  setBands(email, Date.now() + 30 * 86_400_000);
  const chooser = p.waitForEvent('filechooser');
  await p.locator('.library').getByRole('button', { name: 'Import', exact: true }).click();
  await (await chooser).setFiles({ name: 'unsent.json', mimeType: 'application/json', buffer: readFileSync(FIXTURE) });
  await expect.poll(() => app(p, (a) => a.current?.source)).toBe('imported');
  await shareSong(p, await app(p, (a) => a.current.title));
  await expect.poll(() => app(p, (a) => `${a.current?.source} ${a.shared.state}`), { timeout: 15_000 }).toBe('shared online');
  await p.keyboard.press('Escape');
  const asks = () =>
    p.evaluate(() => {
      const e = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    });
  expect(await asks()).toBe(false);

  // The connection is dead but not yet noticed: what is typed goes nowhere.
  await editTrack(p);
  await p.evaluate(() => ((window as any).fretline.shared.conn.ws.send = () => {}));
  await p.keyboard.press('ArrowDown');
  await p.keyboard.press('7');
  await expect.poll(() => app(p, (a) => a.shared.unsentEdits)).toBeGreaterThan(0);
  expect(await asks()).toBe(true);

  // Connected again, the edit goes through and there is nothing to ask about.
  await p.evaluate(() => (window as any).fretline.shared.conn.ws.close());
  await expect.poll(() => app(p, (a) => a.shared.unsentEdits), { timeout: 20_000 }).toBe(0);
  expect(await asks()).toBe(false);
  await p.context().close();
});
