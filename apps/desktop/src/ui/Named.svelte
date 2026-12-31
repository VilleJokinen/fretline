<!-- A choice bar, a number or another control with its name above it, as a Field has. The control is named by it: `aria-labelledby={id}`. -->
<script lang="ts">
  import type { Snippet } from 'svelte';

  let { label, children }: { label: string; children: Snippet<[string]> } = $props();
  const id = $props.id();
</script>

<div class="named">
  <span {id}>{label}</span>
  {@render children(id)}
</div>

<style>
  .named {
    display: grid;
    gap: 4px;
    justify-items: start;
    min-width: 0;
  }
  span {
    font-weight: 600;
  }
  /* As high as the fields beside it. */
  .named > :global(.bar button) {
    height: 32px;
  }
  @media (pointer: coarse) {
    .named > :global(.bar button) {
      height: 44px;
    }
  }
</style>
