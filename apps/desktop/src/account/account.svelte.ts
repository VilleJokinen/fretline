// The signed-in state (docs/28 §5, §10). Optional: nothing in the app needs it yet. `pro` is what
// paid features will check; it comes from a signed certificate, so it works offline.

import { setItemMakingRoom, type KeyValueStore } from '../settings/settings.ts';
import { serverUrl, type Session } from '../shared/client.ts';
import { AccountApiError, httpAccountApi, type AccountApi, type SessionInfo } from './api.ts';
import { peekCert, TRUSTED_KEYS, verifyCert, type CertPayload } from './cert.ts';

/** Where the session token is kept: Windows Credential Manager on desktop, localStorage in the browser. */
export interface TokenStore {
  get(name: 'session' | 'revoke'): Promise<string | null>;
  set(name: 'session' | 'revoke', value: string | null): Promise<void>;
  /** Desktop: save the data export as a file and return its path. Browsers download it instead. */
  saveExport?(text: string): Promise<string>;
  /** Desktop: open an https page (checkout, manage plan) in the default browser. Browsers open a tab. */
  openPage?(url: string): Promise<void>;
}

export class LocalTokens implements TokenStore {
  constructor(private readonly storage: Storage = localStorage) {}
  async get(name: 'session' | 'revoke'): Promise<string | null> {
    return this.storage.getItem(`fretline.account.${name}`);
  }
  async set(name: 'session' | 'revoke', value: string | null): Promise<void> {
    if (value === null) this.storage.removeItem(`fretline.account.${name}`);
    else setItemMakingRoom(this.storage, `fretline.account.${name}`, value);
  }
}

export class MemoryTokens implements TokenStore {
  readonly data = new Map<string, string>();
  async get(name: string): Promise<string | null> {
    return this.data.get(name) ?? null;
  }
  async set(name: string, value: string | null): Promise<void> {
    if (value === null) this.data.delete(name);
    else this.data.set(name, value);
  }
}

/** Kept in the settings store under `account` (not secret). */
interface Saved {
  server: string;
  accountId: string;
  email: string;
  cert: string;
  /** Dev builds only: the dev server's public key. */
  devKey?: { kid: string; publicKey: string };
}

const KEY = 'account';
/** Shown at the code step when the server's mail for new addresses is used up, for every address alike. */
export const MAIL_LIMITED =
  'Sign-in emails are nearly used up for today. If you already have an account, a code is on its way. New here? Try again tomorrow.';

function readSaved(v: unknown): Saved | null {
  const r = v as Partial<Saved> | null | undefined;
  if (!r || typeof r.server !== 'string' || typeof r.accountId !== 'string' || typeof r.email !== 'string' || typeof r.cert !== 'string')
    return null;
  return r as Saved;
}

export interface AccountOptions {
  /** The server address from Settings → Advanced (used when signed out). */
  server: () => string;
  /** Shown in the account's device list. */
  deviceLabel: string;
  /** Trust the server's own signing key (dev builds against a local server). */
  dev?: boolean;
  api?: (base: string) => AccountApi;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
  /** After signing in on this device (fetches the account's shared songs; docs/29 §5). */
  signedIn?: () => void;
}

/** Back from the checkout, the purchase can still be on its way from the store: look again after these waits. */
const PURCHASE_WAITS_MS = [2000, 4000, 8000, 15_000, 30_000];
/** Coming back later than this after opening the checkout isn't about a purchase any more. */
const PURCHASE_AWAIT_MS = 3600_000;

export class Account {
  status = $state<'signedOut' | 'signedIn'>('signedOut');
  email = $state('');
  /** The checked certificate; null when there is none or it can't be checked. */
  cert = $state<CertPayload | null>(null);
  sessions = $state<SessionInfo[]>([]);

  // Sign-in and delete forms.
  step = $state<'email' | 'code'>('email');
  pendingEmail = $state('');
  /** The code step is under `MAIL_LIMITED`: no code may be coming. */
  private limited = false;
  deleting = $state(false);
  /** A checkout page was opened and the plan hasn't changed since: the window's focus looks again. */
  awaitingPurchase = $state(false);
  busy = $state(false);
  error = $state('');
  notice = $state('');

  private saved: Saved | null = null;
  private readonly api: (base: string) => AccountApi;
  private readonly now: () => number;
  private readonly wait: (ms: number) => Promise<void>;
  /** The page opened last: when, and the plan at the time. `purchase`: a checkout, not the plan's page. */
  private opened: { at: number; plan: string; purchase: boolean } | null = null;
  private looking = false;

  constructor(
    private readonly store: KeyValueStore,
    private readonly tokens: TokenStore,
    private readonly o: AccountOptions,
  ) {
    this.api = o.api ?? ((base) => httpAccountApi(base));
    this.now = o.now ?? (() => Date.now());
    this.wait = o.wait ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** Owns Pro, by a certificate signed for this account. */
  get pro(): boolean {
    return !!this.cert?.pro && this.cert.sub === this.saved?.accountId;
  }

  /** The signed-in account's id (for checkout links), or null. */
  get accountId(): string | null {
    return this.status === 'signedIn' ? (this.saved?.accountId ?? null) : null;
  }

  /**
   * Restore purchase: fetch a fresh certificate now and say what it holds. For after a checkout,
   * a purchase on another device, or a refund.
   */
  async restore(): Promise<void> {
    this.error = this.notice = '';
    if (this.status !== 'signedIn') return;
    this.busy = true;
    try {
      const token = await this.tokens.get('session').catch(() => null);
      if (!this.saved || !token) return;
      const api = this.api(this.saved.server);
      if (this.o.dev && (!this.saved.devKey || !this.cert)) await this.fetchDevKey(api);
      const cert = await api.cert(token);
      const checked = await this.setCert(cert);
      // Signed by a key this build doesn't know (an old app, or a dev server): the purchase is
      // there, so say so instead of "no purchase found".
      const claimed = peekCert(cert);
      const more = (claimed?.pro && !this.pro) || (claimed?.bandsUntil ?? 0) > Math.max(this.now(), this.bandsUntil ?? 0);
      if (!checked && more) {
        this.error =
          'Your purchase is on your account, but this version of the app can’t check it. Update the app, then Restore purchase again.';
        return;
      }
      const bands = this.bandsUntil !== null && this.bandsUntil > this.now();
      this.notice =
        this.pro || bands
          ? `Up to date: ${[this.pro ? 'Pro' : '', bands ? 'Bands' : ''].filter(Boolean).join(' and ')} on this account.`
          : `No purchase found for ${this.email}. If you bought with another address, sign in with that one.`;
    } catch (e) {
      if (e instanceof AccountApiError && e.status === 401) {
        await this.clearLocal();
        this.notice = 'You were signed out. Sign in again to restore your purchase.';
      } else if (e instanceof AccountApiError && e.status === 0)
        this.error = "Can't reach the server. Pro keeps working offline; try again when you're online.";
      else this.fail(e);
    } finally {
      this.busy = false;
    }
  }

  get bandsUntil(): number | null {
    return this.cert?.sub === this.saved?.accountId ? (this.cert?.bandsUntil ?? null) : null;
  }

  /** The server the account lives on, or the one sign-in would use. Throws if none is set. */
  serverAddress(): string {
    return this.saved?.server ?? serverUrl(this.o.server());
  }

  get hasServer(): boolean {
    try {
      this.serverAddress();
      return true;
    } catch {
      return false;
    }
  }

  private trusted(): Record<string, string> {
    const d = this.o.dev ? this.saved?.devKey : undefined;
    return d ? { ...TRUSTED_KEYS, [d.kid]: d.publicKey } : { ...TRUSTED_KEYS };
  }

  /** Take a certificate from the server. Null when this build can't check it. */
  private async setCert(cert: string): Promise<CertPayload | null> {
    const checked = await verifyCert(cert, this.trusted());
    if (!checked && this.cert && this.cert.sub === this.saved?.accountId) {
      // Signed with a newer key than this build knows: the last good one stays, or an app that isn't
      // up to date would lose the Pro it has. Not when Pro was taken back.
      const claimed = peekCert(cert);
      if (claimed?.sub === this.cert.sub && (claimed.pro || !this.cert.pro)) return null;
    }
    // Answers can arrive out of order (sign-in starts a refresh of its own): an older certificate must
    // not undo a purchase. Older on both counts, so a server set back to a backup is still believed.
    if (checked && this.cert && checked.sub === this.cert.sub && checked.ver < this.cert.ver && checked.iat <= this.cert.iat)
      return this.cert;
    if (this.saved) {
      this.saved = { ...this.saved, cert };
      this.store.set(KEY, this.saved);
    }
    this.cert = checked;
    return checked;
  }

  private fail(e: unknown): void {
    this.error = e instanceof Error ? e.message : 'Something went wrong.';
  }

  /** Read the saved state; then refresh from the server in the background when due. */
  async load(): Promise<void> {
    await this.store.load?.(KEY);
    this.saved = readSaved(this.store.get(KEY));
    // Undefined: the credential store can't be read right now. That isn't "signed out".
    const token = await this.tokens.get('session').catch(() => undefined);
    if (this.saved && token !== null) {
      this.status = 'signedIn';
      this.email = this.saved.email;
      this.cert = await verifyCert(this.saved.cert, this.trusted());
      void this.refresh(false);
    } else if (this.saved || token) {
      await this.clearLocal();
    }
    void this.retryRevoke();
  }

  /** Fetch a fresh certificate (when due, or `force`) and the device list. Offline changes nothing. */
  async refresh(force = true): Promise<void> {
    const token = await this.tokens.get('session').catch(() => null);
    if (!this.saved || !token) return;
    const due = force || !this.cert || this.now() >= (peekCert(this.saved.cert)?.refreshAfter ?? 0);
    const api = this.api(this.saved.server);
    try {
      if (this.o.dev && (!this.saved.devKey || !this.cert)) await this.fetchDevKey(api);
      if (due) await this.setCert(await api.cert(token));
      if (force) this.sessions = (await api.me(token)).sessions;
    } catch (e) {
      if (e instanceof AccountApiError && e.status === 401) {
        await this.clearLocal();
        this.notice = 'You were signed out. Sign in again to use Pro.';
      }
    }
  }

  private async fetchDevKey(api: AccountApi): Promise<void> {
    if (!this.saved) return;
    this.saved = { ...this.saved, devKey: await api.key() };
    this.store.set(KEY, this.saved);
  }

  async sendCode(emailIn: string): Promise<void> {
    const email = emailIn.trim().toLowerCase();
    this.error = this.notice = '';
    this.busy = true;
    try {
      const sent = await this.api(this.serverAddress()).start(email, 'signin');
      this.pendingEmail = email;
      this.step = 'code';
      this.limited = !!sent?.limited;
      this.notice = this.limited ? MAIL_LIMITED : `We sent a code to ${email}.`;
    } catch (e) {
      this.fail(e);
    } finally {
      this.busy = false;
    }
  }

  async verify(code: string): Promise<boolean> {
    this.error = '';
    // Stays through a wrong code: without it the form would say a code was sent.
    this.notice = this.limited ? MAIL_LIMITED : '';
    this.busy = true;
    try {
      const server = this.serverAddress();
      const api = this.api(server);
      const r = await api.verify(this.pendingEmail, code.replace(/\s+/g, ''), this.o.deviceLabel);
      await this.tokens.set('session', r.token);
      this.saved = { server, accountId: r.account.id, email: r.account.email, cert: r.cert };
      this.store.set(KEY, this.saved);
      if (this.o.dev) await this.fetchDevKey(api).catch(() => {});
      await this.setCert(r.cert);
      this.email = r.account.email;
      this.status = 'signedIn';
      this.step = 'email';
      this.pendingEmail = '';
      this.limited = false;
      this.notice = '';
      void this.refresh(true);
      this.o.signedIn?.();
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    } finally {
      this.busy = false;
    }
  }

  cancelCode(): void {
    this.limited = false;
    this.step = 'email';
    this.error = this.notice = '';
  }

  /** The session to send to the sync server, when signed in. */
  async session(): Promise<Session | null> {
    if (this.status !== 'signedIn' || !this.saved) return null;
    const token = await this.tokens.get('session').catch(() => null);
    return token ? { server: this.saved.server, token } : null;
  }

  private async clearLocal(): Promise<void> {
    this.saved = null;
    this.store.set(KEY, null);
    await this.tokens.set('session', null).catch(() => {});
    this.status = 'signedOut';
    this.email = '';
    this.cert = null;
    this.sessions = [];
    this.deleting = false;
    this.opened = null;
    this.awaitingPurchase = false;
  }

  /** Sign out here (or everywhere). Local state goes at once; an offline revoke is retried later. */
  async signOut(all = false): Promise<void> {
    this.error = this.notice = '';
    const token = await this.tokens.get('session').catch(() => null);
    const server = this.saved?.server;
    if (all && token && server) {
      this.busy = true;
      try {
        await this.api(server).signOut(token, true);
      } catch (e) {
        if (!(e instanceof AccountApiError && e.status === 401)) {
          this.fail(e);
          return;
        }
      } finally {
        this.busy = false;
      }
      await this.clearLocal();
      return;
    }
    await this.clearLocal();
    if (token && server) {
      try {
        await this.api(server).signOut(token, false);
      } catch (e) {
        if (e instanceof AccountApiError && e.status === 0) await this.tokens.set('revoke', `${server} ${token}`).catch(() => {});
      }
    }
  }

  private async retryRevoke(): Promise<void> {
    const pending = await this.tokens.get('revoke').catch(() => null);
    if (!pending) return;
    const [server, token] = pending.split(' ');
    try {
      await this.api(server!).signOut(token!, false);
    } catch (e) {
      if (e instanceof AccountApiError && e.status === 0) return;
    }
    await this.tokens.set('revoke', null).catch(() => {});
  }

  /** Open a checkout or plan page (docs/31): the default browser on desktop, a new tab in the browser build. */
  async openPage(url: string, purchase = true): Promise<void> {
    this.error = '';
    this.awaitingPurchase = purchase;
    this.opened = { at: this.now(), plan: this.plan(), purchase };
    try {
      if (this.tokens.openPage) await this.tokens.openPage(url);
      else {
        // Not the 'noopener' feature: with it, window.open always returns null and success can't be told.
        const w = window.open(url, '_blank');
        if (!w) throw new Error(`Couldn't open a new tab. Open ${url} yourself.`);
        w.opener = null;
      }
    } catch (e) {
      this.fail(e);
    }
  }

  /** What the server last said is on the account, whether or not this build can check it. */
  private plan(): string {
    const c = this.saved ? peekCert(this.saved.cert) : null;
    return `${c?.pro ?? false} ${c?.bandsUntil ?? null}`;
  }

  /**
   * Back in the app after a checkout or plan page was opened: see whether the plan changed. After a
   * checkout, keep looking for a minute, and again each time the window gets focus: the user may only
   * be looking in while paying, and the store tells the server about a purchase a little later.
   */
  async backFromCheckout(): Promise<void> {
    const opened = this.opened;
    if (!opened || this.looking || this.status !== 'signedIn') return;
    if (!opened.purchase) {
      this.opened = null;
      return this.refresh(true);
    }
    this.looking = true;
    try {
      for (const ms of [0, ...PURCHASE_WAITS_MS]) {
        if (ms) await this.wait(ms);
        if (this.opened !== opened || this.status !== 'signedIn') return;
        const token = await this.tokens.get('session').catch(() => null);
        const cert =
          token && this.saved
            ? await this.api(this.saved.server)
                .cert(token)
                .catch(() => null)
            : null;
        const now = cert && peekCert(cert);
        if (now && `${now.pro} ${now.bandsUntil}` !== opened.plan) {
          this.opened = null;
          this.awaitingPurchase = false;
          return await this.restore();
        }
      }
      if (this.now() - opened.at > PURCHASE_AWAIT_MS) {
        this.opened = null;
        this.awaitingPurchase = false;
      }
    } finally {
      this.looking = false;
    }
  }

  /** Everything the server keeps about the account, as JSON text. */
  async exportData(): Promise<string | null> {
    this.error = '';
    const token = await this.tokens.get('session').catch(() => null);
    if (!this.saved || !token) return null;
    try {
      return JSON.stringify(await this.api(this.saved.server).exportData(token), null, 2);
    } catch (e) {
      this.fail(e);
      return null;
    }
  }

  /** Save the export: a file in Downloads on desktop, a download in the browser. */
  async downloadData(): Promise<void> {
    this.notice = '';
    const text = await this.exportData();
    if (text === null) return;
    try {
      if (this.tokens.saveExport) {
        this.notice = `Saved to ${await this.tokens.saveExport(text)}.`;
        return;
      }
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: 'account-data.json' });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      this.fail(e);
    }
  }

  async startDelete(): Promise<void> {
    this.error = this.notice = '';
    const token = await this.tokens.get('session').catch(() => null);
    if (!this.saved || !token) return;
    this.busy = true;
    try {
      await this.api(this.saved.server).start(this.saved.email, 'delete', token);
      this.deleting = true;
      this.notice = `We sent a code to ${this.saved.email}.`;
    } catch (e) {
      this.fail(e);
    } finally {
      this.busy = false;
    }
  }

  async confirmDelete(code: string): Promise<boolean> {
    this.error = this.notice = '';
    const token = await this.tokens.get('session').catch(() => null);
    if (!this.saved || !token) return false;
    this.busy = true;
    try {
      await this.api(this.saved.server).deleteAccount(token, code.replace(/\s+/g, ''));
      await this.clearLocal();
      this.notice = 'Your account is deleted. Your songs are still here.';
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    } finally {
      this.busy = false;
    }
  }

  cancelDelete(): void {
    this.deleting = false;
    this.error = this.notice = '';
  }
}
