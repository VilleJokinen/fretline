<!--
  A card that says what is so and what can be done about it: something to know, something that failed (what is wrong, then
  what to do, then the button that does it), or an empty place (what goes here and the button that puts it there).
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import type { IconComponent } from './Icon.svelte';

  let {
    title,
    icon: Icon,
    stacked = false,
    children,
    actions,
    ...rest
  }: Omit<HTMLAttributes<HTMLDivElement>, 'title'> & {
    title?: string;
    icon?: IconComponent;
    /** In a narrow place: smaller, with the buttons under the text. */
    stacked?: boolean;
    children?: Snippet;
    actions?: Snippet;
  } = $props();
</script>

<div role="status" {...rest} class="note" class:stacked>
  {#if Icon}<Icon size={20} />{/if}
  <div class="text">
    {#if title}<strong>{title}</strong>{/if}
    {#if children}<div class="more">{@render children()}</div>{/if}
  </div>
  {#if actions}<div class="actions">{@render actions()}</div>{/if}
</div>

<style>
  .note {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 14px 18px;
    border-radius: 14px;
    background: var(--key);
  }
  .text {
    flex: 1;
    min-width: 0;
  }
  strong {
    font-size: 15px;
    font-weight: 600;
  }
  .more {
    color: var(--dim);
  }
  .more :global(strong) {
    color: var(--ink);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  /* A quiet button would not show on its own shade. */
  .actions :global(button:not(.primary, .ghost, .danger, .link)) {
    background: var(--key2);
  }
  .stacked {
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
    padding: 9px 11px;
    border-radius: 12px;
    font-size: 12.5px;
  }
  .stacked strong {
    font-size: inherit;
  }
</style>
