<!-- A value on a line, with its number to the right. Double-click goes back to `normal`. -->
<script lang="ts">
  import type { HTMLInputAttributes } from 'svelte/elements';

  let {
    label,
    value = $bindable(),
    min = 0,
    max = 100,
    step = 1,
    normal,
    text = String,
    said = text,
    mid = false,
    onchange,
    ...rest
  }: Omit<HTMLInputAttributes, 'value' | 'min' | 'max' | 'step' | 'onchange'> & {
    label: string;
    value: number;
    min?: number;
    max?: number;
    step?: number | 'any';
    normal?: number;
    /** The number as it is shown and read out: "70 %", "off". */
    text?: (value: number) => string;
    /** As it is read out, where that isn't enough: "centre" for "C". */
    said?: (value: number) => string;
    /** It rests in the middle, like pan: the line is not filled. */
    mid?: boolean;
    /** On every step, not only when the knob is let go. */
    onchange?: (value: number) => void;
  } = $props();

  function set(to: number) {
    value = to;
    onchange?.(to);
  }
</script>

<span class="slider">
  <input
    {...rest}
    type="range"
    class:mid
    {min}
    {max}
    {step}
    {value}
    aria-label={label}
    aria-valuetext={said(value)}
    oninput={(e) => set(e.currentTarget.valueAsNumber)}
    ondblclick={() => normal !== undefined && set(normal)}
  /><span class="number" aria-hidden="true">{text(value)}</span>
</span>

<style>
  .slider {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  input {
    flex: 1;
    min-width: 0;
    margin: 0;
  }
  .number {
    min-width: 3em;
    color: var(--dim);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
</style>
