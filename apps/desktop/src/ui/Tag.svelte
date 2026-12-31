<!-- The name of a song part inside text, on its colour. -->
<script lang="ts">
  import type { Snippet } from 'svelte';

  let { color, children }: { color: string; children: Snippet } = $props();
</script>

<span class="tag" style:background={color}>{@render children()}</span>

<style>
  .tag {
    display: inline-block;
    height: 1.44em;
    padding: 0 6px;
    border-radius: 4px;
    color: var(--on-paint);
    font-size: 12.5px;
    font-weight: 700;
    line-height: 1.44;
    white-space: nowrap;
  }
</style>
