<!--
  Signing in with an emailed code, inside another dialog (Start a band, Join): the same account flow
  as Settings → Account (docs/28), without leaving what you were doing.
-->
<script lang="ts">
  import { focusNextStep } from '../platform/focus.ts';
  import type { App } from '../app.svelte.ts';

  let { app, why }: { app: App; why: string } = $props();
  const account = $derived(app.account);
  let email = $state('');
  let code = $state('');
</script>

<div class="signin">
  <p class="why">{why}</p>
  {#if !account.hasServer}
    <p class="why">Accounts need a sync server. Set one in Settings → Sharing.</p>
  {:else if account.step === 'email'}
    <form
      onsubmit={(e) => {
        e.preventDefault();
        void account.sendCode(email);
      }}
    >
      <input type="email" autocomplete="email" placeholder="you@example.com" aria-label="Email" bind:value={email} />
      <button class="primary" type="submit" disabled={account.busy || !email.trim()}>{account.busy ? 'Sending…' : 'Send code'}</button>
    </form>
    <p class="fine">We email you a 6-digit code. No password.</p>
  {:else}
    <form
      onsubmit={async (e) => {
        e.preventDefault();
        const dialog = (e.currentTarget as HTMLElement).closest('dialog');
        if (!(await account.verify(code))) return;
        code = '';
        await focusNextStep(dialog);
      }}
    >
      <!-- svelte-ignore a11y_autofocus -->
      <input
        type="text"
        inputmode="numeric"
        autocomplete="one-time-code"
        maxlength="8"
        placeholder="6-digit code"
        aria-label="Sign-in code"
        autofocus
        bind:value={code}
      />
      <button class="primary" type="submit" disabled={account.busy || code.trim().length < 6}>Sign in</button>
    </form>
    <p class="fine">
      {account.notice || `We sent a code to ${account.pendingEmail}.`}
      <button class="link" type="button" onclick={() => void account.sendCode(account.pendingEmail)} disabled={account.busy}>Send a new code</button>
      ·
      <button class="link" type="button" onclick={() => account.cancelCode()}>Use another address</button>
    </p>
  {/if}
  {#if account.error}<p class="err" role="alert">{account.error}</p>{/if}
</div>

<style>
  .signin {
    margin-top: 12px;
    padding: 12px;
    border: 1px solid var(--border);
    border-radius: 8px;
  }
  .why {
    margin: 0 0 8px;
    font-size: 13px;
  }
  form {
    display: flex;
    gap: 8px;
  }
  input {
    flex: 1;
    min-width: 0;
  }
  .fine {
    margin: 6px 0 0;
    font-size: 12px;
    color: var(--text-dim);
  }
  .link {
    background: none;
    border: 0;
    padding: 0;
    color: var(--accent);
    font-size: 12px;
    cursor: pointer;
  }
  .err {
    margin: 8px 0 0;
    font-size: 13px;
    color: var(--danger, #e5534b);
  }
  .primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-text);
    font-weight: 600;
  }
</style>
