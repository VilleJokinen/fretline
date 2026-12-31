<!--
  A number with its unit, typed or stepped with the arrow keys: "70 %". `steps` adds − and + in the field. What can't be
  used goes to the nearest number that can, and nonsense goes back to what was there.
-->
<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';
  import Minus from './icons/Minus.svelte';
  import Plus from './icons/Plus.svelte';

  let {
    label,
    value,
    unit = '',
    min,
    max,
    step = 1,
    width = 72,
    steps = false,
    onchange,
    onstep,
    disabled,
    ...rest
  }: Omit<HTMLInputAttributes, 'value' | 'min' | 'max' | 'step' | 'onchange' | 'width'> & {
    label: string;
    value: number;
    /** After the number, with a space. */
    unit?: string;
    min: number;
    max: number;
    step?: number;
    width?: number;
    steps?: boolean;
    onchange: (value: number) => void;
    /** Instead of `step`: an arrow key was pressed, and not every number can be had. */
    onstep?: (by: 1 | -1) => void;
  } = $props();

  const words = $derived(unit ? `${value} ${unit}` : String(value));
  function set(to: number) {
    const n = Math.min(max, Math.max(min, Math.round(to)));
    if (n !== value) onchange(n);
  }
  function typed(el: HTMLInputElement) {
    const n = parseFloat(el.value.replace(',', '.'));
    if (Number.isFinite(n)) set(n);
    el.value = words;
  }
</script>

<span class="number" style:width="max({width}px, {width / 15}em)">
  {#if steps}<button type="button" class="ghost" data-held aria-label="{label}: one less" disabled={disabled || value <= min} onclick={() => set(value - step)}><Minus size={13} /></button>{/if}
  <input
    {...rest}
    type="text"
    inputmode="numeric"
    role="spinbutton"
    aria-label={label}
    aria-valuenow={value}
    aria-valuemin={min}
    aria-valuemax={max}
    aria-valuetext={words}
    value={words}
    {disabled}
    onfocus={(e) => e.currentTarget.select()}
    onchange={(e) => typed(e.currentTarget)}
    onkeydown={(e) => {
      if (e.key === 'Enter') return typed(e.currentTarget);
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const by = e.key === 'ArrowUp' ? 1 : -1;
      if (onstep) onstep(by);
      else set(value + by * step);
    }}
  />
  {#if steps}<button type="button" class="ghost" data-held aria-label="{label}: one more" disabled={disabled || value >= max} onclick={() => set(value + step)}><Plus size={13} /></button>{/if}
</span>

<style>
  .number {
    position: relative;
    display: inline-flex;
    vertical-align: middle;
  }
  input {
    width: 100%;
    height: var(--field-high, 36px);
    padding: 0 11px;
    border-width: 1.5px;
    font-variant-numeric: tabular-nums;
  }
  .number:has(button) input {
    padding: 0 30px;
    text-align: center;
  }
  button {
    position: absolute;
    top: 3px;
    bottom: 3px;
    left: 3px;
    display: grid;
    place-items: center;
    width: 27px;
    min-width: 0;
    min-height: 0;
    padding: 0;
    border-radius: 7px;
  }
  button:last-child {
    right: 3px;
    left: auto;
  }
  @media (pointer: coarse) {
    input {
      height: 44px;
    }
    .number:has(button) {
      min-width: 132px;
    }
    .number:has(button) input {
      padding: 0 44px;
    }
    button {
      top: 0;
      bottom: 0;
      width: 44px;
    }
  }
</style>
