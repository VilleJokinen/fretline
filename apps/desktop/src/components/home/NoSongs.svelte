<!-- A list of songs with nothing in it: what goes here, and the buttons that put it there. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import Button from '../../ui/Button.svelte';

  let { app, says }: { app: App; says: string } = $props();
</script>

<div class="empty">
  <p>{says} Bring your own tabs: Guitar Pro, MusicXML or alphaTex.</p>
  <Button onclick={() => app.pickFile()}>Import a file</Button>
  {#if !app.settings.library.showExamples}
    <Button kind="plain" onclick={() => app.updateSettings((s) => (s.library.showExamples = true))}>Show the demo songs</Button>
  {/if}
</div>

<style>
  .empty {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    padding: 12px 0;
  }
  p {
    flex-basis: 100%;
    margin: 0;
    color: var(--dim);
  }
</style>
