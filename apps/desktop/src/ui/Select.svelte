<!-- One of a long list. For 2 to 4 short words use a ChoiceBar. -->
<script lang="ts" generics="T extends string">
  import type { Snippet } from 'svelte';
  import type { HTMLSelectAttributes } from 'svelte/elements';

  let {
    label,
    value = $bindable(),
    options = [],
    onchange,
    children,
    ...rest
  }: Omit<HTMLSelectAttributes, 'value' | 'onchange'> & {
    /** Its name. With `aria-label` instead, nothing is shown above it. */
    label?: string;
    value: T;
    options?: readonly { value: T; label: string }[];
    onchange?: (value: T) => void;
    /** Instead of `options`, for groups. */
    children?: Snippet;
  } = $props();

  const id = $props.id();
</script>

<div class="field">
  {#if label}<label for={id}>{label}</label>{/if}
  <select {...rest} {id} bind:value onchange={() => onchange?.(value)}>
    {#each options as o (o.value)}<option value={o.value}>{o.label}</option>{/each}
    {@render children?.()}
  </select>
</div>

<style>
  .field {
    display: grid;
    gap: 4px;
    min-width: 0;
  }
  label {
    font-weight: 600;
  }
  select {
    width: 100%;
    height: 36px;
    padding: 0 26px 0 11px;
  }
</style>
