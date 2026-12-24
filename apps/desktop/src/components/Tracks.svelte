<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { bindingLabel, DEFAULT_SHORTCUTS } from '../shortcuts/shortcuts.ts';
  import { escapeCloses } from '../platform/focus.ts';
  import Lazy from './Lazy.svelte';
  import { mixPanel } from './onDemand.ts';
  import Faders from '../ui/icons/Faders.svelte';

  let { app }: { app: App } = $props();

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
    <button
      class:on={app.tracksOpen || changed}
      aria-expanded={app.tracksOpen}
      aria-haspopup="true"
      onclick={() => (app.tracksOpen = !app.tracksOpen)}
      title="Mix: sound, mute, solo, volume, pan, reverb ({bindingLabel(app.settings.shortcuts.toggleMixer ?? DEFAULT_SHORTCUTS.toggleMixer)})"
    >
      <Faders size={18} on={app.tracksOpen || changed} />
      <span class="long">Mix · {app.mixer.length}</span><span class="sr">Mix</span>
    </button>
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
  }
  .tracks > button {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
  :global(.app.phone) .tracks {
    display: contents;
  }
  :global(.app.phone) .tracks > button {
    display: none;
  }
  @media (max-width: 1180px) {
    .long {
      display: none;
    }
  }
  @media (min-width: 1181px) {
    .sr {
      display: none;
    }
  }
</style>
