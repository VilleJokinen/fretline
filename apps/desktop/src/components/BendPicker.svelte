<script lang="ts">
  // The bends under the toolbar's Bend tile. Opens on Shift+B or a press on Bend; Esc closes. It handles its own keys
  // (data-own-keys), so typing here doesn't edit the score.
  import { onMount } from 'svelte';
  import type { Bend } from '@fretline/song-core';
  import type { App } from '../app.svelte.ts';
  import { focusIfLost } from '../platform/focus.ts';
  import BendGrid from './edit/BendGrid.svelte';

  let { app, current }: { app: App; current: Bend | null } = $props();

  let root: HTMLDivElement;
  /** Under the tool it belongs to: Bend, or More where Bend is folded into it. */
  let left = $state(0);

  function pick(bend: Bend | null) {
    app.runEdit({ kind: 'setBend', bend });
    app.bendPickerOpen = false;
  }

  function close() {
    app.bendPickerOpen = false;
  }

  function onKey(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    close();
  }

  onMount(() => {
    const from = document.activeElement as HTMLElement | null;
    const bar = root.parentElement!;
    const under = bar.querySelector<HTMLElement>('[data-bend-button]');
    if (under) left = Math.max(8, Math.min(under.offsetLeft, bar.clientWidth - root.offsetWidth - 8));
    (root.querySelector<HTMLButtonElement>('button.on') ?? root.querySelector<HTMLButtonElement>('button[data-r]'))?.focus();
    const away = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!root.contains(t) && !t?.closest('[data-bend-button]')) close();
    };
    window.addEventListener('pointerdown', away, true);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      // The keys go on where they were: in the tab, or on the tool.
      focusIfLost(() => from);
    };
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="bend-picker float" role="dialog" aria-label="Bend" tabindex="-1" data-own-keys style:left="{left}px" bind:this={root} onkeydown={onKey}>
  <BendGrid {current} onpick={pick} />
</div>

<style>
  .bend-picker {
    position: absolute;
    top: calc(100% + 4px);
    z-index: 20;
    padding: 6px;
  }
</style>
