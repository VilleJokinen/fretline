// Cloud backup in Settings → Account against the local sync server (e2e/sync.ts): the one-time notice,
// the switch and its question, the list with Restore and Delete, and what still works when the plan has
// ended. Runs in CI, locally with E2E_SYNC=1.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, device, openSettings, signIn } from './accounts.ts';
import { sql, SYNC_E2E } from './sync.ts';

test.skip(!SYNC_E2E, 'needs the local sync server: E2E_SYNC=1');

const FIXTURE = join(import.meta.dirname, '../../../packages/fixtures/valid/riff-drop-c-sharp.json');
const email = `backup-${Date.now().toString(36)}@example.test`;
const setBands = (on: boolean) =>
  sql(
    `UPDATE accounts SET bands_until = ${on ? Date.now() + 30 * 24 * 3600_000 : 'NULL'}, ent_version = ent_version + 1 WHERE email = '${email}'`,
  );

async function importSong(page: Page, title: string) {
  const song = JSON.parse(readFileSync(FIXTURE, 'utf8'));
  song.meta.title = title;
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.library').getByRole('button', { name: 'Import', exact: true }).click();
  await (await chooser).setFiles({ name: `${title}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(song)) });
  await expect.poll(() => app(page, (a) => a.current?.title)).toBe(title);
}

test('the switch, the list, and a plan that ended', async ({ browser }) => {
  test.setTimeout(90_000);
  const p = await device(browser, 'Keeper');
  await importSong(p, 'Harbor Riff');
  await importSong(p, 'Second Riff');
  await signIn(p, email);
  // A production build trusts no server key yet (cert.ts): trust the local server's, as dev builds do.
  await app(p, (a) => (a.account.o.dev = true));
  const notice = p.getByTestId('cloud-backup-notice');
  await expect(notice).toBeHidden();
  setBands(true);
  await app(p, (a) => a.account.refresh(true));

  // Told once, without blocking anything.
  await expect(notice).toContainText('Cloud backup is on.');
  await notice.getByRole('button', { name: 'Backup settings' }).click();
  await expect(notice).toBeHidden();
  const dialog = p.locator('dialog[open]');
  const sw = dialog.getByRole('switch', { name: /Back up my songs/ });
  await expect(sw).toBeChecked();
  await dialog.getByRole('button', { name: 'Back up now' }).click();
  await expect(dialog.getByRole('heading', { name: 'Backed-up songs (2)' })).toBeVisible();
  const row = dialog.getByRole('listitem').filter({ hasText: 'Harbor Riff' });
  await expect(row).toContainText(/\d+ KB · backed up .* · on this device/);

  // With copies in the account, Settings → Backup no longer says the songs are only here.
  const sections = dialog.getByRole('navigation', { name: 'Settings sections' });
  await sections.getByRole('button', { name: 'Backup', exact: true }).click();
  await expect(dialog.getByText('Cloud backup keeps copies of your own songs')).toBeVisible();
  await expect(dialog.getByText('Your songs are kept in this browser only.')).toHaveCount(0);
  await sections.getByRole('button', { name: 'Account', exact: true }).click();

  // Off asks first; Cancel changes nothing.
  await sw.click();
  await expect(sw).toBeChecked();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(sw).toBeChecked();
  await sw.click();
  await dialog.getByRole('button', { name: 'Turn off, keep copies' }).click();
  await expect(sw).not.toBeChecked();
  await expect(dialog.getByRole('button', { name: 'Back up now' })).toHaveCount(0);

  // Off survives a restart, and nothing is sent after a change.
  const sent: string[] = [];
  p.on('request', (r) => {
    if (r.url().includes('/api/backup') && !['GET', 'OPTIONS'].includes(r.method())) sent.push(r.method());
  });
  await p.reload();
  await expect.poll(() => app(p, (a) => a.account.status)).toBe('signedIn');
  await app(p, (a) => ((a.account.o.dev = true), a.account.refresh(true)));
  await app(p, (a) => a.removeSong(a.entries.find((e: any) => e.title === 'Harbor Riff')));
  await app(p, (a) => a.cloudBackup.schedule(0));
  await expect(notice).toBeHidden();
  await openSettings(p, 'Account');
  await expect(sw).not.toBeChecked();
  await expect(row).toContainText('not on this device');
  expect(sent).toEqual([]);

  // Its copy can be restored, also after the plan ended.
  setBands(false);
  await app(p, (a) => a.account.refresh(true));
  await expect(dialog.getByText('Backing up needs Bands')).toBeVisible();
  // Pro alone does not include it, and Settings says so instead of showing an error.
  const setPro = (n: number) => sql(`UPDATE accounts SET pro = ${n}, ent_version = ent_version + 1 WHERE email = '${email}'`);
  setPro(1);
  await app(p, (a) => a.account.refresh(true));
  await expect(dialog.getByText('Cloud backup is not part of Pro')).toBeVisible();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  setPro(0);
  await app(p, (a) => a.account.refresh(true));
  await row.getByRole('button', { name: 'Restore Harbor Riff' }).click();
  await expect(dialog.getByText('Restored “Harbor Riff”.')).toBeVisible();
  await expect(row).toContainText('on this device');
  await expect.poll(() => app(p, (a) => a.entries.filter((e: any) => e.title === 'Harbor Riff').length)).toBe(1);

  // Delete one, then the rest.
  await row.getByRole('button', { name: 'Delete Harbor Riff from the backup' }).click();
  await row.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'Backed-up songs (1)' })).toBeVisible();
  await expect(dialog.getByRole('list', { name: 'Kept out of the backup' })).toContainText('Harbor Riff');
  await dialog.getByRole('button', { name: 'Delete all copies…' }).click();
  await expect(dialog.getByRole('group', { name: 'Delete all copies' })).toContainText('keeps deleted copies for 30 days');
  await dialog.getByRole('button', { name: 'Delete the 1 copy' }).click();
  await expect(dialog.getByText('All copies are deleted from the backup.')).toBeVisible();
  await expect(dialog.getByText('Deleted copies (1)')).toBeVisible();
  expect(
    sql(`SELECT s.id FROM backup_songs s JOIN accounts a ON a.id = s.account WHERE a.email = '${email}' AND s.deleted IS NULL`),
  ).toEqual([]);

  // With a plan again, the switch puts everything back once.
  setBands(true);
  await app(p, (a) => a.account.refresh(true));
  await sw.click();
  await expect(sw).toBeChecked();
  await expect(dialog.getByRole('heading', { name: 'Backed-up songs (1)' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Back up again: Harbor Riff' }).click();
  await expect(dialog.getByRole('heading', { name: 'Backed-up songs (2)' })).toBeVisible();
  expect(await app(p, (a) => a.entries.filter((e: any) => e.source === 'imported').length)).toBe(2);
  await p.context().close();
});
