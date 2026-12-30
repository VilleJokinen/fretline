<!-- A line of the panel that does something: an icon, a word, and on the right a word on how. -->
<script lang="ts">
  import type { ComponentProps } from 'svelte';
  import Button from '../../ui/Button.svelte';

  let { note, children, ...rest }: ComponentProps<typeof Button> & { note?: string } = $props();
</script>

<span class="line">
  <Button size="large" {...rest}>{@render children()}{#if note}<span class="note">{note}</span>{/if}</Button>
</span>

<style>
  .line {
    display: flex;
  }
  .line > :global(button) {
    flex: 1;
    justify-content: flex-start;
    gap: 9px;
  }
  .line :global(.words) {
    flex: 1;
    justify-items: start;
  }
  .line :global(.words > span) {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    width: 100%;
  }
  .note {
    color: var(--dim);
    font-size: 13px;
    font-weight: 500;
  }
</style>
