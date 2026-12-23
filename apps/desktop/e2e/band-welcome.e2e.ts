// A phone: the "You're in the band" message gives way to the library and to the offline banner.
// Needs the local sync server.
import { expect, test, type WebSocketRoute } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, device, shareSong, signIn } from './accounts.ts';
import { setBands, SYNC_E2E } from './sync.ts';

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');

test.skip(!SYNC_E2E, 'needs the local sync server: E2E_SYNC=1');

test('the welcome to a band covers neither the library nor the offline banner', async ({ browser }) => {
  test.setTimeout(90_000);
  const run = Date.now().toString(36);
  const owner = await device(browser, 'Olli');
  const chooser = owner.waitForEvent('filechooser');
  await owner.locator('.library').getByRole('button', { name: 'Import', exact: true }).click();
  await (await chooser).setFiles({ name: 'band.json', mimeType: 'application/json', buffer: readFileSync(FIXTURE) });
  await expect.poll(() => app(owner, (a) => a.current?.source)).toBe('imported');
  await signIn(owner, `welcome-owner-${run}@example.test`);
  setBands(`welcome-owner-${run}@example.test`, Date.now() + 864e5);
  await app(owner, (a) => ((a.account.o.dev = true), a.account.refresh(true)));
  await shareSong(owner, await app<string>(owner, (a) => a.current.title));
  await expect.poll(() => app(owner, (a) => a.shared.state), { timeout: 15_000 }).toBe('online');
  await app(owner, (a) => a.shared.invite(a.shared.conn.shared.id));
  await expect.poll(() => app(owner, (a) => a.shared.link)).toBeTruthy();
  const link = await app<string>(owner, (a) => a.shared.link);

  for (const what of ['library', 'offline'] as const) {
    const mate = await device(browser, 'Mate');
    // setOffline doesn't stop a new WebSocket to this machine: hold the room's socket through a route,
    // so the test can cut it and keep it cut.
    let cut = false;
    const sockets: WebSocketRoute[] = [];
    await mate.routeWebSocket(/\/ws$/, (ws) => {
      if (cut) return void ws.close();
      ws.connectToServer();
      sockets.push(ws);
    });
    await mate.reload();
    await signIn(mate, `welcome-${what}-${run}@example.test`);
    await mate.setViewportSize({ width: 390, height: 760 });
    await expect(mate.locator('.library')).toHaveCount(0);
    await mate.locator('.topbar button').first().click();
    await mate.locator('.library').getByRole('button', { name: 'Join…' }).click();
    await mate.getByRole('textbox', { name: 'Invite link' }).fill(link);
    await mate.getByRole('button', { name: 'Join', exact: true }).click();
    const welcome = mate.locator('.toast', { hasText: 'Press play to hear the song' });
    await expect(welcome).toBeVisible({ timeout: 15_000 });
    if (what === 'library') {
      // Joining closed the library it was started from: this click opens it again.
      await expect(mate.locator('.library')).toHaveCount(0);
      await mate.locator('.topbar button').first().click();
      await expect(mate.locator('.library')).toBeVisible();
    } else {
      cut = true;
      for (const ws of sockets) await ws.close();
      // Its words depend on whether a try to reconnect is running: "offline" or "Reconnecting".
      await expect(mate.locator('.shared-banner.offline')).toBeVisible({ timeout: 15_000 });
    }
    // Well before it would have timed out.
    await expect(welcome).toHaveCount(0, { timeout: 2000 });
    await mate.context().close();
  }
  await owner.context().close();
});
