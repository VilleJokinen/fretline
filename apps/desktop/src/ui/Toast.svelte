<!--
  A line at the bottom that something is done, with the way back. Its place and how long it stays are the screen's
  (App.svelte). `failed`: what is wrong, and the button that does something about it.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { IconComponent } from './Icon.svelte';

  let {
    children,
    action,
    onaction,
    failed,
  }: {
    children: Snippet;
    action?: string;
    onaction?: () => void;
    /** The warning icon, which makes it a message about something that failed. */
    failed?: IconComponent;
  } = $props();
  const Warning = $derived(failed);
</script>

<div class="toast" class:float={failed} class:failed>
  {#if Warning}<Warning size={19} />{/if}
  <span>{@render children()}</span>
  {#if action}<button type="button" onclick={onaction}>{action}</button>{/if}
</div>

<style>
  .toast {
    display: flex;
    align-items: center;
    gap: 14px;
    min-height: 46px;
    padding: 7px 16px;
    border-radius: 11px;
    font-weight: 600;
  }
  .toast:has(button) {
    padding-right: 8px;
  }
  .toast:not(.failed) {
    background: var(--ink);
    color: var(--on-ink);
    box-shadow: var(--shadow);
  }
  .failed :global(.icon) {
    color: var(--record);
  }
  button {
    flex: none;
    min-height: 32px;
  }
  .toast:not(.failed) button {
    background: color-mix(in oklab, var(--on-ink) 12%, var(--ink));
    color: var(--on-ink);
  }
  .toast:not(.failed) button:hover {
    background: color-mix(in oklab, var(--on-ink) 22%, var(--ink));
  }
  .toast:not(.failed) button:focus-visible {
    outline-color: var(--on-ink);
    outline-offset: -4px;
  }
</style>
