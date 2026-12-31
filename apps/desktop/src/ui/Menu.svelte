<!--
  The one look of every menu: right-click, under a button and ⋯ (components/ContextMenu.svelte opens it and has its keys).
  Its rows are MenuItems, `hr` parts the groups and `.heading` names one. `sheet`: what closes it on a phone or a touch
  screen, where it is a sheet.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import Sheet from './Sheet.svelte';

  let {
    label,
    sheet,
    ref = $bindable(),
    children,
    class: cls,
    ...rest
  }: HTMLAttributes<HTMLDivElement> & {
    label: string;
    sheet?: (() => void) | false;
    ref?: HTMLDivElement;
    children: Snippet;
  } = $props();
</script>

{#snippet list()}
  <div {...rest} bind:this={ref} class={['menu', { float: !sheet, low: sheet }, cls]} role="menu" tabindex="-1" aria-label={label}>
    {@render children()}
  </div>
{/snippet}

{#if sheet}<Sheet class="menu-sheet" onclose={sheet}>{@render list()}</Sheet>{:else}{@render list()}{/if}

<style>
  .menu {
    width: max-content;
    min-width: 236px;
    max-width: min(320px, calc(100vw - 8px));
    max-height: calc(100vh - 8px);
    overflow-y: auto;
    padding: 6px;
    outline: none;
  }
  /* In a sheet, which scrolls it. */
  .low {
    width: auto;
    min-width: 0;
    max-width: none;
    max-height: none;
    padding: 0;
  }
  :global(.menu-sheet > .sheet-body) {
    padding: 0 10px calc(10px + env(safe-area-inset-bottom));
  }
  .menu :global(hr) {
    height: 1px;
    margin: 6px 10px;
    border: 0;
    background: var(--line);
  }
  .menu :global(.heading) {
    margin: 0;
    padding: 7px 10px 5px;
    color: var(--dim);
    font-size: 12.5px;
    font-weight: 600;
    line-height: 1.45;
  }
  :global(:root:not([data-still])) .menu.float {
    animation: appear 120ms ease-out;
  }
  @keyframes appear {
    from {
      opacity: 0;
    }
  }
</style>
