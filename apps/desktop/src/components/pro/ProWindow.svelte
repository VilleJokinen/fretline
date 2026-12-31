<!--
  A locked Pro feature was pressed (docs/31, app.requirePro): what it does, shown, what else comes with Pro, the price and
  what stays free. Signing in and waiting for the purchase happen here too. Prices and texts are the website's (plans.ts).
-->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { checkoutUrl } from '../../account/checkout.ts';
  import { PRO_ADDS, proPrice } from '../../account/prices.ts';
  import { FREE_FEATURES, PRO_FEATURES, type ProFeature } from '../../account/pro.ts';
  import { focusLead } from '../../platform/focus.ts';
  import Button from '../../ui/Button.svelte';
  import Check from '../../ui/icons/Check.svelte';
  import Window from '../../ui/Window.svelte';
  import SignInForm from '../SignInForm.svelte';
  import ProPicture from './ProPicture.svelte';

  let { app }: { app: App } = $props();
  const account = $derived(app.account);
  const feature = $derived(app.upgradeFor);
  const info = $derived(feature && PRO_FEATURES[feature]);
  const others = $derived((Object.keys(PRO_ADDS) as ProFeature[]).filter((f) => f !== feature).slice(0, 3));
  const price = proPrice();

  const signedIn = $derived(account.status === 'signedIn');
  /** Signing in was asked for: to buy, or because Pro is on the account already. */
  let signing = $state(false);
  const stage = $derived(
    account.pro ? 'have' : !account.hasServer ? 'cannot' : !signedIn && signing ? 'signin' : signedIn && account.awaitingPurchase ? 'waiting' : 'buy',
  );
  $effect.pre(() => {
    void feature;
    signing = false;
  });

  let inside: HTMLElement | undefined = $state();
  let was = '';
  $effect(() => {
    const to = feature ? stage : '';
    if (to && was !== to) focusLead(inside?.closest('dialog'));
    was = to;
  });

  function close() {
    app.upgradeFor = null;
  }
  function getPro() {
    const id = account.accountId;
    if (id) void account.openPage(checkoutUrl('pro', id));
    else signing = true;
  }
  function settings() {
    close();
    app.openSettings('account');
  }
  function onkeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.defaultPrevented || stage !== 'signin') return;
    e.preventDefault();
    signing = false;
  }
</script>

<Window title={info?.heading ?? 'Pro'} look="bare" class="pro" aria-describedby="pro-blurb" open={!!feature} width={760} onclose={close} {onkeydown}>
  {#if feature && info}
    <div class="all" bind:this={inside}>
      <div class="picture"><ProPicture {feature} /></div>
      <div class="body">
        <div class="what">
          <h2>{info.heading}</h2>
          <p id="pro-blurb">{info.blurb} {stage === 'have' ? 'You have it with Pro, and:' : 'Comes with Pro, and so do:'}</p>
          <ul>
            {#each others as f (f)}<li><Check size={15} /><span>{PRO_ADDS[f]}</span></li>{/each}
          </ul>
        </div>
        <div class="deal">
          {#if stage === 'have'}
            <strong class="says" role="status">You have Pro</strong>
            <p>It is on your account, {account.email}, and works offline.</p>
            <Button data-moves kind="main" size="large" onclick={close}>Done</Button>
          {:else if stage === 'cannot'}
            <strong class="says">Not for sale here yet</strong>
            <p>This version has no accounts, and Pro belongs to one.</p>
            <Button size="large" onclick={settings}>Account and plan</Button>
            <Button data-moves kind="plain" size="large" onclick={close}>Not now</Button>
          {:else if stage === 'signin'}
            <SignInForm {app} why="Pro belongs to an account, so it follows you to any computer." />
            <Button data-moves kind="plain" size="large" onclick={() => (signing = false)}>Back</Button>
          {:else}
            <div class="price">{price.now}</div>
            <p>Once, not a subscription.{#if price.later}<br />Launch price, later {price.later}.{/if}</p>
            {#if !app.online}<p class="err" role="alert">You’re offline. Connect to the internet to get Pro.</p>{/if}
            {#if stage === 'waiting'}
              <p role="status">Finish the purchase in your browser, then come back here.</p>
              <Button kind="main" size="large" busy={account.busy} busyWord="Checking" disabled={!app.online} onclick={() => void account.restore()}>I have Pro, check again</Button>
              <Button size="large" disabled={!app.online} onclick={getPro}>Open the shop again</Button>
            {:else}
              <Button kind="main" size="large" disabled={!app.online} onclick={getPro}>Get Pro</Button>
            {/if}
            <Button data-moves kind="plain" size="large" onclick={close}>Not now</Button>
            {#if stage === 'buy'}
              <Button kind="plain" size="small" busy={account.busy} busyWord="Checking" disabled={!app.online} onclick={() => (signedIn ? void account.restore() : (signing = true))}
                >{signedIn ? 'I have Pro, check again' : 'I have Pro, sign in'}</Button
              >
            {/if}
            {#if account.error}<p class="err" role="alert">{account.error}</p>
            {:else if account.notice}<p role="status">{account.notice}</p>{/if}
          {/if}
        </div>
      </div>
      <p class="free">{FREE_FEATURES}</p>
    </div>
  {/if}
</Window>

<style>
  .all {
    display: flex;
    flex-direction: column;
    min-height: 0;
    overflow-y: auto;
  }
  .picture {
    flex: none;
    height: 236px;
    overflow: hidden;
    background: var(--frame);
  }
  .body {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 226px;
    gap: 20px 34px;
    padding: 24px 28px 26px;
  }
  h2 {
    margin: 0 0 6px;
    font-size: 26px;
    font-weight: 700;
    letter-spacing: -0.01em;
    line-height: 1.2;
  }
  p {
    margin: 0;
    color: var(--dim);
    font-size: 13.5px;
    line-height: 1.4;
  }
  .what > p {
    font-size: 15px;
  }
  ul {
    display: grid;
    gap: 8px;
    margin: 12px 0 0;
    padding: 0;
    list-style: none;
    font-weight: 500;
  }
  li {
    display: flex;
    gap: 12px;
    line-height: 1.4;
  }
  li :global(.icon) {
    flex: none;
    margin-top: 3px;
  }
  .deal {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    gap: 6px;
  }
  .price {
    font-size: 34px;
    font-weight: 700;
    line-height: 1.1;
  }
  .says {
    font-size: 17px;
    font-weight: 700;
  }
  .deal > :global(.primary),
  .deal > p + :global(button) {
    margin-top: 10px;
  }
  .deal :global(.signin) {
    margin: 0;
  }
  .deal :global(.signin form) {
    flex-direction: column;
  }
  .deal .err {
    color: var(--danger);
  }
  .free {
    flex: none;
    padding: 13px 28px;
    background: var(--frame);
  }
  @media (max-height: 580px) {
    .picture {
      height: 140px;
    }
  }
  @media (max-width: 640px) {
    .picture {
      height: 190px;
    }
    .body {
      grid-template-columns: minmax(0, 1fr);
      padding: 18px 20px;
    }
    h2 {
      font-size: 21px;
    }
    .free {
      padding: 12px 20px;
    }
  }
</style>
