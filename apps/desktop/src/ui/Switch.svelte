<!-- Takes effect at once. In a form that ends in a button, use a checkbox. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLInputAttributes } from 'svelte/elements';

  let {
    checked = $bindable(false),
    onchange,
    children,
    ...rest
  }: Omit<HTMLInputAttributes, 'onchange' | 'children'> & {
    checked?: boolean;
    onchange?: (on: boolean) => void;
    /** What it switches, before it. Without it, give an `aria-label`. */
    children?: Snippet;
  } = $props();
</script>

{#snippet input()}
  <input {...rest} type="checkbox" role="switch" bind:checked onchange={(e) => onchange?.(e.currentTarget.checked)} />
{/snippet}

{#if children}
  <label><span>{@render children()}</span>{@render input()}</label>
{:else}
  {@render input()}
{/if}

<style>
  label {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    cursor: pointer;
  }
</style>
