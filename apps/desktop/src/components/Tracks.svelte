<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { keyTip } from '../shortcuts/shortcuts.ts';
  import { escapeCloses } from '../platform/focus.ts';
  import Lazy from './Lazy.svelte';
  import { mixPanel } from './onDemand.ts';
  import Tile from '../ui/Tile.svelte';
  import Faders from '../ui/icons/Faders.svelte';

  /** `hidden`: no button, but its key still opens the mix over the place it has. */
  let { app, hidden = false }: { app: App; hidden?: boolean } = $props();

  let box = $state<HTMLElement>();
  const muted = $derived(app.mixer.filter((t) => t.mute).length);
  const soloed = $derived(app.mixer.filter((t) => t.solo).length);
  // Something other than plain playback is going on: say so on the closed button.
  const changed = $derived(muted > 0 || soloed > 0 || app.myPartMuted);

  function onWindowDown(e: PointerEvent) {
    if (app.tracksOpen && box && !box.contains(e.target as Node)) app.tracksOpen = false;
  }
</script>

<svelte:window onpointerdown={onWindowDown} />

{#if app.mixer.length}
  <div class="tracks" bind:this={box} use:escapeCloses={{ open: () => app.tracksOpen, close: () => (app.tracksOpen = false) }}>
    {#if !hidden}
      <Tile
        icon={Faders}
        on={app.tracksOpen || changed}
        aria-expanded={app.tracksOpen}
        aria-haspopup="true"
        onclick={() => (app.tracksOpen = !app.tracksOpen)}
        title={keyTip(app, 'Mix: sound, mute, solo, volume, pan, reverb', 'toggleMixer')}>Mix</Tile
      >
    {/if}
    <Lazy
      when={app.tracksOpen}
      soon
      undo={() => (app.tracksOpen = false)}
      load={mixPanel}
      props={{
        app,
        onClose: () => {
          app.tracksOpen = false;
          box?.querySelector<HTMLElement>(':scope > button')?.focus();
        },
      }}
    />
  </div>
{/if}

<style>
  .tracks {
    position: relative;
    /* As high as its button also without it, so the mix opens above the dock. */
    min-height: var(--tile-high);
  }
  :global(.app.phone) .tracks {
    display: contents;
  }
  :global(.app.phone) .tracks > :global(button) {
    display: none;
  }
</style>
