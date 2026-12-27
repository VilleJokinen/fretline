<!--
  An icon and two lines, 52 high (docs/38-design.md#parts-to-build-with): the dock's loop and trainer. The name says what
  it is, the second line what it is doing. `paint` fills it with a song part's colour, or with ink.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import type { IconComponent } from './Icon.svelte';
  import Tooltip from './Tooltip.svelte';

  let {
    icon: Icon,
    name,
    on,
    paint,
    tip = name,
    keys,
    ref = $bindable(),
    children,
    class: cls,
    ...rest
  }: Omit<HTMLButtonAttributes, 'name'> & {
    icon: IconComponent;
    name: string;
    on?: boolean;
    /** A colour variable of a song part, or 'ink'. */
    paint?: string | null;
    /** Its tooltip: the name and the key. */
    tip?: string;
    keys?: string;
    ref?: HTMLButtonElement;
    children: Snippet;
  } = $props();
</script>

<Tooltip text={tip} {keys}>
  <button
    type="button"
    {...rest}
    bind:this={ref}
    class={['chip', { on, painted: paint && paint !== 'ink', ink: paint === 'ink' }, cls]}
    style:--paint={paint && paint !== 'ink' ? `var(${paint})` : undefined}
    aria-pressed={on}
  >
    <Icon {on} size={21} />
    <span class="words"><span class="name">{name}</span><span class="sub">{@render children()}</span></span>
  </button>
</Tooltip>

<style>
  .chip {
    display: flex;
    flex: none;
    align-items: center;
    gap: 11px;
    width: 192px;
    height: 52px;
    padding: 0 12px;
    border-radius: 12px;
    text-align: left;
  }
  .painted,
  .painted:hover:not(:disabled) {
    background: var(--paint);
    color: var(--on-paint);
  }
  .ink,
  .ink:hover:not(:disabled) {
    background: var(--ink);
    color: var(--on-ink);
  }
  .words {
    display: grid;
    min-width: 0;
    line-height: 1.2;
  }
  .words > span {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name {
    font-size: 15px;
  }
  .sub {
    color: var(--dim);
    font-size: 12.5px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
  }
  .painted .sub,
  .ink .sub {
    color: inherit;
    font-weight: 600;
  }
  /* "Bars 3–6" where there is no room for "Looping bars 3–6". */
  .sub::first-letter {
    text-transform: uppercase;
  }
</style>
