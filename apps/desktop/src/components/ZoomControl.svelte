<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { bindingLabel, DEFAULT_SHORTCUTS, type Action } from '../shortcuts/shortcuts.ts';

  let { app }: { app: App } = $props();

  const tip = (label: string, a: Action) => `${label} (${bindingLabel(app.settings.shortcuts[a] ?? DEFAULT_SHORTCUTS[a])})`;
</script>

<!-- Zoom lives on the score, not in the transport: it's set once per song, and the transport has to fit one line. -->
<div class="zoom" role="group" aria-label="Zoom">
  <button class="ghost" onclick={() => app.setZoom(app.zoom - 0.1)} title={tip('Zoom out', 'zoomOut')} aria-label="Zoom out">−</button>
  <button class="ghost value" onclick={() => app.setZoom(1)} title={tip('Reset zoom', 'zoomReset')} aria-label="Zoom {Math.round(app.zoom * 100)} %, reset"
    >{Math.round(app.zoom * 100)} %</button
  >
  <button class="ghost" onclick={() => app.setZoom(app.zoom + 0.1)} title={tip('Zoom in', 'zoomIn')} aria-label="Zoom in">+</button>
</div>

<style>
  .zoom {
    position: absolute;
    right: 14px;
    bottom: 12px;
    z-index: 5;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 2px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface);
    opacity: 0.85;
  }
  .zoom:hover,
  .zoom:focus-within {
    opacity: 1;
  }
  .value {
    min-width: 56px;
    font-variant-numeric: tabular-nums;
    color: var(--text-dim);
  }
</style>
