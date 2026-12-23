<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { notesSummary, progressLabel } from '../runtime/updates.ts';
  import { PRODUCT_NAME } from '../product.ts';

  let { app }: { app: App } = $props();
  const info = $derived(app.update);
  const installing = $derived(app.updateStatus === 'installing');
  const notes = $derived(notesSummary(info?.notes ?? null));
</script>

{#if info}
  <div class="update" role="alert">
    <strong>{PRODUCT_NAME} {info.version} is available</strong>
    <span class="dim">You have {info.currentVersion}.</span>
    {#if notes.length}
      <ul>
        {#each notes as line, i (i)}
          <li>{line}</li>
        {/each}
      </ul>
    {/if}
    {#if installing}
      <p class="dim">
        {app.updateProgress ? `Downloading… ${progressLabel(app.updateProgress)}` : 'Starting download…'} {PRODUCT_NAME} saves your work and restarts when
        it's done.
      </p>
    {:else}
      {#if app.updateError}
        <p class="warn">{app.updateError}</p>
      {/if}
      <div class="actions">
        <button class="primary" onclick={() => app.installUpdate()}>Update and restart</button>
        <button onclick={() => app.dismissUpdate(false)}>Later</button>
        <button onclick={() => app.dismissUpdate(true)}>Skip this version</button>
      </div>
    {/if}
  </div>
{/if}

<style>
  .update {
    position: fixed;
    top: 56px;
    right: 16px;
    z-index: 25;
    width: min(360px, 90vw);
    display: grid;
    gap: 6px;
    padding: 12px 14px;
    border: 1px solid var(--accent);
    border-radius: 10px;
    background: var(--surface);
    box-shadow: 0 6px 24px rgb(0 0 0 / 0.35);
    font-size: 13px;
  }
  .dim,
  ul {
    margin: 0;
    font-size: 12px;
    color: var(--text-dim);
  }
  ul {
    padding-left: 18px;
  }
  .warn {
    margin: 0;
    font-size: 12px;
    color: var(--danger);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 4px;
  }
  .primary {
    border-color: var(--accent);
  }
</style>
