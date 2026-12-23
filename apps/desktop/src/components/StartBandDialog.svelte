<!--
  Start a band (docs/29): what sharing a song does, then each thing it needs in turn: a name the band
  sees, an account (signed in here), Bands for the owner. Nothing is sent until the last step.
-->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { checkoutUrl } from '../account/checkout.ts';
  import { bandsPriceText, hasBands } from '../account/prices.ts';
  import { focusNextStep } from '../platform/focus.ts';
  import SignInForm from './SignInForm.svelte';

  let { app }: { app: App } = $props();
  let dlg: HTMLDialogElement;
  const shared = $derived(app.shared);
  const account = $derived(app.account);
  const entry = $derived(shared.startEntry);
  const signedIn = $derived(account.status === 'signedIn');
  /**
   * The server has the last word: a 402 means no Bands whatever the certificate here says. A
   * certificate this build can't check (a dev server, a newer signing key) blocks nothing: sharing
   * is tried and the server answers.
   */
  const needsBands = $derived(
    signedIn && (shared.errorNeeds === 'bands' || (account.cert !== null && !hasBands(account.bandsUntil))),
  );
  let name = $state('');
  /** Which band the song goes to: one this device is already in (by room), or '' for a new one. */
  let band = $state('');
  const bands = $derived(shared.bands);
  const into = $derived(bands.find((b) => b.room === band) ?? null);

  // A song can't be added to a band whose room is read-only. Its owner's plan says so here; anyone
  // else learns it from the room, when they have it open.
  const ownerLapsed = $derived(into?.base.role === 'owner' && account.cert !== null && !hasBands(account.bandsUntil));
  const closed = $derived(ownerLapsed || (!!into && into.base.role !== 'owner' && shared.readOnly && shared.conn?.shared.room === into.room));

  $effect(() => {
    if (entry && !dlg.open) {
      name = app.settings.profile.name;
      // Most first bands are one band: the song goes with the others unless asked otherwise.
      band = bands[0]?.room ?? '';
      dlg.showModal();
    }
    if (!entry && dlg.open) dlg.close();
  });
  // Signing in here clears an earlier "sign in first".
  $effect(() => {
    if (signedIn && shared.errorNeeds === 'signIn') shared.errorNeeds = null;
  });

  function close() {
    shared.startEntry = null;
    shared.error = null;
    shared.errorNeeds = null;
  }
  function saveName() {
    const n = name.trim();
    if (n && n !== app.settings.profile.name) app.updateSettings((s) => (s.profile.name = n));
  }
  async function share() {
    if (into) return void (await shared.shareStarted(into.room));
    saveName();
    await shared.shareStarted();
  }
  function buy() {
    const id = account.accountId;
    if (id) void account.openPage(checkoutUrl('bands', id));
  }
  async function checkAgain() {
    shared.errorNeeds = null;
    shared.error = null;
    await account.restore();
    await focusNextStep(dlg);
  }
</script>

<dialog bind:this={dlg} aria-labelledby="sb-title" oncancel={close} class="start-band">
  <h2 id="sb-title">Share “{entry?.title}” with your band</h2>
  <ul class="what">
    <li><strong>Edit together, live.</strong> Everyone in the band changes the same tab and sees each other's cursors, like a shared doc.</li>
    <li><strong>Record your part.</strong> Takes you record and notes you pin to bars reach the whole band.</li>
    <li>
      <strong>Nothing to install for them.</strong> Bandmates open your invite link in a browser and sign in with their email. Joining is free.
    </li>
  </ul>
  <p class="sub">
    The song moves to Shared songs. Editing it needs a connection; you can always make a personal copy to work on offline.
  </p>

  {#if bands.length}
    <fieldset class="choose">
      <legend class="step-title">Share it with</legend>
      {#each bands as b (b.room)}
        <label>
          <input type="radio" name="sb-band" value={b.room} bind:group={band} />
          {b.name}
          <span class="sub">· {b.songs} {b.songs === 1 ? 'song' : 'songs'}, same invite link, nothing to set up</span>
        </label>
      {/each}
      <label>
        <input type="radio" name="sb-band" value="" bind:group={band} />
        A new band <span class="sub">· its own invite link and bandmates</span>
      </label>
    </fieldset>
  {/if}

  {#if !into}
  <ol class="steps">
    <li class:done={!!name.trim()}>
      <label>
        <span class="step-title">Your name in the band</span>
        <input type="text" maxlength="40" placeholder="Shown to bandmates" bind:value={name} onchange={saveName} aria-label="Your name in the band" />
      </label>
    </li>
    <li class:done={signedIn}>
      <span class="step-title">Account</span>
      {#if signedIn}
        <span class="sub">Signed in as {account.email}</span>
      {:else}
        <SignInForm {app} why="Sign in so the band's songs follow you to any computer. It's free." />
      {/if}
    </li>
    <li class:done={signedIn && !needsBands}>
      <span class="step-title">Bands</span>
      {#if !signedIn}
        <span class="sub">Sharing needs Bands: {bandsPriceText()} for the whole band. Only you pay; bandmates join free.</span>
      {:else if needsBands}
        <div class="bands">
          <p>
            Sharing songs with your band needs Bands. It's {bandsPriceText()} for the whole band: only the person who shares pays, and everyone
            else joins free.
          </p>
          <p class="sub">If Bands ends, nothing is deleted: everyone can still open, play and copy the band's songs.</p>
          {#if account.awaitingPurchase}
            <p class="sub" role="status">Finish the purchase in your browser, then come back here.</p>
          {/if}
          {#if account.notice && !account.awaitingPurchase}<p class="sub" role="status">{account.notice}</p>{/if}
          <div class="row">
            <button class="primary" onclick={buy} disabled={account.busy || !account.accountId}>Get Bands</button>
            <button onclick={() => void checkAgain()} disabled={account.busy}>I have Bands, check again</button>
          </div>
        </div>
      {:else}
        <span class="sub">You have Bands.</span>
      {/if}
    </li>
  </ol>
  {/if}

  {#if closed}
    <div class="closed" role="status">
      {#if ownerLapsed}
        <p class="sub">Your Bands has ended, so this band is read-only. Renew Bands to add songs to it.</p>
        {#if account.awaitingPurchase}<p class="sub">Finish the purchase in your browser, then come back here.</p>{/if}
        <div class="row">
          <button class="primary" onclick={buy} disabled={account.busy || !account.accountId}>Renew Bands</button>
          <button onclick={() => void checkAgain()} disabled={account.busy}>I have Bands, check again</button>
        </div>
      {:else}
        <p class="sub">This band is read-only until its owner renews Bands, so songs can’t be added to it.</p>
      {/if}
    </div>
  {/if}

  {#if shared.error && !shared.errorNeeds && !closed}<p class="err" role="alert">{shared.error}</p>{/if}
  <div class="actions">
    <button onclick={close}>Cancel</button>
    {#if into}
      <button class="primary" disabled={shared.busy || closed} onclick={() => void share()}>
        {shared.busy ? 'Adding…' : into.name === 'Your band' ? 'Add to your band' : `Add to ${into.name}`}
      </button>
    {:else}
      <button class="primary" disabled={!signedIn || needsBands || shared.busy} onclick={() => void share()}>
        {shared.busy ? 'Sharing…' : 'Share and get invite link'}
      </button>
    {/if}
  </div>
</dialog>

<style>
  dialog {
    width: min(520px, 94vw);
    padding: 20px 24px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--surface);
    color: var(--text);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.5);
  }
  h2 {
    margin: 0 0 10px;
    font-size: 17px;
    overflow-wrap: anywhere;
  }
  .what {
    margin: 0 0 8px;
    padding-left: 18px;
    font-size: 13px;
    display: grid;
    gap: 4px;
  }
  .closed {
    display: grid;
    gap: 6px;
    margin-top: 10px;
  }
  .sub {
    margin: 0;
    color: var(--text-dim);
    font-size: 13px;
  }
  .steps {
    list-style: none;
    margin: 14px 0 0;
    padding: 0;
    counter-reset: step;
  }
  .steps > li {
    counter-increment: step;
    position: relative;
    padding: 10px 0 10px 32px;
    border-top: 1px solid var(--border);
    font-size: 13px;
  }
  .steps > li::before {
    content: counter(step);
    position: absolute;
    left: 0;
    top: 10px;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    border: 1px solid var(--border);
    display: grid;
    place-items: center;
    font-size: 11px;
    color: var(--text-dim);
  }
  .steps > li.done::before {
    content: '✓';
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-text);
  }
  .step-title {
    display: block;
    font-weight: 600;
    margin-bottom: 4px;
  }
  label input[type='text'] {
    width: 100%;
  }
  .choose {
    margin: 14px 0 0;
    padding: 0;
    border: 0;
    display: grid;
    gap: 6px;
    font-size: 13px;
  }
  .choose label {
    display: flex;
    align-items: baseline;
    gap: 6px;
    flex-wrap: wrap;
  }
  .bands p {
    margin: 0 0 6px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 8px;
  }
  .err {
    margin: 10px 0 0;
    font-size: 13px;
    color: var(--danger, #e5534b);
  }
  .actions {
    margin-top: 16px;
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-text);
    font-weight: 600;
  }
</style>
