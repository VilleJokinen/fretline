<!--
  How the tab is shown: Page, Strip or Highway, how big, and Focus (docs/38-design.md#the-window). It lies on the card's
  lower right corner, and is the only control there.
-->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { menuButton } from '../menus/contextMenu.svelte.ts';
  import type { MenuItem } from '../menus/menu.ts';
  import type { ViewMode } from '../settings/settings.ts';
  import { bindingLabel, DEFAULT_SHORTCUTS, type Action } from '../shortcuts/shortcuts.ts';
  import Article from '../ui/icons/Article.svelte';
  import CaretDown from '../ui/icons/CaretDown.svelte';
  import CornersOut from '../ui/icons/CornersOut.svelte';
  import Minus from '../ui/icons/Minus.svelte';
  import Plus from '../ui/icons/Plus.svelte';

  let { app }: { app: App } = $props();

  const tip = (label: string, a: Action) => `${label} (${bindingLabel(app.settings.shortcuts[a] ?? DEFAULT_SHORTCUTS[a])})`;
  const VIEWS: Record<ViewMode, string> = { page: 'Page', horizontal: 'Strip', highway: 'Highway' };
  // Edit shows the strip where Play has the highway.
  const view = $derived(app.editing && app.view === 'highway' ? 'horizontal' : app.view);
  const items = () =>
    (Object.keys(VIEWS) as ViewMode[]).map(
      (v): MenuItem => ({
        kind: 'check',
        label: VIEWS[v],
        checked: v === view,
        disabled: v === 'highway' && app.editing ? 'only in Play' : undefined,
        run: () => app.setView(v),
      }),
    );
</script>

<div class="view float" role="group" aria-label="View">
  <button aria-label="{VIEWS[view]}, score view" title={tip('View', 'cycleView')} {@attach menuButton(app.contextMenu, 'Score view', items)}>
    <Article size={18} />{VIEWS[view]}<span class="caret"><CaretDown size={10} /></span>
  </button>
  <!-- The highway has a size of its own. -->
  {#if view !== 'highway'}
    <span class="line"></span>
    <button onclick={() => app.setZoom(app.zoom - 0.1)} title={tip('Zoom out', 'zoomOut')} aria-label="Zoom out"><Minus size={15} /></button>
    <button class="value" onclick={() => app.setZoom(1)} title={tip('Reset zoom', 'zoomReset')} aria-label="Zoom {Math.round(app.zoom * 100)} %, reset"
      >{Math.round(app.zoom * 100)} %</button
    >
    <button onclick={() => app.setZoom(app.zoom + 0.1)} title={tip('Zoom in', 'zoomIn')} aria-label="Zoom in"><Plus size={15} /></button>
  {/if}
  <span class="line"></span>
  <button onclick={() => app.togglePracticeMode()} title={tip('Focus: only the tab and the controls', 'practiceMode')} aria-label="Focus, practice mode">
    <CornersOut size={18} />Focus
  </button>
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
  .caret {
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
