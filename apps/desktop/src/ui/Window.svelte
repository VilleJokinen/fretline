<!--
  One job from start to finish, while the music can wait. It closes with its buttons or Esc. It never opens a second
  window: it changes its content. `buttons` lie at the bottom right, the main one last, Cancel or Not now as a plain one
  before it. Without them it has a ×. The focus goes in when it opens, to what has `autofocus` or else the first control,
  and back to what opened it when it closes.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLDialogAttributes } from 'svelte/elements';
  import { keepFocus } from '../platform/keepFocus.ts';
  import Grab from './Grab.svelte';
  import IconButton from './IconButton.svelte';
  import X from './icons/X.svelte';
  import { swipeAway } from './sheet.ts';

  let {
    title,
    sub,
    open,
    width = 480,
    look = 'window',
    onclose,
    onkeydown,
    aside,
    buttons,
    children,
    class: cls,
    ...rest
  }: Omit<HTMLDialogAttributes, 'title' | 'open' | 'onclose'> & {
    title: string;
    /** A second line under the heading. */
    sub?: string;
    open: boolean;
    width?: number;
    /**
     * `sheet` lies at the bottom edge, for a phone, and closes as Sheet does: a swipe down, its handle, a tap above it.
     * `tray` is one without a heading. `bare` is only the surface: the content brings its own heading and layout. `title`
     * names those two. `full` covers a phone's screen, for what comes before anything else: a large heading, and the buttons
     * under the content, each as wide as it.
     */
    look?: 'window' | 'sheet' | 'tray' | 'bare' | 'full';
    onclose: () => void;
    /** Beside the heading. */
    aside?: Snippet;
    buttons?: Snippet;
    children: Snippet;
  } = $props();

  const id = $props.id();
  const sheet = $derived(look === 'sheet' || look === 'tray');
  const headed = $derived(look !== 'tray' && look !== 'bare');
  let dialog: HTMLDialogElement;
  let body: HTMLElement | undefined = $state();
  let textOnly = $state(false);
  $effect(() => {
    if (open && !dialog.open) {
      dialog.showModal();
      if (!body) return;
      const control = body.querySelector<HTMLElement>(':is(button, input, select, textarea, summary):not(:disabled), a[href]');
      // Only text: the keyboard can scroll it.
      textOnly = !control && body.scrollHeight > body.clientHeight;
      // Browsers that do that by themselves give it the focus also when there are controls in it: they come first.
      if (control && document.activeElement === body) control.focus();
    }
    if (!open && dialog.open) dialog.close();
  });
  $effect(() => (open ? keepFocus(dialog) : undefined));

  /** Close now instead of when `open` has changed, so that the focus is back before what comes next. */
  export function close() {
    dialog.close();
  }
</script>

<!-- The control that had the focus is gone and no other has it yet: Esc is still the window's. -->
<svelte:document
  onkeydown={(e) => {
    if (open && dialog.open && e.key === 'Escape' && e.target === document.body) onkeydown?.(e as KeyboardEvent & { currentTarget: never });
  }}
/>

<!-- The keys belong to the window while it is open, not to the player. The close event comes a little later: one from
     before it was opened again is none of our business. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions: Esc is the keyboard way. -->
<dialog
  {...rest}
  bind:this={dialog}
  class={['window', look, { sheet }, cls]}
  style:--width="{width}px"
  aria-label={headed ? undefined : title}
  aria-labelledby={headed ? id : undefined}
  oncancel={(e) => {
    // Esc: said now, so that the button that opened it can be pressed again before the close event. A file field inside says "cancel" too.
    if (e.target === dialog && open) onclose();
  }}
  onclose={() => open && !dialog.open && onclose()}
  onclick={(e) => sheet && e.target === dialog && onclose()}
  onkeydown={(e) => {
    onkeydown?.(e);
    e.stopPropagation();
  }}
  {@attach sheet && swipeAway(() => onclose())}
>
  {#if sheet}<Grab onclose={() => onclose()} />{/if}
  {#if look === 'bare'}
    {@render children()}
  {:else}
    {#if headed}<header>
      <div class="heading">
        <h2 {id}>{title}</h2>
        {#if sub}<p>{sub}</p>{/if}
      </div>
      {@render aside?.()}
      {#if !buttons && !sheet}<IconButton icon={X} label="Close" data-moves onclick={onclose} />{/if}
    </header>{/if}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="body" tabindex={textOnly ? 0 : undefined} bind:this={body}>{@render children()}</div>
    {#if buttons}<footer>{@render buttons()}</footer>{/if}
  {/if}
</dialog>

<style>
  /* In the middle of what a phone's notch and home bar leave free. */
  .window {
    --beside: calc(env(safe-area-inset-left) + env(safe-area-inset-right));
    inset: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
    width: min(var(--width), calc(100vw - 24px - var(--beside)));
    max-width: none;
    max-height: calc(100dvh - 24px - env(safe-area-inset-top) - env(safe-area-inset-bottom));
    padding: 0;
    border: 0;
    border-radius: 18px;
    background: var(--page);
    color: var(--ink);
    box-shadow: var(--shadow);
    flex-direction: column;
    overflow: hidden;
  }
  .window[open] {
    display: flex;
  }
  .window::backdrop {
    background: var(--scrim);
  }
  .sheet {
    inset: 0;
    width: min(var(--width), 100vw);
    max-height: 85vh;
    max-height: 85dvh;
    margin: auto auto 0;
    padding-top: 28px;
    border-radius: 18px 18px 0 0;
    /* The handle reaches out of it. The content scrolls inside. */
    overflow: visible;
  }
  :global(:root:not([data-still])) .sheet[open] {
    animation: rise 160ms ease-out;
  }
  @keyframes rise {
    from {
      translate: 0 100%;
    }
  }
  header {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    justify-content: flex-end;
    align-items: center;
    gap: 8px;
    min-height: 54px;
    padding: 12px 12px 4px 22px;
  }
  .heading {
    flex: 1 1 8em;
    min-width: 0;
  }
  h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 700;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  p {
    margin: 0;
    color: var(--dim);
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
  }
  /* 6 px at the top, or the ring around the first control is cut off. */
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 6px 22px 22px;
  }
  .body:not(:last-child) {
    padding-bottom: 10px;
  }
  footer {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    padding: 12px 22px 20px;
  }
  /* A long word, or large text: a second line instead of a button wider than the window. */
  footer :global(button) {
    height: auto;
    min-height: 36px;
  }
  footer :global(button),
  .body :global(button.part) {
    max-width: 100%;
    white-space: normal;
  }
  .body :global(button.part:has(> .words)) {
    --least: 36px;
    height: auto;
    min-height: var(--least);
  }
  .body :global(button.part.small) {
    --least: 30px;
  }
  .body :global(button.part.large) {
    --least: 40px;
  }
  .body:focus-visible {
    outline-offset: -3px;
    border-radius: 18px;
  }
  .sheet header {
    min-height: 0;
    padding: 0 16px 6px;
  }
  .sheet h2 {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sheet .body {
    padding: 4px 16px max(14px, env(safe-area-inset-bottom));
    overflow-x: hidden;
  }
  .full {
    inset: 0;
    width: 100vw;
    height: 100vh;
    height: 100dvh;
    max-height: none;
    padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
    border-radius: 0;
    background: var(--frame);
    box-shadow: none;
    overflow-y: auto;
  }
  .full > * {
    width: 100%;
    max-width: 480px;
    margin: 0 auto;
    padding-inline: 18px;
  }
  .full header {
    padding-block: min(12vh, 96px) 12px;
  }
  .full h2 {
    font-size: 26px;
    letter-spacing: -0.015em;
    line-height: 1.2;
  }
  .full .heading p {
    margin-top: 6px;
    font-size: 14px;
  }
  /* All of it scrolls, so that nothing is squeezed when the keyboard is up. */
  .full .body {
    flex: none;
    overflow: visible;
  }
  .full footer {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    padding-block: 8px 24px;
  }
  .full footer :global(button) {
    min-height: 50px;
    font-size: 15px;
  }
  @media (pointer: coarse) {
    .body :global(button.part:has(> .words)),
    footer :global(button) {
      min-height: 44px;
    }
  }
</style>
