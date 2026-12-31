<!--
  What lies at the bottom edge on a phone and under fingers: pop-ups, menus and side panels, over a dimmed screen. At most
  85 % high; the content scrolls. It closes with a swipe down, its handle, or a tap above it. Esc and the focus are its
  user's, because they differ (Popup, Menu, components/SidePanel). A window has the same look and swipe (Window's `sheet`).
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import Grab from './Grab.svelte';
  import { swipeAway } from './sheet.ts';

  let {
    onclose,
    ref = $bindable(),
    children,
    class: cls,
    ...rest
  }: HTMLAttributes<HTMLDivElement> & { onclose: () => void; ref?: HTMLDivElement; children: Snippet } = $props();
</script>

<!-- A click, not the press before it: with the sheet gone already, the click would land on what is under it. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions: Esc is the keyboard way. -->
<div class="scrim" data-scrim onclick={() => onclose()}></div>
<div {...rest} bind:this={ref} class={['sheet', cls]} {@attach swipeAway(() => onclose())}>
  <Grab onclose={() => onclose()} />
  <div class="sheet-body">{@render children()}</div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: var(--sheet-over, 55);
    background: var(--scrim);
    touch-action: none;
  }
  .sheet {
    position: fixed;
    inset: auto 0 0;
    z-index: var(--sheet-over, 55);
    display: flex;
    flex-direction: column;
    width: 100%;
    max-width: 480px;
    max-height: 85vh;
    max-height: 85dvh;
    margin: 0 auto;
    padding-top: 28px;
    border-radius: 18px 18px 0 0;
    background: var(--page);
    box-shadow: var(--shadow);
    outline: none;
  }
  .sheet-body {
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0 18px calc(18px + env(safe-area-inset-bottom));
  }
  :global(:root:not([data-still])) .sheet {
    animation: rise 160ms ease-out;
  }
  @keyframes rise {
    from {
      translate: 0 100%;
    }
  }
</style>
