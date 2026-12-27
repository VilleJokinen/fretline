<!--
  The name of what it lies around and its key, never a manual. It shows after a moment under the pointer and at once
  for the keyboard; Esc puts it away. The control has its name itself, so this one is not read out.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';

  let { text, keys, children }: { text: string; keys?: string; children: Snippet } = $props();

  let box: HTMLSpanElement;
  let tip = $state<HTMLSpanElement>();
  let shown = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  function show(after: number) {
    clearTimeout(timer);
    timer = setTimeout(() => (shown = true), after);
  }
  function hide() {
    clearTimeout(timer);
    shown = false;
  }
  $effect(() => () => clearTimeout(timer));

  // In the top layer, so that it also shows over a window. Above the control, or below it at the top of the screen.
  $effect(() => {
    const of = box.firstElementChild;
    if (!shown || !tip || !of) return;
    tip.showPopover();
    const r = of.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const above = r.top - t.height - 6;
    tip.style.top = `${above < 4 ? r.bottom + 6 : above}px`;
    tip.style.left = `${Math.max(4, Math.min(r.left + (r.width - t.width) / 2, window.innerWidth - t.width - 4))}px`;
  });
</script>

<svelte:window onkeydown={(e) => shown && e.key === 'Escape' && hide()} />

<!-- svelte-ignore a11y_no_static_element_interactions: it only watches the control inside. -->
<span
  class="box"
  bind:this={box}
  onpointerenter={(e) => e.pointerType === 'mouse' && show(500)}
  onpointerleave={hide}
  onpointerdown={hide}
  onfocusin={(e) => (e.target as Element).matches(':focus-visible') && show(0)}
  onfocusout={hide}
>
  {@render children()}{#if shown}<span class="tip" bind:this={tip} popover="manual" aria-hidden="true"
      >{text}{#if keys}<span class="keys">{keys.replace(/\+(?=.)/g, ' ')}</span>{/if}</span
    >{/if}
</span>

<style>
  .box {
    display: contents;
  }
  .tip {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 7px 11px;
    border: 0;
    border-radius: 8px;
    background: var(--ink);
    color: var(--on-ink);
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
    pointer-events: none;
  }
  .keys {
    margin-left: 12px;
    color: color-mix(in oklab, var(--on-ink) 75%, var(--ink));
  }
</style>
