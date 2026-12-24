<!--
  An icon alone. Only for play and pause, back to the start, search, close, more, plus and minus
  (docs/38-design.md#five-rules-that-settle-arguments). `label` is its accessible name and its tooltip.
-->
<script lang="ts">
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import type { IconComponent } from './Icon.svelte';
  import Tooltip from './Tooltip.svelte';

  let {
    icon: Icon,
    label,
    keys,
    kind = 'plain',
    size = 'normal',
    on,
    ref = $bindable(),
    class: cls,
    ...rest
  }: Omit<HTMLButtonAttributes, 'children'> & {
    icon: IconComponent;
    label: string;
    /** Its shortcut, for the tooltip. */
    keys?: string;
    kind?: 'quiet' | 'plain';
    size?: 'small' | 'normal' | 'large';
    on?: boolean;
    ref?: HTMLButtonElement;
  } = $props();
</script>

<Tooltip text={label} {keys}>
  <button type="button" bind:this={ref} {...rest} class={['part', size, { ghost: kind === 'plain', on }, cls]} aria-label={label} aria-pressed={on}
    ><Icon {on} size={size === 'small' ? 15 : 17} /></button
  >
</Tooltip>

<style>
  .part {
    display: inline-grid;
    flex: none;
    place-items: center;
    width: 36px;
    height: 36px;
    padding: 0;
  }
  .small {
    width: 30px;
    height: 30px;
    border-radius: 8px;
  }
  .large {
    width: 40px;
    height: 40px;
    border-radius: 10px;
  }
</style>
