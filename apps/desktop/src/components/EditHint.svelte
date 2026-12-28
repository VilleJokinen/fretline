<!-- First steps on a song with no notes yet (docs/20 item 6), over the empty tab. It goes away with the first note. -->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { keyLabel } from '../shortcuts/shortcuts.ts';
  import Button from '../ui/Button.svelte';

  let { app }: { app: App } = $props();
  /** The view control at the bottom of the card, with room around it. */
  const CONTROL = 68;
  let high = $state(0);
  let card = $state(0);
  let tab = $state(0);
  const free = $derived(card - tab - CONTROL);
  /** Under the last line of the tab, or without room there a strip of its own that the tab ends above. */
  const under = $derived(free >= high + 32);
  /** Nothing left of the tab beside it: then the tab matters more. */
  const gone = $derived(!card || !high || (!under && card - high - CONTROL < 140));

  function measure(node: HTMLElement) {
    const stage = node.parentElement!;
    const score = stage.querySelector<HTMLElement>('.scroller .host');
    const sizes = new ResizeObserver(() => {
      card = stage.clientHeight;
      tab = score?.offsetHeight ?? 0;
    });
    sizes.observe(stage);
    if (score) sizes.observe(score);
    return () => sizes.disconnect();
  }

  const keep = (e: MouseEvent) => e.preventDefault();
</script>

<div class={['edit-hint', { under, gone }]} style:top={under ? `${tab + (free - high) / 2}px` : undefined} {@attach measure}>
  <div class={['note', { float: !under }]} role="note" aria-label="How to start writing" bind:offsetHeight={high}>
    <p>
      {#if app.editInfo?.drums}
        <span><kbd>X</kbd> writes a hit.</span>
      {:else if app.editInfo?.keys}
        <span><kbd>X</kbd> writes a note.</span>
      {:else}
        <span>Type a number <kbd>0</kbd> <kbd>5</kbd> <kbd>12</kbd> to write a fret.</span>
      {/if}
      <span>Arrows <kbd>←</kbd> <kbd>↑</kbd> <kbd>↓</kbd> <kbd>→</kbd> move.</span>
      <span><kbd class="wide">Space</kbd> plays.</span>
    </p>
    <div class="more">
      <Button kind="plain" size="small" onmousedown={keep} onclick={() => (app.helpOpen = true)}>All keys <span class="key">{keyLabel(app, 'help')}</span></Button>
      <Button kind="plain" size="small" onmousedown={keep} onclick={() => app.updateSettings((s) => (s.display.editorHint = false))}>Don’t show this again</Button>
    </div>
  </div>
</div>

<style>
  .edit-hint {
    display: flex;
    flex: none;
    justify-content: center;
    /* Over the view control. */
    padding: 0 16px 64px;
  }
  .under {
    position: absolute;
    left: 0;
    right: 0;
    z-index: 4;
    padding-bottom: 0;
    /* The tab under it can be clicked. */
    pointer-events: none;
  }
  .gone {
    position: absolute;
    visibility: hidden;
  }
  .note {
    padding: 12px 16px 8px;
    text-align: center;
  }
  p {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 10px 26px;
    margin: 0;
    color: var(--ink);
    font-size: 16px;
    font-weight: 600;
  }
  kbd {
    display: inline-grid;
    place-items: center;
    min-width: 30px;
    height: 30px;
    margin: 0 1px;
    padding: 0 8px;
    border: 1px solid var(--line);
    border-bottom-width: 3px;
    border-radius: 8px;
    background: var(--key);
    font: inherit;
    font-size: 14px;
  }
  .wide {
    min-width: 84px;
  }
  .more {
    display: flex;
    justify-content: center;
    gap: 6px;
    margin-top: 8px;
    pointer-events: auto;
  }
  .key {
    margin-left: 6px;
    color: var(--dim);
    font-weight: 500;
  }
</style>
