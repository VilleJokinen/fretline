<!-- A line to type in, with its name above it, and under it what is wrong or what to know. -->
<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';

  let {
    label,
    value = $bindable(''),
    hint,
    error,
    ref = $bindable(),
    ...rest
  }: Omit<HTMLInputAttributes, 'value'> & {
    /** Its name. With `aria-label` instead, nothing is shown above it. */
    label?: string;
    value?: string | number | null;
    hint?: string;
    /** What is wrong, then what to do. */
    error?: string;
    ref?: HTMLInputElement;
  } = $props();

  const id = $props.id();
</script>

<div class="field">
  {#if label}<label for={id}>{label}</label>{/if}
  <input
    type="text"
    {...rest}
    {id}
    bind:this={ref}
    bind:value
    aria-invalid={error ? true : undefined}
    aria-describedby={error || hint ? `${id}-note` : undefined}
  />
  {#if error || hint}<span id="{id}-note" class="note" class:error>{error ?? hint}</span>{/if}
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
  input {
    width: 100%;
    height: 36px;
    padding: 0 11px;
  }
  .note {
    font-size: 12.5px;
    color: var(--dim);
  }
  .error {
    color: var(--danger);
  }
</style>
