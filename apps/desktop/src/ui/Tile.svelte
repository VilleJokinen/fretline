<!-- An icon over a word: a tool that switches on and off, in the dock and the toolbars. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import type { IconComponent } from './Icon.svelte';
  import Tooltip from './Tooltip.svelte';

  let {
    icon: Icon,
    glyph,
    on,
    record = false,
    tip,
    keys,
    children,
    class: cls,
    ...rest
  }: HTMLButtonAttributes & {
    icon?: IconComponent;
    /** A drawing of its own in the icon's place: notation, in the editor's toolbar. */
    glyph?: Snippet;
    on?: boolean;
    /** The record button: its dot is red. */
    record?: boolean;
    /** Its tooltip: the name and the key. */
    tip: string;
    keys?: string;
    children: Snippet;
  } = $props();
</script>

<Tooltip text={tip} {keys}>
  <button type="button" {...rest} class={['ghost', 'tile', { on, record }, cls]} aria-pressed={rest['aria-pressed'] ?? ('aria-expanded' in rest ? undefined : on)}>
    {#if glyph}{@render glyph()}{:else}<Icon {on} size={21} />{/if}<span>{@render children()}</span>
  </button>
</Tooltip>

<style>
  .tile {
    position: relative;
    display: inline-flex;
    flex: none;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    /* The dock sets its own size in a small window. */
    width: var(--tile, 66px);
    height: var(--tile-high, 58px);
    padding: 0;
    border-radius: 12px;
    font-size: 12px;
    line-height: 1.35;
    white-space: nowrap;
  }
  .tile :global(.icon) {
    color: var(--ink);
  }
  .tile.record :global(.icon) {
    color: var(--record);
  }
  .on {
    font-weight: 600;
  }
  .on::after {
    content: '';
    position: absolute;
    bottom: -1px;
    width: 22px;
    height: 3px;
    border-radius: 3px 3px 0 0;
    background: var(--ink);
  }
</style>
