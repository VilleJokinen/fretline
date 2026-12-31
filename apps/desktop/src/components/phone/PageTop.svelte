<!-- The top of a page on a phone: the way back if there is one, its name, and what it offers. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import CaretLeft from '../../ui/icons/CaretLeft.svelte';
  import IconButton from '../../ui/IconButton.svelte';

  let { title, back, children }: { title: string; back?: { to: string; go: () => void }; children?: Snippet } = $props();
</script>

<header>
  {#if back}<IconButton class="back" icon={CaretLeft} label="Back to {back.to}" onclick={back.go} />{/if}
  <h1 id="page-name">{title}</h1>
  {@render children?.()}
</header>

<style>
  header {
    justify-content: flex-end;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    min-height: 52px;
    margin: 0 -6px 6px 2px;
  }
  h1 {
    /* What it offers goes under it when the text is much larger. */
    flex: 1 1 3.9em;
    min-width: 0;
    margin: 0;
    font-size: 26px;
    font-weight: 700;
    letter-spacing: -0.015em;
    line-height: 1.2;
    overflow-wrap: break-word;
  }
  header > :global(.part) {
    min-width: 44px;
    height: 44px;
  }
  header :global(.part > .icon) {
    width: 22px;
    height: 22px;
  }
  header :global(.back) {
    margin-left: -14px;
  }
</style>
