<!--
  Signing in with an emailed code, inside another window (Start a band, Join): the same account flow
  as everywhere (docs/28), without leaving what you were doing. Settings → Account and plan has it too.
-->
<script lang="ts">
  import { focusNextStep } from '../platform/focus.ts';
  import type { App } from '../app.svelte.ts';
  import Button from '../ui/Button.svelte';
  import Field from '../ui/Field.svelte';

  let { app, why }: { app: App; why: string } = $props();
  const account = $derived(app.account);
  let email = $state('');
  let code = $state('');
</script>

<div class="signin">
  <p class="why">{why}</p>
  {#if !account.hasServer}
    <p class="why">Accounts need a sync server. Set one in Settings → Advanced.</p>
  {:else if account.step === 'email'}
    <form
      onsubmit={(e) => {
        e.preventDefault();
        void account.sendCode(email);
      }}
    >
      <Field type="email" autocomplete="email" placeholder="you@example.com" aria-label="Email" bind:value={email} />
      <Button kind="main" type="submit" disabled={!email.trim()} busy={account.busy} busyWord="Sending">Send code</Button>
    </form>
    <p class="fine">We email you a 6-digit code. No password.</p>
  {:else}
    <form
      onsubmit={async (e) => {
        e.preventDefault();
        const dialog = (e.currentTarget as HTMLElement).closest<HTMLElement>('dialog, main');
        if (!(await account.verify(code))) return;
        code = '';
        await focusNextStep(dialog);
      }}
    >
      <!-- svelte-ignore a11y_autofocus -->
      <Field
        inputmode="numeric"
        autocomplete="one-time-code"
        maxlength={8}
        placeholder="6-digit code"
        aria-label="Sign-in code"
        autofocus
        bind:value={code}
      />
      <Button kind="main" type="submit" disabled={code.trim().length < 6} busy={account.busy} busyWord="Signing in">Sign in</Button>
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
    margin-top: 14px;
    padding: 16px;
    border-radius: 14px;
    background: var(--key);
  }
  .why {
    margin: 0 0 10px;
    font-size: 13.5px;
  }
  form {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  /* On a very narrow phone the button goes below, so that the address can be read while it is typed. */
  form > :global(.field) {
    flex: 1 1 160px;
  }
  .fine,
  .err {
    margin: 8px 0 0;
    color: var(--dim);
    font-size: 12.5px;
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--ink);
    font-size: inherit;
    text-decoration: underline;
  }
  .err {
    color: var(--danger);
    font-size: 13.5px;
  }
</style>
