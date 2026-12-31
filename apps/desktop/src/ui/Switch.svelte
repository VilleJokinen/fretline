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

  function pressed(e: Event & { currentTarget: HTMLInputElement }) {
    const el = e.currentTarget;
    const on = el.checked;
    checked = on;
    onchange?.(on);
    // Who holds the value may not have taken it, or not yet: a question comes first.
    el.checked = checked;
  }
</script>

{#snippet input()}
  <input {...rest} type="checkbox" role="switch" {checked} onchange={pressed} />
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
