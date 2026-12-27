<script lang="ts">
  import { untrack } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { parseInvite } from '../shared/client.ts';
  import SignInForm from './SignInForm.svelte';
  import { SMALL_SCREEN_EDIT } from '../platform/screen.ts';
  import { PRODUCT_NAME } from '../product.ts';
  import { escapeCancels } from '../platform/escape.ts';
  import Button from '../ui/Button.svelte';
  import Window from '../ui/Window.svelte';

  /** Move the focus to a question's "No" when it replaces the button that was pressed. */
  const focus = (el: HTMLElement) => el.focus();

  let { app }: { app: App } = $props();
  let text = $state('');
  /** Opened from a link (the browser build): the link itself needn't be on show. */
  let fromLink = $state(false);
  let joinName = $state('');
  let copied = $state<'link' | 'message' | null>(null);
  const invite = $derived(parseInvite(text));
  const signedIn = $derived(app.account.status === 'signedIn');
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const target = $derived(app.shared.about ?? app.shared.conn?.shared);
  let removing = $state<string | null>(null);
  let handing = $state<string | null>(null);
  /** The band of this window: the open song's, or the one whose page it was opened on. */
  const people = $derived(app.shared.targetPeople);
  const me = $derived(people.find((m) => m.id === app.shared.targetMe));
  const fmtDay = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

  $effect(() => {
    if (app.shared.shareOpen && me?.role === 'owner') void app.shared.loadInvites();
  });
  $effect(() => {
    if (app.shared.shareOpen) void app.shared.loadUsage();
  });
  const size = (n: number) => (n >= 1e9 ? `${Number((n / 1e9).toFixed(1))} GB` : `${Math.max(n > 0 ? 1 : 0, Math.round(n / 1e6))} MB`);
  const usage = $derived(app.shared.usage);
  const usedShare = $derived(usage && usage.limit > 0 ? Math.min(1, usage.used / usage.limit) : 0);

  $effect.pre(() => {
    if (app.shared.shareOpen) copied = removing = handing = null;
  });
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

  function closeShare() {
    app.shared.shareOpen = false;
    app.shared.about = null;
    app.shared.link = null;
    app.shared.error = null;
    app.shared.errorNeeds = null;
  }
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
  /** What to paste in the band's group chat. */
  const message = (link: string) => {
    const title = (app.shared.about ?? app.shared.conn?.shared)?.title ?? parseInvite(link)?.title;
    return `Join ${title ? `“${title}”` : 'our song'} on ${PRODUCT_NAME}, so we can edit the tab together and share takes: ${link}\nOpen it in a browser (nothing to install) and sign in with your email. It's free.`;
  };
  async function copy(what: 'link' | 'message') {
    const link = app.shared.link;
    if (!link) return;
    try {
      await navigator.clipboard.writeText(what === 'link' ? link : message(link));
      copied = what;
    } catch {
      app.notify('Couldn’t copy. Select the link and copy it by hand.');
    }
  }
  function send() {
    const link = app.shared.link;
    if (link) void navigator.share({ title: 'Join my band', text: message(link) }).catch(() => {});
  }
  const mailto = (link: string) =>
    `mailto:?subject=${encodeURIComponent(`Join my band on ${PRODUCT_NAME}`)}&body=${encodeURIComponent(message(link))}`;
</script>

<Window title="Invite your band" open={app.shared.shareOpen} width={460} onclose={closeShare}>
  <p class="sub">
    Send this link to your bandmates. They open it in any browser (nothing to install), sign in with their email for free, and they're in. A link
    works for a week, for up to 10 people.
  </p>
  {#if app.shared.readOnly && app.shared.targetOpen}
    <p class="note">This band’s room is read-only until its owner renews Bands. Everyone can still play and copy its songs.</p>
  {/if}
  <div class="field">
    <input type="text" readonly aria-label="Invite link" value={app.shared.link ?? ''} placeholder={app.shared.busy ? 'Making a link…' : 'No link here yet'} onfocus={(e) => e.currentTarget.select()} />
    {#if app.shared.link || app.shared.busy || !target}
      <button disabled={!app.shared.link} onclick={() => void copy('link')}>{copied === 'link' ? 'Copied' : 'Copy link'}</button>
    {:else}
      <button onclick={() => ((copied = null), void app.shared.invite(target.id))}>New link</button>
    {/if}
  </div>
  {#if app.shared.link}
    <div class="send">
      <button class="link" onclick={() => void copy('message')}>{copied === 'message' ? 'Message copied' : 'Copy a message for the group chat'}</button>
      <a class="link" href={mailto(app.shared.link)}>Email it</a>
      {#if canShare}<button class="link" onclick={send}>Send…</button>{/if}
    </div>
  {/if}
  {#if app.shared.error}<p class="err" role="alert">{app.shared.error}</p>{/if}
  {#if usage}
    <div class="usage">
      <div class="usage-row">
        <span>Recordings</span>
        <span class="role">{size(usage.used)} of {size(usage.limit)}{usage.scope === 'band' ? ' for your band' : ''}</span>
      </div>
      <div class="bar" role="meter" aria-label="Recordings used" aria-valuemin="0" aria-valuemax={usage.limit} aria-valuenow={usage.used}>
        <span class:full={usedShare >= 0.9} style:width="{usedShare * 100}%"></span>
      </div>
      {#if usedShare >= 0.9}
        <p class="note">
          {usedShare >= 1 ? 'Your band’s recordings are full.' : 'Your band is close to its limit for recordings.'} Delete old takes to make room for
          new ones.
        </p>
      {/if}
    </div>
  {/if}
  {#if people.length}
    <h3>People</h3>
    <ul class="people">
      {#each people as m (m.id)}
        <li class:off={app.shared.targetOpen && !app.shared.online.includes(m.id)}>
          <span class="dot" style:background={m.color}></span>
          <span class="name">{m.name}{m.id === me?.id ? ' (you)' : ''}</span>
          <span class="role">{m.role}</span>
          {#if me?.role === 'owner' && m.id !== me.id}
            <span
              class="rm"
              use:escapeCancels={() => {
                if (removing !== m.id && handing !== m.id) return false;
                removing = handing = null;
              }}
            >
              {#if removing === m.id}
                <span class="ask">Remove {m.name}?</span>
                <button onclick={() => ((removing = null), void app.shared.removeMember(m.id))}>Yes</button>
                <button use:focus onclick={() => (removing = null)}>No</button>
              {:else if handing === m.id}
                <span class="ask">Make {m.name} the owner?</span>
                <button onclick={() => ((handing = null), void app.shared.transfer(m.id))}>Yes</button>
                <button use:focus onclick={() => (handing = null)}>No</button>
              {:else}
                <button aria-label="Make {m.name} the owner" onclick={() => ((handing = m.id), (removing = null))}>Make owner</button>
                <button aria-label="Remove {m.name}" onclick={() => ((removing = m.id), (handing = null))}>Remove</button>
              {/if}
            </span>
          {/if}
        </li>
      {/each}
    </ul>
    <p class="note">
      Removing someone stops their access at once; their app keeps its last copy as a personal song. A new owner needs an account, and needs Bands
      for the band to keep editing.
    </p>
  {/if}
  {#if me?.role === 'owner' && app.shared.invites?.length}
    <h3>Open invite links</h3>
    <ul class="people">
      {#each app.shared.invites as inv (inv.id)}
        <li>
          <span class="name">{inv.role === 'viewer' ? 'Listen-only link' : 'Link'}</span>
          <span class="role">{inv.uses} {inv.uses === 1 ? 'use' : 'uses'} left · until {fmtDay(inv.expires)}</span>
          <span class="rm"><button onclick={() => void app.shared.revokeInvite(inv.id)}>Revoke</button></span>
        </li>
      {/each}
    </ul>
  {/if}
  {#snippet buttons()}<Button kind="main" onclick={closeShare}>Done</Button>{/snippet}
</Window>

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
  .field {
    display: flex;
    gap: 8px;
  }
  .send {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    margin-top: 8px;
  }
  .link {
    background: none;
    border: 0;
    padding: 0;
    color: var(--ink);
    font-size: 13px;
    cursor: pointer;
    text-decoration: underline;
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
  h3 {
    margin: 16px 0 6px;
    font-size: 14px;
  }
  .people {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .people li {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 0;
    border-top: 1px solid var(--line);
  }
  .people li.off .dot,
  .people li.off .name {
    opacity: 0.45;
  }
  .dot {
    width: 10px;
    height: 10px;
    flex: none;
    border-radius: 50%;
  }
  .role,
  .note {
    color: var(--dim);
    font-size: 12px;
  }
  .note {
    margin: 8px 0 0;
  }
  .usage {
    margin-top: 14px;
    font-size: 13px;
  }
  .usage-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
  }
  .bar {
    margin-top: 5px;
    height: 6px;
    border-radius: 3px;
    background: var(--key2);
    overflow: hidden;
  }
  .bar span {
    display: block;
    height: 100%;
    background: var(--ink);
  }
  .bar span.full {
    background: var(--danger);
  }
  .rm {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
  }
  .err {
    margin: 10px 0 0;
    font-size: 13px;
    color: var(--danger);
  }
</style>
