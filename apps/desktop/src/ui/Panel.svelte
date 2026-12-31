<!--
  What you need while you play, at the right side: mix, progress, band, details. It closes with its button again, Esc
  or ×. 344 wide, 316 in Edit and Tracks (`narrow`). Only one at a time: that is the screen's job.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import IconButton from './IconButton.svelte';
  import X from './icons/X.svelte';

  let {
    title,
    keys,
    narrow = false,
    bare = false,
    sheet = false,
    actions,
    onclose,
    onescape,
    children,
    class: cls,
    ...rest
  }: Omit<HTMLAttributes<HTMLElement>, 'title'> & {
    title: string;
    /** The shortcut that opens and closes it. */
    keys?: string;
    narrow?: boolean;
    /** Without its heading and ×: its name is only read out. */
    bare?: boolean;
    /** In a Sheet, which has the shape and the way out. */
    sheet?: boolean;
    /** Beside the ×. */
    actions?: Snippet;
    onclose: () => void;
    /** True: Esc was for something else than closing it. */
    onescape?: () => boolean;
    children: Snippet;
  } = $props();

  const id = $props.id();
  function onkeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    e.stopPropagation();
    if (!onescape?.()) onclose();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions: Esc closes it from anything inside. -->
<aside {...rest} class={['panel', { narrow, bare, sheet }, cls]} aria-label={bare ? title : undefined} aria-labelledby={bare ? undefined : id} tabindex="-1" data-layer {onkeydown}>
  {#if !bare}
    <header>
      <h2 {id} title={title}>{title}</h2>
      {@render actions?.()}
      {#if !sheet}<IconButton icon={X} label="Close" {keys} onclick={onclose} />{/if}
    </header>
  {/if}
  <div class="body">{@render children()}</div>
</aside>

<style>
  .panel {
    display: flex;
    flex-direction: column;
    width: 344px;
    max-width: 100%;
    min-height: 0;
    overflow: hidden;
    border-radius: 14px;
    background: var(--page);
  }
  .panel:focus-visible {
    outline-offset: -3px;
  }
  .narrow {
    width: 316px;
  }
  .sheet {
    flex: 1;
    width: 100%;
    border-radius: 0;
    background: none;
    outline: none;
  }
  .sheet > header {
    height: 40px;
    padding: 0 18px;
  }
  header {
    display: flex;
    flex: none;
    align-items: center;
    height: 52px;
    padding: 0 8px 0 18px;
  }
  header > :global(*) {
    flex: none;
  }
  /* The × rests. */
  header :global(button.ghost.part) {
    color: var(--dim);
  }
  header > h2 {
    flex: 1;
    min-width: 0;
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 17px;
    font-weight: 700;
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 18px 18px;
  }
  :global(:root:not([data-still])) .panel:not(.sheet) {
    animation: slide 160ms ease-out;
  }
  @keyframes slide {
    from {
      /* From the side it lives on. */
      translate: 24px;
      opacity: 0;
    }
  }
</style>
