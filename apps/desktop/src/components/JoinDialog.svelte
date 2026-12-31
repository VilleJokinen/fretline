<!-- Joining a band's song with an invite link: pasted, or the one the app was opened with. -->
<script lang="ts">
  import { untrack } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { SMALL_SCREEN_EDIT } from '../platform/screen.ts';
  import { focusLead, focusNextStep } from '../platform/focus.ts';
  import { parseInvite } from '../shared/client.ts';
  import { bandName, midSentence } from '../shared/shared.svelte.ts';
  import Button from '../ui/Button.svelte';
  import Field from '../ui/Field.svelte';
  import Window from '../ui/Window.svelte';
  import { joinTrouble } from './joinTrouble.ts';
  import SignInForm from './SignInForm.svelte';

  let { app }: { app: App } = $props();
  let text = $state('');
  /** Opened from a link (the browser build): the link itself needn't be on show. */
  let fromLink = $state(false);
  let joinName = $state('');
  let win: Window;
  let inside = $state<HTMLElement>();
  const invite = $derived(parseInvite(text));
  const signedIn = $derived(app.account.status === 'signedIn');
  /** This device is in that band already. When it was taken out of it, a newer link lets it in again. */
  const mine = $derived(invite && app.shared.list.find((x) => x.room === invite.room));
  const out = $derived(!!mine && app.shared.shutOut(mine.room));
  const already = $derived(mine && !out ? mine : null);
  const band = $derived(already ? bandName(already) : invite?.from ? `${invite.from}’s band` : 'the band');
  const trouble = $derived(
    app.shared.error && app.shared.errorNeeds !== 'signIn' ? joinTrouble(app.shared.errorStatus, app.shared.error, invite?.from) : null,
  );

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

  $effect(() => {
    if (app.shared.joinOpen) focusLead(untrack(() => inside)?.closest('dialog'));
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
    // The button that was pressed is gone when something else has to be done first.
    if (app.shared.joinOpen) void focusNextStep(inside?.closest('dialog'));
  }
  /** Another link than the one that didn't work. */
  function another() {
    text = '';
    fromLink = false;
    app.shared.error = null;
    app.shared.errorNeeds = null;
    focusLead(inside?.closest('dialog'));
  }
  function openIt() {
    const entry = app.entries.find((e) => e.id === already?.id);
    win.close();
    if (entry) void app.open(entry);
  }
</script>

<Window
  bind:this={win}
  title={already ? `You’re in ${band === 'A band' ? 'this band' : midSentence(band)} already` : invite ? `Join ${band}` : 'Join a band'}
  sub={invite?.title && !already ? (invite.from ? `${invite.from} invited you to “${invite.title}”` : `The song is “${invite.title}”`) : undefined}
  open={app.shared.joinOpen}
  width={520}
  onclose={closeJoin}
>
  <div class="join" bind:this={inside}>
    {#if !fromLink}
      <Field
        label="Invite link"
        bind:value={text}
        placeholder="https://"
        autocomplete="off"
        error={text.trim() && !invite ? 'That isn’t an invite link. Copy the whole link from the message you were sent.' : undefined}
        hint="Paste the link you were sent."
        oninput={() => (app.shared.error = null)}
        onkeydown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          if (already) openIt();
          else if (signedIn && invite && app.online) void join();
        }}
      />
    {/if}
    {#if already}
      <p>There is nothing to join: its songs are under Bands. This link is for the others.</p>
    {:else}
      {#if fromLink}
        <p>
          {#if app.smallScreen}
            It’s a song your band works on together: play it, hear everyone’s takes and leave notes on bars. {SMALL_SCREEN_EDIT} Joining is free, and it
            works right here in your browser.
          {:else}
            It’s a song your band edits together: change the tab live, hear everyone’s takes and practise your part. Joining is free, and it works right
            here in your browser.
          {/if}
        </p>
      {/if}
      {#if out}<p class="ink">You were taken out of {band} before. A link made after that lets you in again.</p>{/if}
      {#if !app.settings.profile.name.trim() || joinName !== app.settings.profile.name}
        <Field label="Your name in the band" maxlength={40} placeholder="So they know who you are" autocomplete="off" bind:value={joinName} />
      {/if}
      {#if !app.online}
        <p class="err" role="alert">You’re offline. Joining needs a connection: this goes on when you have one.</p>
      {:else if !signedIn}
        <SignInForm {app} why="Sign in with your email to join. It’s free, and it gets you back into the band’s songs on any device." />
      {/if}
      {#if trouble && app.online}
        <div class="trouble" role="alert">
          <strong>{trouble.wrong}</strong>
          <span>{trouble.todo}</span>
        </div>
      {/if}
    {/if}
  </div>
  {#snippet buttons()}
    <Button data-moves kind="plain" onclick={closeJoin}>Cancel</Button>
    {#if already}
      <Button kind="main" onclick={openIt}>Open {already.title}</Button>
    {:else if trouble?.fix === 'link'}
      <Button data-moves kind="main" onclick={another}>Use another link</Button>
    {:else if signedIn}
      <Button kind="main" onclick={() => void join()} disabled={!invite || !app.online} busy={app.shared.busy} busyWord="Joining">{trouble ? 'Try again' : 'Join'}</Button>
    {/if}
  {/snippet}
</Window>

<style>
  .join {
    display: grid;
    gap: 14px;
  }
  /* The gap is enough. */
  .join > :global(.signin) {
    margin-top: 0;
  }
  p {
    margin: 0;
    color: var(--dim);
    font-size: 13.5px;
  }
  .ink {
    color: var(--ink);
  }
  .err {
    color: var(--danger);
  }
  .trouble {
    display: grid;
    gap: 2px;
    padding: 12px 14px;
    border-radius: 12px;
    background: var(--key);
    font-size: 13.5px;
  }
  .trouble strong {
    font-size: 14px;
    font-weight: 600;
  }
  .trouble span {
    color: var(--dim);
  }
</style>
