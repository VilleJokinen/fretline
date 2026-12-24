<!--
  The frame around every icon (docs/38-design.md#icons). The components in icons/ use it; screens use those.
  17 px in a button, 18 in a menu, 21 in a tile. It says nothing to a screen reader: the control it sits in has the name.
-->
<script module lang="ts">
  import type { Component } from 'svelte';

  export interface IconProps {
    size?: number;
    /** Filled, for what is switched on. Only icons that scripts/icons.ts lists with a filled form change. */
    on?: boolean;
  }
  export type IconComponent = Component<IconProps>;
</script>

<script lang="ts">
  let { d, size = 17, drawn = false }: { d: string; size?: number; drawn?: boolean } = $props();
</script>

<svg class="icon" class:drawn viewBox="0 0 256 256" width={size} height={size} aria-hidden="true"><path {d} /></svg>

<style>
  svg {
    display: inline-block;
    flex: none;
    fill: currentColor;
    vertical-align: -0.2em;
  }
  /* Our own drawings: lines in Phosphor's width, on its grid. */
  .drawn {
    fill: none;
    stroke: currentColor;
    stroke-width: 16;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>
