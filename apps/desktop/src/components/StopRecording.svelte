<!-- Leaving a song while a take is being recorded: it is stopped first, and kept. -->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import Button from '../ui/Button.svelte';
  import Window from '../ui/Window.svelte';

  let { app }: { app: App } = $props();
  let busy = $state(false);
  const stay = () => {
    if (!busy) app.leavingTo = null;
  };
  async function stop() {
    busy = true;
    await app.stopAndLeave();
    busy = false;
  }
  // It ended by itself meanwhile, or another way: there is nothing to ask any more.
  $effect(() => {
    if (app.leavingTo && !busy && app.rec?.status === 'idle') void stop();
  });
</script>

<Window title="Stop the recording?" open={!!app.leavingTo} width={420} onclose={stay}>
  <p>A take is being recorded in {app.songTitle || 'this song'}. It is kept when you stop.</p>
  {#snippet buttons()}
    <Button kind="plain" disabled={busy} onclick={stay}>Keep recording</Button>
    <Button kind="main" {busy} busyWord="Saving" onclick={() => void stop()}>Stop and leave</Button>
  {/snippet}
</Window>

<style>
  p {
    margin: 0;
    color: var(--dim);
    font-size: 13.5px;
  }
</style>
