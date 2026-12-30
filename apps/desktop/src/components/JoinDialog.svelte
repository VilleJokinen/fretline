<!-- Joining a band's song with an invite link: pasted, or the one the app was opened with. -->
<script lang="ts">
  import { untrack } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { SMALL_SCREEN_EDIT } from '../platform/screen.ts';
  import { parseInvite } from '../shared/client.ts';
  import Button from '../ui/Button.svelte';
  import Window from '../ui/Window.svelte';
  import SignInForm from './SignInForm.svelte';

  let { app }: { app: App } = $props();
  let text = $state('');
  /** Opened from a link (the browser build): the link itself needn't be on show. */
  let fromLink = $state(false);
  let joinName = $state('');
  const invite = $derived(parseInvite(text));
  const signedIn = $derived(app.account.status === 'signedIn');

  $effect.pre(() => {
    if (!app.shared.joinOpen) return;
    untrack(() => {
      text = app.shared.pendingLink;
      fromLink = !!parseInvite(text);
      joinName = app.settings.profile.name;
      app.shared.error = null;
      app.shared.errorNeeds = null;
    });
  });

  function closeJoin() {
    app.shared.joinOpen = false;
    app.shared.pendingLink = '';
    app.shared.error = null;
    app.shared.errorNeeds = null;
  }
  async function join() {
    const n = joinName.trim();
    if (n && n !== app.settings.profile.name) app.updateSettings((s) => (s.profile.name = n));
    await app.shared.join(text);
  }
</script>

<Window
  title={invite?.from && invite.title ? `${invite.from} invited you to “${invite.title}”` : invite?.title ? `Join “${invite.title}”` : 'Join a shared song'}
  open={app.shared.joinOpen}
  width={460}
  onclose={closeJoin}
>
  {#if fromLink}
    <p class="sub">
      {#if app.smallScreen}
        It's a song your band works on together: play it, hear everyone's takes and leave notes on bars. {SMALL_SCREEN_EDIT} Joining is free, and it
        works right here in your browser.
      {:else}
        It's a song your band edits together: change the tab live, hear everyone's takes and practise your part. Joining is free, and it works right
        here in your browser.
      {/if}
    </p>
  {:else}
    <p class="sub">Paste the invite link you were sent.</p>
    <input
      type="text"
      bind:value={text}
      placeholder="https://…"
      aria-label="Invite link"
      onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), signedIn && invite && void join())}
    />
    {#if text.trim() && !invite}<p class="err">That isn’t an invite link. Copy the whole link from the message you were sent.</p>{/if}
  {/if}
  {#if !app.settings.profile.name.trim() || joinName !== app.settings.profile.name}
    <label class="name">
      <span>Your name in the band</span>
      <input type="text" maxlength="40" placeholder="So they know who you are" bind:value={joinName} aria-label="Your name in the band" />
    </label>
  {/if}
  {#if !signedIn}
    <SignInForm {app} why="Sign in with your email to join. It's free, and it gets you back into the band's songs on any device." />
  {/if}
  {#if app.shared.error && app.shared.errorNeeds !== 'signIn'}<p class="err" role="alert">{app.shared.error}</p>{/if}
  {#snippet buttons()}
    <Button kind="plain" onclick={closeJoin}>Cancel</Button>
    {#if signedIn}
      <Button kind="main" onclick={() => void join()} disabled={!invite} busy={app.shared.busy} busyWord="Joining">Join</Button>
    {/if}
  {/snippet}
</Window>

<style>
  .sub {
    margin: 0 0 12px;
    color: var(--dim);
    font-size: 13px;
  }
  label.name {
    display: grid;
    gap: 4px;
    margin-top: 12px;
    font-size: 13px;
  }
  input[type='text'] {
    flex: 1;
    width: 100%;
    min-width: 0;
  }
  .err {
    margin: 10px 0 0;
    font-size: 13px;
    color: var(--danger);
  }
</style>
