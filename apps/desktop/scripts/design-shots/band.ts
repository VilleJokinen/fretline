/**
 * A band for the pictures: the local sync server of the end-to-end tests (e2e/sync-server.ts) with three
 * made-up people in one room, two of them leaving a note. Nothing leaves this computer: codes are read from
 * the server's own log and Bands is switched on in its local database.
 */
import type { Browser, Page } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { app, fakeMicrophone, NOW, player, profile, until } from './browser.ts';
import { onEnd } from './cleanup.ts';

const DESKTOP = join(import.meta.dirname, '../..');

export interface Band {
  /** The page of the band's owner, with the shared song open and one bandmate there. */
  owner: Page;
  close(): Promise<void>;
}

export async function startBand(browser: Browser, url: string): Promise<Band> {
  // Its own port and data folder, beside the ones the tests use.
  process.env.E2E_SYNC_PORT ??= '8791';
  process.env.E2E_PORT = new URL(url).port;
  const sync = await import('../../e2e/sync.ts');
  // Its own process group (not on Windows), so that stopping it also stops what it started.
  const windows = process.platform === 'win32';
  const server = spawn(process.execPath, ['e2e/sync-server.ts'], { cwd: DESKTOP, stdio: 'ignore', detached: !windows });
  /** Signals the server and what it started. False when none of them is left. */
  const signal = (name: 'SIGTERM' | 'SIGKILL' | 0) => {
    if (windows) {
      if (name) spawnSync('taskkill', ['/pid', String(server.pid), '/t', '/f']);
      return server.exitCode === null;
    }
    try {
      return process.kill(-server.pid!, name);
    } catch {
      return false;
    }
  };
  const remove = () => rmSync(sync.SYNC_DIR, { recursive: true, force: true });
  // Should the process end without the orderly stop below.
  const atExit = () => {
    signal('SIGKILL');
    remove();
  };
  process.once('exit', atExit);
  /** Stop the server, wait until it has let go of its folder, and remove that. */
  const stop = async () => {
    signal('SIGTERM');
    for (const end = Date.now() + 5000; signal(0) && Date.now() < end;) await Bun.sleep(50);
    signal('SIGKILL');
    await Bun.sleep(100);
    remove();
    process.off('exit', atExit);
  };
  onEnd(stop);
  try {
    for (const end = Date.now() + 120_000; ; await Bun.sleep(200)) {
      const up = await fetch(`${sync.SYNC_URL}/api/auth/key`).then(
        (r) => r.ok,
        () => false,
      );
      if (up) break;
      if (Date.now() > end || server.exitCode !== null) {
        const log = readFileSync(sync.SYNC_LOG, { encoding: 'utf8', flag: 'a+' }).trim();
        throw new Error(`the local sync server didn't start: ${log.split('\n').at(-1)}`);
      }
    }

    /** Point this device at the local server and sign in with the code from its log. */
    const signIn = async (page: Page, name: string, color: string) => {
      const email = `${name.toLowerCase()}@example.test`;
      await app(
        page,
        `a.updateSettings((s) => { s.sharing.server = '${sync.SYNC_URL}'; s.profile.name = '${name}'; s.profile.color = '${color}'; });
         a.account.o.dev = true;
         await a.account.sendCode('${email}');`,
      );
      for (const end = Date.now() + 10_000; !sync.lastCode(email); await Bun.sleep(100))
        if (Date.now() > end) throw new Error(`no sign-in code for ${email}`);
      await app(page, `await a.account.verify('${sync.lastCode(email)!.code}');`);
      await until(page, "a.account.status === 'signedIn'", 10_000);
      return email;
    };

    const owner = await player(browser, url, { noTakes: true });
    const email = await signIn(owner, 'Robin', '#a070d8');
    sync.setBands(email, Date.now() + 30 * 86_400_000);
    await app(owner, 'await a.account.refresh(true); a.shared.start(a.current); await a.shared.shareStarted();');
    await until(owner, "a.shared.state === 'online'", 15_000);

    const join_ = async (name: string, color: string) => {
      await app(owner, 'await a.shared.invite(a.shared.conn.shared.id);');
      const link = await app<string>(owner, 'const link = a.shared.link; a.shared.shareOpen = false; return link;');
      const page = await profile(browser);
      await fakeMicrophone(page);
      await page.clock.setFixedTime(NOW);
      await page.addInitScript(() => localStorage.setItem('fretline.welcomeDone', 'true'));
      await page.goto(url);
      await until(page, 'a.score && a.soundFontReady');
      await signIn(page, name, color);
      await app(page, `await a.shared.join(${JSON.stringify(link)});`);
      await until(page, "a.shared.state === 'online' && a.songData", 15_000);
      return page;
    };
    // Written bar numbers from 0: bar 17 is in the bridge, bar 7 in the first chorus.
    const note = async (page: Page, bar: number, text: string, count: number) => {
      await app(page, `a.shared.addNote(${bar}, null, ${JSON.stringify(text)});`);
      await until(owner, `a.shared.notes.length === ${count}`, 10_000);
    };
    const joni = await join_('Joni', '#5cb85c');
    await note(joni, 6, 'I play the root on 7 here, can you leave the low D out?', 1);
    await joni.context().close();
    const mika = await join_('Mika', '#e07bb5');
    await note(mika, 16, 'Let the last chord ring into the solo.', 2);
    await app(mika, "a.setMode('edit', 0);");
    await until(owner, 'a.shared.online.length === 2 && a.shared.members.length === 3', 10_000);
    await app(owner, 'a.dismissToast(); document.activeElement?.blur();');
    return {
      owner,
      close: async () => {
        await mika.context().close();
        await owner.context().close();
        await stop();
      },
    };
  } catch (e) {
    await stop();
    throw e;
  }
}
