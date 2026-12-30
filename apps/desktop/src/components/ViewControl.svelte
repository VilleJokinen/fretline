<!--
  How the tab is shown: Page, Strip or Highway, how big, and Focus (docs/38-design.md#the-window). It lies on the card's
  lower right corner, and is the only control there.
-->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { menuButton } from '../menus/contextMenu.svelte.ts';
  import { VIEW_NAMES } from '../settings/settings.ts';
  import { keyLabel } from '../shortcuts/shortcuts.ts';
  import Tooltip from '../ui/Tooltip.svelte';
  import Article from '../ui/icons/Article.svelte';
  import CaretDown from '../ui/icons/CaretDown.svelte';
  import CornersOut from '../ui/icons/CornersOut.svelte';
  import Minus from '../ui/icons/Minus.svelte';
  import Plus from '../ui/icons/Plus.svelte';
  import Rows from '../ui/icons/Rows.svelte';

  /** `short`: the icons without their words, where a side panel leaves little room. */
  let { app, short = false }: { app: App; short?: boolean } = $props();

  // Edit shows the strip where Play has the highway.
  const view = $derived(app.editing && app.view === 'highway' ? 'horizontal' : app.view);
</script>

<div class="view float" class:short role="group" aria-label="View">
  <Tooltip text="View" keys={keyLabel(app, 'cycleView')}>
    <button aria-label="{VIEW_NAMES[view]}, score view" {@attach menuButton(app.contextMenu, 'Score view', (m) => m.viewItems(app))}>
      {#if view === 'horizontal'}<Rows size={18} />{:else}<Article size={18} />{/if}{short ? '' : VIEW_NAMES[view]}<span class="chev"><CaretDown size={10} /></span>
    </button>
  </Tooltip>
  <!-- The highway has a size of its own. -->
  {#if view !== 'highway'}
    <span class="line"></span>
    <Tooltip text="Zoom out" keys={keyLabel(app, 'zoomOut')}>
      <button onclick={() => app.setZoom(app.zoom - 0.1)} aria-label="Zoom out"><Minus size={15} /></button>
    </Tooltip>
    <Tooltip text="Reset zoom" keys={keyLabel(app, 'zoomReset')}>
      <button class="value" onclick={() => app.resetZoom()} aria-label="Zoom {Math.round(app.zoom * 100)} %, reset">{Math.round(app.zoom * 100)} %</button>
    </Tooltip>
    <Tooltip text="Zoom in" keys={keyLabel(app, 'zoomIn')}>
      <button onclick={() => app.setZoom(app.zoom + 0.1)} aria-label="Zoom in"><Plus size={15} /></button>
    </Tooltip>
  {/if}
  <span class="line"></span>
  <Tooltip text="Focus" keys={keyLabel(app, 'practiceMode')}>
    <button onclick={() => app.togglePracticeMode()} aria-label="Focus, practice mode"><CornersOut size={18} />{short ? '' : 'Focus'}</button>
  </Tooltip>
</div>

<style>
  .view {
    position: absolute;
    right: 16px;
    bottom: 16px;
    z-index: 5;
    display: flex;
    align-items: center;
    padding: 3px;
    border-radius: 11px;
  }
  button {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    height: 34px;
    padding: 0 10px;
    border-radius: 8px;
    background: none;
    font-weight: 500;
    white-space: nowrap;
  }
  .short button {
    padding: 0 6px;
  }
  .chev {
    display: flex;
    color: var(--dim);
  }
  .value {
    min-width: 48px;
    padding: 0 3px;
    color: var(--dim);
    font-variant-numeric: tabular-nums;
  }
  .line {
    width: 1px;
    height: 18px;
    margin: 0 3px;
    background: var(--line);
  }
</style>
