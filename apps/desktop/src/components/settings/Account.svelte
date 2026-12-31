<!--
  Settings → Account and plan (docs/28 §10, docs/31): signing in, what is bought, the devices, and the account's data. The
  checkout opens in the browser; coming back to the window fetches the new certificate.
-->
<script lang="ts">
  import { checkoutUrl, manageUrl, type Plan } from '../../account/checkout.ts';
  import type { App } from '../../app.svelte.ts';
  import { escapeCancels } from '../../platform/escape.ts';
  import Button from '../../ui/Button.svelte';
  import WifiSlash from '../../ui/icons/WifiSlash.svelte';
  import Notice from '../../ui/Notice.svelte';
  import SignInForm from '../SignInForm.svelte';
  import Group from './Group.svelte';
  import PartButton from './PartButton.svelte';
  import Row from './Row.svelte';
  import Says from './Says.svelte';
  import { view } from './view.svelte.ts';

  let { app }: { app: App } = $props();
  const account = $derived(app.account);
  const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

  const bandsActive = $derived(account.bandsUntil !== null && account.bandsUntil > Date.now());
  const ended = $derived(account.bandsUntil !== null && !bandsActive);
  const plan = $derived([account.pro ? 'Pro' : '', bandsActive ? `Bands until ${day(account.bandsUntil!)}` : ''].filter(Boolean).join(' · ') || 'Free');
  $effect(() => {
    if (account.status === 'signedIn') void account.refresh(true);
  });

  function buy(p: Plan) {
    const id = account.accountId;
    if (id) void account.openPage(checkoutUrl(p, id));
  }
  function manage() {
    const id = account.accountId;
    if (id) void account.openPage(manageUrl(id), false);
  }

  let deleteCode = $state('');
  /** Move the focus into the question that replaced the button that was pressed. */
  const focus = (el: HTMLElement) => el.focus();
</script>

{#if view.part === 'account/devices' && account.status === 'signedIn'}
  {#each account.sessions as s (s.id)}
    <Row title="{s.label}{s.current ? ' (this one)' : ''}" sub="Signed in {day(s.created)} · last used {day(s.lastUsed)}" />
  {:else}
    <p>The list comes from the server, which can’t be reached now.</p>
  {/each}
  <div class="acts"><Button kind="danger" onclick={() => void account.signOut(true)} disabled={account.busy}>Sign out everywhere</Button></div>
  <Says {account} />
{:else if view.part === 'account/delete' && account.status === 'signedIn'}
  {#if bandsActive}
    <!-- The store bills Bands on its own: deleting the account here doesn't stop the renewal. -->
    <p class="warn">
      You have Bands until {day(account.bandsUntil!)}. Deleting your account doesn't cancel it with the store: cancel it first under
      <button class="link" onclick={manage}>Manage subscription</button>, or it renews.
    </p>
  {/if}
  <p>Deletes your account, including your backup. Songs on this device stay.</p>
  <p>
    Shared songs you own pass to the bandmate with an account who has been there longest, editors first. One where nobody else has an account is
    deleted, recordings included. What you added stays with the band. To choose who takes over, open the song's
    Share window first, then Who can edit, and press Make owner.
  </p>
  {#if account.deleting}
    <p>
      Enter the code we mailed you to delete your account. Your songs on this device stay, and so does everything that works without an account.
      Purchase records and server backups are kept as the privacy policy says.
    </p>
    <form
      class="acts"
      use:escapeCancels={() => account.cancelDelete()}
      onsubmit={async (e) => {
        e.preventDefault();
        if (!(await account.confirmDelete(deleteCode))) return;
        deleteCode = '';
        view.back();
      }}
    >
      <input
        class="code"
        type="text"
        inputmode="numeric"
        autocomplete="one-time-code"
        maxlength="8"
        placeholder="6-digit code"
        aria-label="Delete code"
        bind:value={deleteCode}
        use:focus
      />
      <Button kind="danger" type="submit" disabled={account.busy || deleteCode.trim().length < 6}>Delete my account</Button>
      <Button data-moves kind="plain" onclick={() => account.cancelDelete()}>Cancel</Button>
    </form>
  {:else}
    <div class="acts"><Button kind="danger" onclick={() => void account.startDelete()} disabled={account.busy}>Mail me a code to delete it</Button></div>
  {/if}
  <Says {account} />
{:else}
  {#if !app.online}
    <Notice title="You’re offline" icon={WifiSlash}>
      {account.status === 'signedIn' ? 'The plan you have keeps working. Changes to it and to the account wait for the connection.' : 'Signing in waits for the connection.'}
    </Notice>
  {/if}
  {#if account.status === 'signedIn'}
    <Row title={account.email} sub="Plan: {plan}">
      <Button onclick={() => void account.signOut()} disabled={account.busy}>Sign out</Button>
    </Row>
    <Group title="Plan">
      <Row
        title="Pro"
        sub={account.pro
          ? 'Yours on every computer you sign in on, and it keeps working offline.'
          : 'Adds recording and takes, transcription, WAV export, and practice history and stats. One payment, yours to keep.'}
        wide
      >
        {#if !account.pro}<Button kind="main" onclick={() => buy('pro')} disabled={account.busy || !account.accountId}>Get Pro</Button>{/if}
      </Row>
      <Row
        title="Bands"
        sub={bandsActive
          ? `Yours until ${day(account.bandsUntil!)}. It renews with the store until you cancel it there.`
          : ended
            ? `Ended on ${day(account.bandsUntil!)}. Your band can play and copy its songs, but not edit them until you renew.`
            : "Hosts your band's shared songs for the whole band and backs up your own songs, paid yearly or monthly."}
        wide
      >
        {#if account.pro || account.bandsUntil !== null}<Button kind={bandsActive ? 'quiet' : 'plain'} onclick={manage} disabled={!account.accountId}>Manage subscription</Button>{/if}
        {#if !bandsActive}
          <Button kind={account.pro ? 'main' : 'quiet'} onclick={() => buy('bands')} disabled={account.busy || !account.accountId}>{ended ? 'Renew Bands' : 'Get Bands'}</Button>
        {/if}
      </Row>
      <Row title="Bought already?" sub="After a purchase on another computer, or when the plan here looks wrong" wide>
        <Button onclick={() => void account.restore()} disabled={account.busy}>Restore purchase</Button>
      </Row>
    </Group>
    {#if account.awaitingPurchase}<p role="status">Finish the purchase in your browser. The plan updates when you come back here.</p>{/if}
    <Says {account} />
    <Group title="Your account">
      <Row title="Signed-in devices" sub={account.sessions.length ? String(account.sessions.length) : undefined}>
        {#snippet children(ids)}<PartButton part="account/devices" describedby={ids.title}>Show</PartButton>{/snippet}
      </Row>
      {#if app.online}
        <Row title="Cloud backup" sub="Copies of your own songs, kept in your account">
          {#snippet children(ids)}<Button aria-describedby={ids.title} onclick={() => view.go('backup')}>Open Backup</Button>{/snippet}
        </Row>
      {/if}
      <Row title="Your data" sub="Everything the server keeps about you, or an end to it" wide>
        <PartButton kind="danger" part="account/delete">Delete account</PartButton>
        <Button onclick={() => void account.downloadData()} disabled={account.busy}>Download my data</Button>
      </Row>
    </Group>
  {:else}
    {#if !account.hasServer}
      <p>
        Optional. An account is only needed for Pro and Bands. Everything else works without one. Sign-in isn't available in this version yet. If
        you run your own sync server, enter its address under
        <button class="link" onclick={() => view.go('advanced/server')}>Advanced</button>.
      </p>
    {:else}
      <SignInForm
        {app}
        why="Optional. An account is only needed for Pro and Bands. Everything else works without one. To get Pro or Bands, sign in first: the purchase is tied to your account, so it works on every computer you sign in on."
      />
    {/if}
    {#if account.notice && account.step === 'email'}<p class="ok" role="status">{account.notice}</p>{/if}
  {/if}
  <Group title="Privacy">
    <p>
      The server keeps your email address, what you own, the devices you signed in on and any copies of your songs that cloud backup made, in the EU.
      Sign-in mail is sent through Resend. Download your data or delete your account here at any time.
    </p>
  </Group>
{/if}

<style>
  .code {
    width: 10em;
    height: 36px;
    letter-spacing: 0.1em;
  }
</style>
