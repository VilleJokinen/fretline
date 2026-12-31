/**
 * A band for the pictures: the local sync server of the end-to-end tests (e2e/sync-server.ts) with three
 * made-up people in one room, two of them leaving a note. Nothing leaves this computer: codes are read from
 * the server's own log and Bands is switched on in its local database.
 */
import type { Browser, Page } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { app, fakeMicrophone, history, NOW, player, profile, until, type Visit } from './browser.ts';
import { onEnd } from './cleanup.ts';
import type { PlayedTakes } from './takes.ts';

const DESKTOP = join(import.meta.dirname, '../..');

export interface Band {
  /** The page of the band's owner, with the shared song open and one bandmate there. */
  owner: Page;
  close(): Promise<void>;
}

/**
 * The band of the website's pictures: two people, both there, nothing written in the margin. The owner has practised the
 * song and has the takes of `visit` in it, and the bandmate has recorded `theirs`.
 */
export interface Pair {
  owner: [name: string, color: string];
  mate: [name: string, color: string];
  visit?: Visit;
  theirs?: PlayedTakes;
  /** Where the bandmate is at work: the bar from 0, and the string. In the bridge if left out. */
  place?: { bar: number; string: number };
}

export async function startBand(browser: Browser, url: string, pair?: Pair): Promise<Band> {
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

    const owner = await player(browser, url, pair?.visit ?? { noTakes: true });
    // The server's clock is today's. The bandmate's take was made the evening before the day the app is shown.
    if (pair)
      await owner.context().routeWebSocket(/\/ws$/, (ws) => {
        const server = ws.connectToServer();
        server.onMessage((m) => ws.send(typeof m === 'string' ? m.replace(/"at":\d{13}/g, `"at":${NOW.getTime() - 83 * 900_000}`) : m));
      });
    const email = await signIn(owner, ...(pair?.owner ?? (['Robin', '#a070d8'] as const)));
    sync.setBands(email, Date.now() + 30 * 86_400_000);
    await app(owner, 'await a.account.refresh(true); await a.shared.shareSong(a.current);');
    await until(owner, "a.shared.state === 'online'", 15_000);

    const join_ = async (name: string, color: string) => {
      await app(owner, 'await a.shared.invite(a.shared.conn.shared.id);');
      const link = await app<string>(owner, 'const link = a.shared.link; a.share = null; return link;');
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
    const close = async (mate: Page) => {
      await mate.context().close();
      await owner.context().close();
      await stop();
    };
    if (pair) {
      const mate = await join_(...pair.mate);
      if (pair.theirs)
        await app(
          mate,
          `const { index, files } = ${JSON.stringify(pair.theirs)};
           const bytes = (base64) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
           for (const [name, base64] of files) await a.recorderBackend.write(a.current.id, name, bytes(base64));
           await a.recorderBackend.write(a.current.id, 'takes.json', new TextEncoder().encode(index));`,
        );
      // Opened again: what was practised and recorded meanwhile is read then.
      await app(owner, `localStorage.setItem('fretline.stats.' + a.current.id, ${JSON.stringify(history())});`);
      for (const page of [mate, owner]) {
        await app(page, "const song = a.current; a.go('home'); await a.open(song);");
        await until(page, "a.score && a.songData && a.shared.state === 'online'", 15_000);
      }
      if (pair.theirs) {
        await until(owner, 'a.rec.takesOf(1).length === 1', 15_000);
        await app(owner, 'await a.rec.choose(1, a.rec.takesOf(1)[0].id);');
      }
      const place = pair.place ?? { bar: 15, string: 1 };
      await app(mate, "a.setMode('edit', 0);");
      await mate.waitForTimeout(800);
      await app(
        mate,
        `a.editor.caret = { ...a.editor.caret, bar: ${place.bar}, beat: 2, string: ${place.string} }; a.runEdit({ kind: 'move', move: 'nextBeat' });`,
      );
      await until(owner, 'a.shared.online.length === 2 && a.shared.members.length === 2', 10_000);
      await app(owner, 'a.dismissToast(); document.activeElement?.blur();');
      return { owner, close: () => close(mate) };
    }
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
      close: () => close(mika),
    };
  } catch (e) {
    await stop();
    throw e;
  }
}
