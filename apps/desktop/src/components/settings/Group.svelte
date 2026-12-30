<!-- Settings that belong together, under a heading of their own. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { getLevel } from './view.svelte.ts';

  let { title, children }: { title?: string; children: Snippet } = $props();
  const id = $props.id();
  const tag = `h${getLevel() + 1}`;
</script>

<section aria-labelledby={title ? id : undefined}>
  {#if title}<svelte:element this={tag} {id} class="group">{title}</svelte:element>{/if}
  {@render children()}
</section>

<style>
  .group {
    margin: 20px 0 2px;
    font-size: 14px;
    font-weight: 700;
    line-height: 20px;
  }
  section:first-child > .group {
    margin-top: 8px;
  }
  @media (max-height: 700px) {
    .group {
      margin-top: 14px;
    }
  }
  /* The last line of a section has nothing under it to keep apart. */
  section:last-child > :global(.line:last-child) {
    border-bottom: 0;
  }
</style>
