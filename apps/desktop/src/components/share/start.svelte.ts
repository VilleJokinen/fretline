import type { App } from '../../app.svelte.ts';
import { checkoutUrl } from '../../account/checkout.ts';
import { hasBands } from '../../account/prices.ts';
import { readOnlyBand } from './ways.ts';

/** In the order they are taken. */
const ORDER = ['band', 'name', 'account', 'bands', 'share'] as const;
export type Step = (typeof ORDER)[number];
export const STEP_NAMES: Record<Step, string> = { band: 'Band', name: 'Your name', account: 'Sign in', bands: 'Bands', share: 'Share' };

/**
 * Starting a band with a song (docs/29): only the steps that are needed, one at a time. Which band, when there is one
 * already; a name the band sees; an account; Bands for the one who shares. Nothing is sent until the last step.
 */
export class StartFlow {
  name = $state('');
  /** Which band the song goes to: one this device is already in (by room), or '' for a new one. */
  room = $state('');
  at = $state<Step>('share');
  /** The steps this walk has. One that was needed stays in the list when it is done. */
  private walk = $state.raw<ReadonlySet<Step>>(new Set());

  constructor(private readonly app: App) {}

  readonly steps = $derived(ORDER.filter((s) => s === 'share' || this.walk.has(s)));
  readonly signedIn = $derived.by(() => this.app.account.status === 'signedIn');
  /**
   * The server has the last word: a 402 means no Bands whatever the certificate here says. A certificate this build can't
   * check (a dev server, a newer signing key) blocks nothing: sharing is tried and the server answers.
   */
  readonly needsBands = $derived.by(() => {
    const { account, shared } = this.app;
    return this.signedIn && (shared.errorNeeds === 'bands' || (account.cert !== null && !hasBands(account.bandsUntil)));
  });
  readonly into = $derived.by(() => this.app.shared.bands.find((b) => b.room === this.room) ?? null);
  /** Why the chosen band takes no songs now. */
  readonly closed = $derived.by(() => this.into && readOnlyBand(this.app, this.into.base));

  begin(): void {
    const { shared, settings } = this.app;
    this.name = settings.profile.name;
    // Most first bands are one band: the song goes with the others unless asked otherwise.
    this.room = shared.bands[0]?.room ?? '';
    const need = new Set<Step>();
    if (shared.bands.length) need.add('band');
    if (!this.name.trim()) need.add('name');
    if (!this.signedIn) need.add('account').add('bands');
    else if (this.needsBands) need.add('bands');
    this.walk = need;
    this.at = need.has('band') ? 'band' : this.steps.find((s) => !this.isDone(s))!;
  }

  isDone(s: Step): boolean {
    if (s === 'name') return !!this.name.trim();
    if (s === 'account') return this.signedIn;
    if (s === 'bands') return this.signedIn && !this.needsBands;
    return s === 'band' && this.at !== 'band' && ORDER.indexOf(this.at) > 0;
  }

  next(): void {
    if (this.at === 'name') this.saveName();
    const from = this.steps.indexOf(this.at);
    this.at = this.steps.find((s, i) => i > from && !this.isDone(s))!;
  }

  /** One step back. False from the first one: what was done in signing in and paying isn't undone. */
  back(): boolean {
    const to = this.steps.slice(0, this.steps.indexOf(this.at)).findLast((s) => s === 'band' || s === 'name');
    if (to) this.at = to;
    return !!to;
  }

  rename(): void {
    this.walk = new Set(this.walk).add('name');
    this.at = 'name';
  }

  /** Signed in, paid, or the server asked for one of them after all. */
  settle(): void {
    if (this.into && this.at === 'band') return;
    if (this.at === 'account' && this.signedIn) this.next();
    else if (this.at === 'bands' && this.isDone('bands')) this.next();
    else if (this.at === 'bands' || this.at === 'share') {
      const missing = !this.signedIn ? 'account' : this.needsBands ? 'bands' : null;
      if (!missing || missing === this.at) return;
      this.walk = new Set(this.walk).add(missing);
      this.at = missing;
    }
  }

  saveName(): void {
    const n = this.name.trim();
    if (n && n !== this.app.settings.profile.name) this.app.updateSettings((s) => (s.profile.name = n));
  }

  async share(): Promise<void> {
    const entry = this.app.share?.entry;
    if (!entry || this.app.shared.busy) return;
    if (this.into) return this.app.shared.shareSong(entry, this.into.room);
    this.saveName();
    await this.app.shared.shareSong(entry);
  }

  buy(): void {
    const id = this.app.account.accountId;
    if (id) void this.app.account.openPage(checkoutUrl('bands', id));
  }

  async checkAgain(): Promise<void> {
    this.app.shared.errorNeeds = null;
    this.app.shared.error = null;
    await this.app.account.restore();
  }
}
