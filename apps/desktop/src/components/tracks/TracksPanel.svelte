<!-- The side panel of Tracks: the selected take or audio file, or the track the next take goes on, and under it the input. -->
<script lang="ts">
  import ClipPanel from './ClipPanel.svelte';
  import InputCard from './InputCard.svelte';
  import TakePanel from './TakePanel.svelte';
  import type { TracksView } from './tracks.svelte.ts';

  let { view }: { view: TracksView } = $props();
  const app = $derived(view.app);
  const rec = $derived(app.rec);
  const armed = $derived(rec ? app.mixer[rec.armed]?.name : undefined);
</script>

{#if view.clipSel}
  <ClipPanel {view} clip={view.clipSel} />
{:else if view.takeSel && view.selTake && rec}
  <TakePanel {view} {rec} index={view.selTake.index} take={view.takeSel} />
{:else}
  {#if armed && rec?.available}<p class="goes">It goes on <strong>{armed}</strong>.</p>{/if}
  <p>Click a take or an audio file to see it here.</p>
{/if}
{#if rec}<InputCard {app} {rec} />{/if}

<style>
  p {
    margin: 0;
    color: var(--dim);
  }
  .goes {
    margin-bottom: 4px;
    color: var(--ink);
  }
</style>
