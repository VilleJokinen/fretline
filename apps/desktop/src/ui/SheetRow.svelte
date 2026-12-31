<!-- A line of a phone's sheet: icon, words, and at the end what it is now ("Page", "2") or why it can't be used. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import type { IconComponent } from './Icon.svelte';

  let {
    icon: Icon,
    end,
    faint = false,
    children,
    class: cls,
    ...rest
  }: HTMLButtonAttributes & {
    icon: IconComponent;
    end?: string | number;
    /** What it names isn't here: a press only says why. */
    faint?: boolean;
    children: Snippet;
  } = $props();
</script>

<button type="button" {...rest} class={['line', { faint }, cls]}>
  <Icon size={22} /><span class="words">{@render children()}</span>{#if end !== undefined && end !== ''}<span class="end">{end}</span>{/if}
</button>

<style>
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 14px;
    width: 100%;
    min-height: 52px;
    padding: 4px 8px;
    border-radius: 12px;
    background: none;
    font-size: 15px;
    text-align: left;
  }
  .line :global(.icon) {
    flex: none;
    color: var(--dim);
  }
  .words {
    flex: 0 0 auto;
    max-width: 75%;
  }
  .end {
    flex: 0 1 auto;
    min-width: 0;
    margin-left: auto;
    overflow: hidden;
    color: var(--dim);
    font-size: 14px;
    font-weight: 500;
    text-align: right;
    text-overflow: ellipsis;
  }
  .faint {
    color: var(--dim);
  }
</style>
