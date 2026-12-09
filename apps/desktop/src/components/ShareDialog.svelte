<script lang="ts">
  import type { App } from '../app.svelte.ts';

  let { app }: { app: App } = $props();
  let dialog: HTMLDialogElement;

  $effect(() => {
    if (app.shareEntry && !dialog.open) dialog.showModal();
    if (!app.shareEntry && dialog.open) dialog.close();
  });

  const takes = $derived(app.shareTakeCount === 1 ? '1 recorded take' : `${app.shareTakeCount} recorded takes`);
</script>

<dialog bind:this={dialog} aria-labelledby="share-title" oncancel={() => (app.shareEntry = null)}>
  <h2 id="share-title">Share {app.shareEntry?.title}</h2>
  <p class="sub">
    Saves one <code>.fretline</code> file to your export folder. Anyone with Fretline can import it like any other song file.
  </p>
  {#if app.shareTakeCount > 0}
    <label class="check">
      <input type="checkbox" bind:checked={app.shareIncludeTakes} />
      Include {takes} (with their offsets)
    </label>
  {:else}
    <p class="sub none">This song has no recorded takes.</p>
  {/if}
  <div class="actions">
    <button onclick={() => (app.shareEntry = null)}>Cancel</button>
    <button class="primary" disabled={app.shareBusy} onclick={() => void app.shareSong()}>{app.shareBusy ? 'Saving…' : 'Share'}</button>
  </div>
</dialog>

<style>
  dialog {
    width: min(440px, 94vw);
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
    overflow-wrap: anywhere;
  }
  .sub {
    margin: 0;
    color: var(--text-dim);
    font-size: 13px;
  }
  .none {
    margin-top: 12px;
  }
  .check {
    display: flex;
    gap: 8px;
    align-items: center;
    margin-top: 14px;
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
