<!--
  What is wrong with the open shared song, in plain words, with the next step (docs/22, docs/29):
  offline or reconnecting, read-only after Bands lapsed, listen-only, this device lost its key, the
  band's recordings are full. Nothing shows while all is well.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { checkoutUrl } from '../account/checkout.ts';

  let { app }: { app: App } = $props();
  const sh = $derived(app.shared);
  let now = $state(Date.now());
  /** Connecting for more than a moment (a first connect that hangs, or reconnecting). */
  let slow = $state(false);
  let browserOffline = $state(typeof navigator !== 'undefined' && navigator.onLine === false);

  $effect(() => {
    if (sh.state !== 'connecting') return void (slow = false);
    const t = setTimeout(() => (slow = true), 2000);
    return () => clearTimeout(t);
  });
  $effect(() => {
    if (sh.state !== 'offline') return;
    const t = setInterval(() => (now = Date.now()), 1000);
    now = Date.now();
    return () => clearInterval(t);
  });

  const owner = $derived(sh.members.find((m) => m.role === 'owner'));
  const iOwn = $derived(sh.conn?.you?.role === 'owner');
  const viewer = $derived(sh.conn?.you?.role === 'viewer');
  const retryIn = $derived(sh.retryAt ? Math.max(0, Math.ceil((sh.retryAt - now) / 1000)) : null);

  type Kind = 'offline' | 'gone' | 'readOnly' | 'viewer' | 'quota';
  const kind = $derived.by((): Kind | null => {
    if (sh.state === 'gone') return 'gone';
    if (sh.state === 'offline' || (sh.state === 'connecting' && slow)) return 'offline';
    if (sh.state !== 'online') return null;
    if (sh.readOnly) return 'readOnly';
    if (sh.quotaFull) return 'quota';
    if (viewer) return 'viewer';
    return null;
  });

  function signIn() {
    app.settingsPage = 'account';
    app.settingsOpen = true;
  }
  function renew() {
    const id = app.account.accountId;
    if (id) void app.account.openPage(checkoutUrl('bands', id));
    else signIn();
  }
  const copy = () => sh.conn && void sh.copy(sh.conn.shared.id);

  // A phone: the message after joining a band sits over the top of the screen, so it goes when this
  // banner says the connection is down ("Reconnecting" included).
  $effect(() => {
    if (kind === 'offline' && app.toast && untrack(() => app.toast === app.yieldingToast)) untrack(() => app.dismissToast());
  });
</script>

<svelte:window onoffline={() => (browserOffline = true)} ononline={() => (browserOffline = false)} />

{#if kind}
  <div class="shared-banner {kind}" role="status">
    <span class="msg">
      {#if kind === 'offline'}
        {#if sh.state === 'connecting'}
          <strong>Reconnecting to the band…</strong>
        {:else}
          <strong>{browserOffline ? 'This computer is offline.' : 'Can’t reach the band’s server.'}</strong>
        {/if}
        You can still play and practise this song; editing pauses until the connection is back.
        {#if sh.unsent}Your last {sh.unsent === 1 ? 'edit is' : `${sh.unsent} edits are`} kept and sent when you’re back.{/if}
        {#if sh.state === 'offline' && retryIn !== null}<span class="dim">Trying again in {retryIn} s.</span>{/if}
      {:else if kind === 'gone'}
        <strong>{sh.why ?? 'This song isn’t shared with this device any more.'}</strong>
        You can still play the last version you saw here, or make a copy of it.
      {:else if kind === 'readOnly'}
        {#if iOwn}
          <strong>Your Bands has ended, so the band can’t edit its songs.</strong> Everyone can still play, practise and copy them. Renew Bands and
          editing comes back at once.
        {:else}
          <strong>Editing is paused: the band’s subscription has ended.</strong> You can still play, practise and copy this song.
          {owner && owner.id !== sh.myId ? `${owner.name || 'The owner'} can renew it.` : ''}
        {/if}
      {:else if kind === 'quota'}
        <strong>Your band’s recordings are full.</strong> New takes stay on this computer and aren’t shared until you delete some old ones in
        Tracks.
      {:else if kind === 'viewer'}
        <strong>Listen-only:</strong> you can play and practise this song, but not edit it. Ask the owner for an editing invite.
      {/if}
    </span>
    <span class="acts">
      {#if kind === 'offline' && sh.state === 'offline'}
        <button onclick={() => sh.reconnectNow()}>Try now</button>
        <button onclick={copy}>Make a copy</button>
      {:else if kind === 'gone'}
        {#if app.account.status !== 'signedIn'}<button class="primary" onclick={signIn}>Sign in</button>{/if}
        <button onclick={copy}>Make a copy</button>
      {:else if kind === 'readOnly'}
        {#if iOwn}<button class="primary" onclick={renew}>Renew Bands</button>{/if}
        <button onclick={copy}>Make a copy</button>
      {:else if kind === 'quota'}
        <button onclick={() => app.setMode('tracks')}>Open Tracks</button>
        <button onclick={() => (sh.shareOpen = true)}>See usage</button>
      {/if}
    </span>
  </div>
{/if}

<style>
  .shared-banner {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 7px 14px;
    font-size: 13px;
    border-bottom: 1px solid var(--border);
    background: color-mix(in srgb, var(--accent) 10%, var(--surface));
  }
  .shared-banner.offline,
  .shared-banner.gone,
  .shared-banner.quota {
    background: color-mix(in srgb, #d9a21b 14%, var(--surface));
  }
  .shared-banner.viewer {
    background: var(--surface);
  }
  .msg {
    flex: 1;
    min-width: 0;
  }
  .dim {
    color: var(--text-dim);
  }
  .acts {
    display: flex;
    gap: 6px;
    flex: none;
  }
  .acts button {
    padding: 3px 10px;
    font-size: 12px;
  }
  .primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-text);
    font-weight: 600;
  }
</style>
