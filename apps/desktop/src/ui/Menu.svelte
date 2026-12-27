<!--
  The one look of every menu: right-click, under a button and ⋯ (components/ContextMenu.svelte opens it and has its keys).
  Its rows are MenuItems, `hr` parts the groups and `.heading` names one. `sheet`: on a phone or a touch screen it lies at the
  bottom edge.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';

  let {
    label,
    sheet = false,
    ref = $bindable(),
    children,
    class: cls,
    ...rest
  }: HTMLAttributes<HTMLDivElement> & {
    label: string;
    sheet?: boolean;
    ref?: HTMLDivElement;
    children: Snippet;
  } = $props();
</script>

<div {...rest} bind:this={ref} class={['float', 'menu', { sheet }, cls]} role="menu" tabindex="-1" aria-label={label}>
  {@render children()}
</div>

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
  .sheet {
    width: auto;
    max-width: 480px;
    max-height: 85vh;
    margin: 0 auto;
    padding: 10px 10px calc(10px + env(safe-area-inset-bottom));
    border-radius: 18px 18px 0 0;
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
  :global(:root:not([data-still])) .menu {
    animation: appear 120ms ease-out;
  }
  @keyframes appear {
    from {
      opacity: 0;
    }
  }
</style>
