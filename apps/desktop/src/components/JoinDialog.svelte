<!--
  Joining a band's song with an invite link: pasted, or the one the app was opened with. That one says who invited you to what,
  asks for your name and has Join; on a phone it is the whole screen, before anything else. Whoever isn't signed in does that
  after Join, and is in then.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { escapeCancels } from '../platform/escape.ts';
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
  /** It stays the whole screen while another link is tried. */
  let first = $state(false);
  const full = $derived(first && app.smallScreen);
  /** Join was pressed by someone who has to sign in first: the link it was pressed for. */
  let asked = $state('');
  const signing = $derived(!!asked);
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
  const title = $derived.by(() => {
    if (already) return `You’re in ${band === 'A band' ? 'this band' : midSentence(band)} already`;
    if (signing) return 'Sign in to join';
    if (!fromLink || !invite) return invite ? `Join ${band}` : 'Join a band';
    const what = invite.title ?? (invite.from ? 'their band' : 'a band');
    return invite.from ? `${invite.from} invited you to ${what}` : `You’re invited to ${what}`;
  });
  const trouble = $derived(
    app.shared.error && app.shared.errorNeeds !== 'signIn' ? joinTrouble(app.shared.errorStatus, app.shared.error, invite?.from) : null,
  );

  $effect.pre(() => {
    const open = app.shared.joinOpen;
    untrack(() => {
      // However it was closed: signing in later, for something else, joins nothing.
      asked = '';
      if (!open) return;
      text = app.shared.pendingLink;
      first = fromLink = !!parseInvite(text);
      joinName = app.settings.profile.name;
      app.shared.error = null;
      app.shared.errorNeeds = null;
    });
  });

  // Its shape was there first (public/theme-boot.js).
  delete document.documentElement.dataset.invited;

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
    if (!signedIn) {
      asked = text;
      return focusLead(inside?.closest('dialog'));
    }
    // Signing in brings this window back when it finds a link that waits: not after it was used.
    const link = text;
    if ((await app.shared.join(link)) && app.shared.pendingLink === link) app.shared.pendingLink = '';
    // The button that was pressed is gone when something else has to be done first.
    if (app.shared.joinOpen) void focusNextStep(inside?.closest('dialog'));
  }
  // Signed in: on with what was asked for, unless the account knows the band.
  $effect(() => {
    if (!signing || !signedIn) return;
    untrack(() => {
      const link = asked;
      asked = '';
      if (!app.shared.joinOpen || link !== text) return;
      // When that didn't work, what to do about it.
      if (!already) void join().then(() => inside?.closest('dialog')?.querySelector<HTMLElement>('button.primary:not(:disabled)')?.focus());
    });
  });
  /** From signing in to the name and Join. */
  function back() {
    asked = '';
    focusLead(inside?.closest('dialog'));
  }
  /** Another link than the one that didn't work. */
  function another() {
    // Nor is the old one waiting for the next time someone signs in.
    text = asked = app.shared.pendingLink = '';
    fromLink = false;
    app.shared.error = null;
    app.shared.errorNeeds = null;
    focusLead(inside?.closest('dialog'));
  }
  /** The browser's own way to close it (Back in Chrome on Android) goes a step back too. */
  function cancels(node: HTMLElement) {
    const dialog = node.closest('dialog')!;
    const onCancel = (e: Event) => {
      if (e.target !== dialog || !signing) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      back();
    };
    dialog.addEventListener('cancel', onCancel, true);
    return () => dialog.removeEventListener('cancel', onCancel, true);
  }
  function onkeydown(e: KeyboardEvent) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (already) openIt();
    else if (invite && app.online && !app.shared.busy) void join();
  }
  function openIt() {
    const entry = app.entries.find((e) => e.id === already?.id);
    win.close();
    if (entry) void app.open(entry);
  }
</script>

{#snippet leave()}
  {#if signing}
    <Button data-moves kind="plain" onclick={back}>Back</Button>
  {:else}
    <Button data-moves kind="plain" onclick={closeJoin}>{fromLink && !already ? 'Not now' : 'Cancel'}</Button>
  {/if}
{/snippet}
{#snippet about()}
  <p>
    {#if app.smallScreen}
      It’s a song your band works on together: play it, hear everyone’s takes and leave notes on bars. {SMALL_SCREEN_EDIT} Joining is free, and it works right
      here in your browser.
    {:else}
      It’s a song your band edits together: change the tab live, hear everyone’s takes and practise your part. Joining is free, and it works right here in your
      browser.
    {/if}
  </p>
{/snippet}

<Window
  bind:this={win}
  {title}
  sub={already || signing || fromLink || !invite?.title
    ? undefined
    : invite.from
      ? `${invite.from} invited you to “${invite.title}”`
      : `The song is “${invite.title}”`}
  open={app.shared.joinOpen}
  width={520}
  look={full ? 'full' : 'window'}
  onclose={closeJoin}
>
  <div class="join" bind:this={inside} {@attach cancels} use:escapeCancels={() => (signing ? back() : false)}>
    {#if !fromLink && !signing}
      <Field
        label="Invite link"
        bind:value={text}
        placeholder="https://"
        autocomplete="off"
        error={text.trim() && !invite ? 'That isn’t an invite link. Copy the whole link from the message you were sent.' : undefined}
        hint="Paste the link you were sent."
        oninput={() => (app.shared.error = null)}
        {onkeydown}
      />
    {/if}
    {#if already}
      <p>There is nothing to join: its songs are under Bands. This link is for the others.</p>
    {:else if signing}
      <!-- For a phone's Back. -->
      <button hidden data-layer="click" aria-label="Back" onclick={back}></button>
    {:else}
      {#if fromLink && !full}{@render about()}{/if}
      {#if out}<p class="ink">You were taken out of {band} before. A link made after that lets you in again.</p>{/if}
      {#if fromLink || !app.settings.profile.name.trim() || joinName !== app.settings.profile.name}
        <Field label="Your name in the band" maxlength={40} placeholder="So they know who you are" autocomplete="off" bind:value={joinName} {onkeydown} />
      {/if}
    {/if}
    {#if !already}
      {#if !app.online}
        <p class="err" role="alert">You’re offline. Joining needs a connection: this goes on when you have one.</p>
      {:else if signing}
        <SignInForm {app} why="A code comes by email. It’s free, and it gets you back into the band’s songs on any device." />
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
    {#if !full}{@render leave()}{/if}
    {#if already}
      <Button kind="main" onclick={openIt}>Open {already.title}</Button>
    {:else if trouble?.fix === 'link'}
      <Button data-moves kind="main" onclick={another}>Use another link</Button>
    {:else if !signing}
      <Button kind="main" onclick={() => void join()} disabled={!invite || !app.online} busy={app.shared.busy} busyWord="Joining">{trouble ? 'Try again' : 'Join'}</Button>
    {/if}
    {#if full}
      {@render leave()}
      {#if fromLink && !already && !signing}{@render about()}{/if}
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
