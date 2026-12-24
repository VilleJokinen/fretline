<!-- The upgrade prompt for a locked Pro feature (docs/31). Opened by app.requirePro(). -->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { FREE_FEATURES, PRO_FEATURES } from '../account/pro.ts';
  import { checkoutUrl } from '../account/checkout.ts';
  import Button from '../ui/Button.svelte';
  import Window from '../ui/Window.svelte';

  let { app }: { app: App } = $props();

  const info = $derived(app.upgradeFor ? PRO_FEATURES[app.upgradeFor] : null);
  const signedIn = $derived(app.account.status === 'signedIn');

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

<Window title="{info?.name ?? 'Pro'} is part of Pro" aria-describedby="upgrade-blurb" open={!!app.upgradeFor} width={440} onclose={close}>
  <p id="upgrade-blurb">{info?.blurb ?? ''}</p>
  <p class="dim">
    Pro is a one-time purchase tied to your account. Your songs and recordings are never locked: existing takes still play and
    export.
  </p>
  <p class="dim">{FREE_FEATURES}</p>
  {#snippet buttons()}
    <Button kind="plain" onclick={close}>Not now</Button>
    <Button kind="main" onclick={getPro} autofocus>{signedIn ? 'Get Pro' : 'Sign in or get Pro'}</Button>
  {/snippet}
</Window>

<style>
  p {
    margin: 0 0 10px;
    font-size: 14px;
    line-height: 1.45;
  }
  p:last-child {
    margin-bottom: 0;
  }
  .dim {
    color: var(--dim);
    font-size: 13px;
  }
</style>
