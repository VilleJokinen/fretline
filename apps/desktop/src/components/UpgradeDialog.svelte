<!-- The upgrade prompt for a locked Pro feature (docs/31). Opened by app.requirePro(). -->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { FREE_FEATURES, PRO_FEATURES } from '../account/pro.ts';
  import { checkoutUrl } from '../account/checkout.ts';

  let { app }: { app: App } = $props();

  let dialog: HTMLDialogElement;
  const info = $derived(app.upgradeFor ? PRO_FEATURES[app.upgradeFor] : null);
  const signedIn = $derived(app.account.status === 'signedIn');

  $effect(() => {
    if (app.upgradeFor && !dialog.open) dialog.showModal();
    if (!app.upgradeFor && dialog.open) dialog.close();
  });

  function close() {
    app.upgradeFor = null;
  }
  /** Signed in: straight to checkout, with Settings → Account open behind it to show the new plan. Else sign in first. */
  function getPro() {
    const id = app.account.accountId;
    app.upgradeFor = null;
    if (id) void app.account.openPage(checkoutUrl('pro', id));
    app.settingsPage = 'account';
    app.settingsOpen = true;
  }
</script>

<dialog bind:this={dialog} aria-labelledby="upgrade-title" aria-describedby="upgrade-blurb" oncancel={close} class="upgrade">
  <h2 id="upgrade-title">{info?.name ?? 'Pro'} is part of Pro</h2>
  <p id="upgrade-blurb">{info?.blurb ?? ''}</p>
  <p class="dim">
    Pro is a one-time purchase tied to your account. Your songs and recordings are never locked: existing takes still play and
    export.
  </p>
  <p class="dim">{FREE_FEATURES}</p>
  <div class="buttons">
    <button type="button" onclick={close}>Not now</button>
    <!-- svelte-ignore a11y_autofocus -->
    <button type="button" class="primary" onclick={getPro} autofocus>{signedIn ? 'Get Pro' : 'Sign in or get Pro'}</button>
  </div>
</dialog>

<style>
  .primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-text);
    font-weight: 600;
  }
  dialog {
    width: min(440px, 94vw);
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
    margin: 0 0 8px;
    font-size: 17px;
  }
  p {
    margin: 0 0 10px;
    font-size: 14px;
    line-height: 1.45;
  }
  .dim {
    color: var(--text-dim);
    font-size: 13px;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 6px;
  }
</style>
