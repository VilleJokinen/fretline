<!--
  Two or three settings of the button it hangs from. It closes with Esc, a click outside, or when the keyboard leaves it.
  It stays inside the window; on a phone or a touch screen it lies at the bottom edge.
-->
<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import { atBottomEdge } from '../platform/screen.ts';
  import { dismiss } from './dismiss.ts';

  let {
    title,
    opener,
    width,
    onclose,
    head,
    children,
    class: cls,
    ...rest
  }: Omit<HTMLAttributes<HTMLDivElement>, 'title'> & {
    title: string;
    /** The button it hangs from: the focus goes back there. */
    opener?: HTMLElement;
    width?: number;
    onclose: () => void;
    /** Beside the heading: the switch that turns it all on. */
    head?: Snippet;
    children: Snippet;
  } = $props();

  const id = $props.id();
  const sheet = atBottomEdge();
  const GAP = 8;
  let node = $state<HTMLElement>();
  /** Fixed at the edge that is next to the button, so that it grows away from it. */
  let place = $state('visibility: hidden');

  function hang() {
    if (!node || !opener || sheet) return void (place = '');
    const b = opener.getBoundingClientRect();
    const left = Math.max(GAP, Math.min(b.left, window.innerWidth - node.offsetWidth - GAP));
    const below = window.innerHeight - b.bottom;
    place =
      below > b.top
        ? `left: ${left}px; top: ${b.bottom + GAP}px; max-height: ${below - 2 * GAP}px`
        : `left: ${left}px; bottom: ${window.innerHeight - b.top + GAP}px; max-height: ${b.top - 2 * GAP}px`;
  }

  function open(el: HTMLElement) {
    hang();
    // Opened with a key: the keys go on inside it. After a click the player's keys still work.
    if (opener?.matches(':focus-visible')) void tick().then(() => el.querySelector<HTMLElement>(':is(input, button, select):not(:disabled)')?.focus());
    const close = (back: boolean) => {
      // Whoever closes it takes the opener away too.
      const button = opener;
      onclose();
      if (back) button?.focus();
    };
    // Esc closes it also while the focus is still on its button.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || el.contains(e.target as Node) || document.querySelector('dialog[open], [role="menu"]')) return;
      e.preventDefault();
      e.stopPropagation();
      close(true);
    };
    window.addEventListener('keydown', onKey, true);
    const stop = dismiss(el, () => opener, close);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      stop();
    };
  }
</script>

<svelte:window onresize={hang} />

{#if sheet}<div class="scrim"></div>{/if}
<div
  {...rest}
  bind:this={node}
  class={['float', 'pop', { sheet }, cls]}
  role="dialog"
  tabindex="-1"
  aria-labelledby={id}
  data-layer
  style={place}
  style:width={!sheet && width ? `${width}px` : undefined}
  onfocusout={(e) => {
    const to = e.relatedTarget as Node | null;
    if (to && !e.currentTarget.contains(to) && !opener?.contains(to)) onclose();
  }}
  {@attach open}
>
  <div class="head">
    <h3 {id}>{title}</h3>
    {@render head?.()}
  </div>
  {@render children()}
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 55;
    background: var(--scrim);
  }
  .pop {
    position: fixed;
    z-index: 55;
    max-width: calc(100vw - 16px);
    overflow-y: auto;
    padding: 16px;
    outline: none;
  }
  .sheet {
    inset: auto 0 0;
    max-width: 480px;
    max-height: 85vh;
    margin: 0 auto;
    padding: 18px 18px calc(18px + env(safe-area-inset-bottom));
    border-radius: 18px 18px 0 0;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 24px;
    margin-bottom: 10px;
  }
  h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 700;
    line-height: 1.45;
  }
  :global(:root:not([data-still])) .pop {
    animation: appear 120ms ease-out;
  }
  @keyframes appear {
    from {
      opacity: 0;
    }
  }
</style>
