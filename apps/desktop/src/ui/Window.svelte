<!--
  One job from start to finish, while the music can wait. It closes with its buttons or Esc. It never opens a second
  window: it changes its content. `buttons` lie at the bottom right, the main one last.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLDialogAttributes } from 'svelte/elements';
  import IconButton from './IconButton.svelte';
  import X from './icons/X.svelte';

  let {
    title,
    open,
    width = 480,
    onclose,
    buttons,
    children,
    class: cls,
    ...rest
  }: Omit<HTMLDialogAttributes, 'title' | 'open' | 'onclose'> & {
    title: string;
    open: boolean;
    width?: number;
    onclose: () => void;
    buttons?: Snippet;
    children: Snippet;
  } = $props();

  const id = $props.id();
  let dialog: HTMLDialogElement;
  $effect(() => {
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  });
</script>

<!-- The keys belong to the window while it is open, not to the player. -->
<dialog
  {...rest}
  bind:this={dialog}
  class={['window', cls]}
  style:width="min({width}px, calc(100vw - 24px))"
  aria-labelledby={id}
  onclose={() => open && onclose()}
  onkeydown={(e) => e.stopPropagation()}
>
  <header>
    <h2 {id}>{title}</h2>
    <IconButton icon={X} label="Close" onclick={onclose} />
  </header>
  <div class="body">{@render children()}</div>
  {#if buttons}<footer>{@render buttons()}</footer>{/if}
</dialog>

<style>
  .window {
    max-height: calc(100dvh - 24px);
    padding: 0;
    border: 0;
    border-radius: 18px;
    background: var(--page);
    color: var(--ink);
    box-shadow: var(--shadow);
  }
  .window[open] {
    display: flex;
    flex-direction: column;
  }
  .window::backdrop {
    background: var(--scrim);
  }
  header {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 12px 6px 22px;
  }
  h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 700;
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 4px 22px 22px;
  }
  footer {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
    padding: 0 22px 20px;
  }
</style>
