<script lang="ts">
  import type { App } from '../app.svelte.ts';

  let { app }: { app: App } = $props();
  let shareDlg: HTMLDialogElement;
  let joinDlg: HTMLDialogElement;
  let text = $state('');
  let copied = $state(false);
  let removing = $state<string | null>(null);
  let handing = $state<string | null>(null);
  const me = $derived(app.shared.members.find((m) => m.id === app.shared.myId));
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

  $effect(() => {
    if (app.shared.shareOpen && !shareDlg.open) {
      copied = false;
      removing = null;
      handing = null;
      shareDlg.showModal();
    }
    if (!app.shared.shareOpen && shareDlg.open) shareDlg.close();
  });
  $effect(() => {
    if (app.shared.joinOpen && !joinDlg.open) {
      text = app.shared.pendingLink;
      app.shared.error = null;
      app.shared.errorNeeds = null;
      joinDlg.showModal();
    }
    if (!app.shared.joinOpen && joinDlg.open) joinDlg.close();
  });

  function closeShare() {
    app.shared.shareOpen = false;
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
  /** Settings → Account, keeping a pasted invite link for after signing in. */
  function toAccount(keepLink: string | null) {
    if (keepLink !== null) app.shared.pendingLink = keepLink;
    app.shared.shareOpen = app.shared.joinOpen = false;
    app.settingsPage = 'account';
    app.settingsOpen = true;
  }
  async function copy() {
    if (!app.shared.link) return;
    try {
      await navigator.clipboard.writeText(app.shared.link);
      copied = true;
    } catch {
      app.notify('Couldn’t copy. Select the link and copy it by hand.');
    }
  }
</script>

<dialog bind:this={shareDlg} aria-labelledby="sl-title" oncancel={closeShare}>
  <h2 id="sl-title">{app.shared.errorNeeds ? 'Share with your band' : 'Share link'}</h2>
  {#if app.shared.errorNeeds === 'signIn'}
    <p class="sub">Sharing songs with your band needs an account with Bands. Sign in first.</p>
  {:else if app.shared.errorNeeds === 'bands'}
    <p class="sub">
      Sharing songs with your band needs Bands. Your bandmates only need a free account to join. Bands isn’t on sale yet, so there’s nothing to
      buy here for now.
    </p>
  {:else}
    <p class="sub">Anyone with this link can join while it lasts (they sign in to a free account first) and edit the song while online.</p>
    {#if app.shared.readOnly}
      <p class="note">This band’s room is read-only until its owner renews Bands. Everyone can still play and copy its songs.</p>
    {/if}
    <div class="field">
      <input type="text" readonly aria-label="Invite link" value={app.shared.link ?? ''} placeholder={app.shared.busy ? 'Making a link…' : ''} onfocus={(e) => e.currentTarget.select()} />
      {#if app.shared.link || app.shared.busy || !app.shared.conn}
        <button disabled={!app.shared.link} onclick={copy}>{copied ? 'Copied' : 'Copy'}</button>
      {:else}
        <button onclick={() => ((copied = false), void app.shared.invite(app.shared.conn!.shared.id))}>New link</button>
      {/if}
    </div>
    {#if app.shared.error}<p class="err" role="alert">{app.shared.error}</p>{/if}
  {/if}
  {#if usage && !app.shared.errorNeeds}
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
  {#if app.shared.members.length}
    <h3>People</h3>
    <ul class="people">
      {#each app.shared.members as m (m.id)}
        <li class:off={!app.shared.online.includes(m.id)}>
          <span class="dot" style:background={m.color}></span>
          <span class="name">{m.name}{m.id === me?.id ? ' (you)' : ''}</span>
          <span class="role">{m.role}</span>
          {#if me?.role === 'owner' && m.id !== me.id}
            <span class="rm">
              {#if removing === m.id}
                <span class="ask">Remove {m.name}?</span>
                <button onclick={() => ((removing = null), void app.shared.removeMember(m.id))}>Yes</button>
                <button onclick={() => (removing = null)}>No</button>
              {:else if handing === m.id}
                <span class="ask">Make {m.name} the owner?</span>
                <button onclick={() => ((handing = null), void app.shared.transfer(m.id))}>Yes</button>
                <button onclick={() => (handing = null)}>No</button>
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
  <div class="actions">
    {#if app.shared.errorNeeds === 'signIn'}
      <button onclick={closeShare}>Close</button>
      <button class="primary" onclick={() => toAccount(null)}>Sign in…</button>
    {:else}
      <button class="primary" onclick={closeShare}>Close</button>
    {/if}
  </div>
</dialog>

<dialog bind:this={joinDlg} aria-labelledby="sj-title" oncancel={closeJoin}>
  <form onsubmit={(e) => (e.preventDefault(), void app.shared.join(text))}>
    <h2 id="sj-title">Join a shared song</h2>
    <p class="sub">Paste the invite link you were sent.</p>
    <input type="text" bind:value={text} placeholder="https://…" aria-label="Invite link" />
    {#if app.shared.error}<p class="err" role="alert">{app.shared.error}</p>{/if}
    {#if app.shared.errorNeeds === 'signIn'}
      <p class="sub">Joining a band needs a free account, so you get back in from any device by signing in.</p>
    {/if}
    <div class="actions">
      <button type="button" onclick={closeJoin}>Cancel</button>
      {#if app.shared.errorNeeds === 'signIn'}
        <button type="button" onclick={() => toAccount(text)}>Sign in…</button>
      {/if}
      <button class="primary" type="submit" disabled={app.shared.busy || !text.trim()}>{app.shared.busy ? 'Joining…' : 'Join'}</button>
    </div>
  </form>
</dialog>

<style>
  dialog {
    width: min(460px, 94vw);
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
    margin: 0 0 6px;
    font-size: 17px;
  }
  .sub {
    margin: 0 0 12px;
    color: var(--text-dim);
    font-size: 13px;
  }
  .field {
    display: flex;
    gap: 8px;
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
    border-top: 1px solid var(--border);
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
    color: var(--text-dim);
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
    background: var(--border);
    overflow: hidden;
  }
  .bar span {
    display: block;
    height: 100%;
    background: var(--accent);
  }
  .bar span.full {
    background: var(--danger, #e5534b);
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
    color: var(--danger, #e5534b);
  }
  .actions {
    margin-top: 18px;
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-text);
    font-weight: 600;
  }
</style>
