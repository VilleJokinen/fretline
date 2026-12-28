<!-- First steps on a song with no notes yet (docs/20 item 6), over the empty tab. It goes away with the first note. -->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { keyLabel } from '../shortcuts/shortcuts.ts';
  import Button from '../ui/Button.svelte';

  let { app }: { app: App } = $props();
  const keep = (e: MouseEvent) => e.preventDefault();
</script>

<div class="edit-hint" role="note" aria-label="How to start writing">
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

<style>
  .edit-hint {
    position: absolute;
    /* Clear of the first lines of the tab, and of the buttons for how it looks. */
    bottom: max(84px, 24%);
    left: 50%;
    z-index: 4;
    width: max-content;
    max-width: calc(100% - 32px);
    text-align: center;
    transform: translateX(-50%);
    /* The tab under it can be clicked. */
    pointer-events: none;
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
    margin-top: 14px;
    pointer-events: auto;
  }
  .key {
    margin-left: 6px;
    color: var(--dim);
    font-weight: 500;
  }
</style>
