<script lang="ts">
  import { tick } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import type { RecordSession } from '../recording/session.svelte.ts';

  // A browser that won't store a take (full storage) leaves it in memory only: this stays until it is dealt with.
  let { app, rec }: { app: App; rec: RecordSession } = $props();

  let asking = $state(false);
  let discard = $state<HTMLButtonElement>();
  let keep = $state<HTMLButtonElement>();
  const seconds = $derived(((rec.unsaved?.take.durationMs ?? 0) / 1000).toFixed(1));

  async function ask(on: boolean) {
    asking = on;
    await tick();
    (on ? keep : discard)?.focus();
  }
</script>

<section class="unsaved" aria-label="Take not saved">
  <p role="alert">
    <strong>Your take ({seconds} s, {rec.unsaved?.songTitle}) is not saved.</strong>
    The browser could not store it, usually because storage is full. It is only in this tab: download it, or delete takes you don’t need and save again.
  </p>
  <div class="actions">
    <button class="primary" disabled={rec.status !== 'idle'} onclick={() => void rec.saveUnsaved()}>Save again</button>
    <button onclick={() => void rec.downloadUnsaved()}>Download WAV</button>
    {#if app.smallScreen}
      <button onclick={() => (app.takesOpen = true)}>Show takes</button>
    {:else if app.backing}
      <button onclick={() => app.setMode('tracks')}>Show in Tracks</button>
    {/if}
    {#if asking}
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <span
        class="ask"
        role="group"
        aria-label="Discard the unsaved take?"
        onkeydown={(e) => {
          if (e.key !== 'Escape') return;
          e.preventDefault();
          e.stopPropagation();
          void ask(false);
        }}
      >
        Discard it for good?
        <button class="danger" aria-label="Yes, discard the unsaved take" onclick={() => rec.discardUnsaved()}>Yes</button>
        <button bind:this={keep} aria-label="No, keep the unsaved take" onclick={() => void ask(false)}>No</button>
      </span>
    {:else}
      <button bind:this={discard} class="ghost danger" onclick={() => void ask(true)}>Discard</button>
    {/if}
  </div>
</section>

<style>
  .unsaved {
    position: fixed;
    left: 50%;
    bottom: 76px;
    transform: translateX(-50%);
    z-index: 45;
    width: min(460px, calc(100vw - 16px));
    display: grid;
    gap: 8px;
    padding: 12px 14px;
    border: 1px solid var(--danger);
    border-radius: 10px;
    background: var(--surface);
    color: var(--text);
    box-shadow: 0 6px 24px rgb(0 0 0 / 0.35);
    font-size: 13px;
  }
  p {
    margin: 0;
  }
  .actions,
  .ask {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }
  .primary {
    border-color: var(--accent);
  }
  @media (pointer: coarse) {
    button {
      min-height: 44px;
    }
  }
</style>
