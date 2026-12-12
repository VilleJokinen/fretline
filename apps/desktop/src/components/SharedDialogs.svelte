<script lang="ts">
  import type { App } from '../app.svelte.ts';

  let { app }: { app: App } = $props();
  let shareDlg: HTMLDialogElement;
  let joinDlg: HTMLDialogElement;
  let text = $state('');
  let copied = $state(false);
  let removing = $state<string | null>(null);
  const me = $derived(app.shared.members.find((m) => m.id === app.settings.profile.id));

  $effect(() => {
    if (app.shared.shareOpen && !shareDlg.open) {
      copied = false;
      removing = null;
      shareDlg.showModal();
    }
    if (!app.shared.shareOpen && shareDlg.open) shareDlg.close();
  });
  $effect(() => {
    if (app.shared.joinOpen && !joinDlg.open) {
      text = app.shared.pendingLink;
      app.shared.error = null;
      joinDlg.showModal();
    }
    if (!app.shared.joinOpen && joinDlg.open) joinDlg.close();
  });

  function closeShare() {
    app.shared.shareOpen = false;
    app.shared.link = null;
    app.shared.error = null;
  }
  function closeJoin() {
    app.shared.joinOpen = false;
    app.shared.pendingLink = '';
    app.shared.error = null;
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
  <h2 id="sl-title">Share link</h2>
  <p class="sub">Anyone with this link can edit the song while online.</p>
  <div class="field">
    <input type="text" readonly aria-label="Invite link" value={app.shared.link ?? ''} placeholder={app.shared.busy ? 'Making a link…' : ''} onfocus={(e) => e.currentTarget.select()} />
    <button disabled={!app.shared.link} onclick={copy}>{copied ? 'Copied' : 'Copy'}</button>
  </div>
  {#if app.shared.error}<p class="err" role="alert">{app.shared.error}</p>{/if}
  {#if app.shared.members.length}
    <h3>People</h3>
    <ul class="people">
      {#each app.shared.members as m (m.id)}
        <li class:off={!app.shared.online.includes(m.id)}>
          <span class="dot" style:background={m.color}></span>
          <span class="name">{m.name}{m.id === app.settings.profile.id ? ' (you)' : ''}</span>
          <span class="role">{m.role}</span>
          {#if me?.role === 'owner' && m.id !== me.id}
            <span class="rm">
              {#if removing === m.id}
                <span class="ask">Remove {m.name}?</span>
                <button onclick={() => ((removing = null), void app.shared.removeMember(m.id))}>Yes</button>
                <button onclick={() => (removing = null)}>No</button>
              {:else}
                <button aria-label="Remove {m.name}" onclick={() => (removing = m.id)}>Remove</button>
              {/if}
            </span>
          {/if}
        </li>
      {/each}
    </ul>
    <p class="note">Removing someone stops their access at once; their copy on their device stays.</p>
  {/if}
  <div class="actions"><button class="primary" onclick={closeShare}>Close</button></div>
</dialog>

<dialog bind:this={joinDlg} aria-labelledby="sj-title" oncancel={closeJoin}>
  <form onsubmit={(e) => (e.preventDefault(), void app.shared.join(text))}>
    <h2 id="sj-title">Join a shared song</h2>
    <p class="sub">Paste the invite link you were sent.</p>
    <input type="text" bind:value={text} placeholder="https://…" aria-label="Invite link" />
    {#if app.shared.error}<p class="err" role="alert">{app.shared.error}</p>{/if}
    <div class="actions">
      <button type="button" onclick={closeJoin}>Cancel</button>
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
