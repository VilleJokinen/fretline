<!-- What needs the recording input open: it opens when this comes, and closes with it, unless Tracks has it open anyway. -->
<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import type { App } from '../../app.svelte.ts';
  import type { RecordSession } from '../../recording/session.svelte.ts';

  let { app, rec, children }: { app: App; rec: RecordSession; children: Snippet } = $props();

  onMount(() => {
    void rec.setOpen(true);
    void rec.refreshDevices();
    return () => {
      rec.cancelTest();
      if (app.place !== 'song' || app.mode !== 'tracks') void rec.setOpen(false);
    };
  });
</script>

<div class="input">
  {#if rec.opening}<p role="status">{rec.waitsFor}</p>{/if}
  {@render children()}
</div>

<style>
  .input {
    display: grid;
    gap: 14px;
    max-width: 460px;
    margin-top: 6px;
  }
  .input :global(:is(p, ol)) {
    margin: 0;
  }
  .input :global(p) {
    color: var(--ink);
    font-size: inherit;
  }
  .input :global(:is(.dim, .dim-small)) {
    color: var(--dim);
  }
  .input :global(:is(.dim-small, .warn)) {
    font-size: 13.5px;
  }
  .input :global(.warn) {
    color: var(--danger);
  }
</style>
