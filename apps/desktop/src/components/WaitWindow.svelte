<!-- A window that waits until the band's server answers: its title, and the shape of what is coming (app.goToSongFor). Closing it gives up. -->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import Window from '../ui/Window.svelte';

  let { app }: { app: App } = $props();
</script>

<Window title={app.waitingFor?.title ?? ''} sub="Connecting to the band" open width={460} aria-busy="true" onclose={() => (app.waitingFor = null)}>
  <div class="shape" aria-hidden="true">
    {#each [100, 72, 88, 64] as share (share)}<span style:width="{share}%"></span>{/each}
  </div>
</Window>

<style>
  .shape {
    display: grid;
    gap: 14px;
    padding: 6px 0 10px;
  }
  span {
    height: 22px;
    border-radius: 8px;
    background: var(--key);
  }
</style>
