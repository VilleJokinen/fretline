<!-- How big the tab is: smaller, the size it is now (a press goes back to normal), larger. In the view control and a phone's Tab view. -->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { keyLabel } from '../shortcuts/shortcuts.ts';
  import Tooltip from '../ui/Tooltip.svelte';
  import Minus from '../ui/icons/Minus.svelte';
  import Plus from '../ui/icons/Plus.svelte';

  let { app }: { app: App } = $props();
</script>

<Tooltip text="Zoom out" keys={keyLabel(app, 'zoomOut')}>
  <button onclick={() => app.setZoom(app.zoom - 0.1)} aria-label="Zoom out"><Minus size={15} /></button>
</Tooltip>
<Tooltip text="Reset zoom" keys={keyLabel(app, 'zoomReset')}>
  <button class="value" onclick={() => app.resetZoom()} aria-label="Zoom {Math.round(app.zoom * 100)} %, reset">{Math.round(app.zoom * 100)} %</button>
</Tooltip>
<Tooltip text="Zoom in" keys={keyLabel(app, 'zoomIn')}>
  <button onclick={() => app.setZoom(app.zoom + 0.1)} aria-label="Zoom in"><Plus size={15} /></button>
</Tooltip>

<style>
  .value {
    min-width: 48px;
    padding: 0 3px;
    color: var(--dim);
    font-variant-numeric: tabular-nums;
  }
</style>
