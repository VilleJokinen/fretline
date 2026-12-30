<!--
  A button with a word (docs/38-design.md#parts-to-build-with). `main` is the one thing most people came to do here:
  one a view. `plain` is Cancel, Not now, links to somewhere else. `danger` deletes, removes or leaves.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import type { IconComponent } from './Icon.svelte';

  let {
    kind = 'quiet',
    size = 'normal',
    icon: Icon,
    on,
    record = false,
    busy = false,
    busyWord,
    children,
    onclick,
    class: cls,
    ...rest
  }: HTMLButtonAttributes & {
    kind?: 'main' | 'quiet' | 'plain' | 'danger';
    size?: 'small' | 'normal' | 'large';
    icon?: IconComponent;
    /** For a button that switches something: whether it is on. */
    on?: boolean;
    /** Its icon is the record dot, in red. */
    record?: boolean;
    /** Working: `busyWord` ("Saving", "Exporting 40 %") takes the word's place, the width stays, a press does nothing. */
    busy?: boolean;
    busyWord?: string;
    children: Snippet;
  } = $props();

  const LOOK = { main: 'primary', quiet: '', plain: 'ghost', danger: 'danger' };
</script>

<button
  type="button"
  {...rest}
  class={['part', LOOK[kind], size, { on, record }, cls]}
  aria-pressed={on}
  aria-disabled={busy || undefined}
  aria-busy={busy || undefined}
  onclick={(e) => (busy ? e.preventDefault() : onclick?.(e))}
>
  {#if Icon}<Icon {on} size={size === 'small' ? 15 : 17} />{/if}
  <!-- Both words lie on each other, so the wider one sets the width from the start. -->
  <span class="words"><span class:away={busy && busyWord}>{@render children()}</span>{#if busyWord}<span class:away={!busy}>{busyWord}</span>{/if}</span>
</button>

<style>
  .part {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    height: 36px;
    padding: 0 12px;
    white-space: nowrap;
  }
  .small {
    height: 30px;
    padding: 0 9px;
    border-radius: 8px;
    font-size: 13px;
  }
  .large {
    height: 40px;
    padding: 0 14px;
    border-radius: 10px;
  }
  .words {
    display: grid;
    justify-items: center;
  }
  .words > span {
    grid-area: 1 / 1;
  }
  /* "Exporting 40 %". Not the other word: equal widths leave a gap around its commas. */
  .words > span + span {
    font-variant-numeric: tabular-nums;
  }
  .away {
    visibility: hidden;
  }
  .record > :global(.icon) {
    color: var(--record);
  }
  /* On ink, the red takes a step towards the text there. */
  .record.primary > :global(.icon) {
    color: color-mix(in oklab, var(--record) 82%, var(--on-ink));
  }
  [aria-busy] {
    cursor: default;
  }
</style>
