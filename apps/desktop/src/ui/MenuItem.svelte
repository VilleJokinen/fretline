<!-- A row of a menu: icon, words, and at the end its key or, when it can't be used, the reason in words. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import type { IconComponent } from './Icon.svelte';
  import Check from './icons/Check.svelte';

  let {
    icon: Icon,
    keys,
    blocked,
    checked,
    danger = false,
    children,
    end,
    onclick,
    class: cls,
    ...rest
  }: HTMLButtonAttributes & {
    icon?: IconComponent;
    keys?: string;
    /** Why it can't be used now. It can still be reached, so that the reason can be read. */
    blocked?: string;
    /** For a row that is switched on and off, or one of a few. */
    checked?: boolean;
    /** Delete, remove, leave. */
    danger?: boolean;
    children: Snippet;
    /** Instead of the key: an arrow for a submenu, "last edited". */
    end?: Snippet;
  } = $props();
</script>

<button
  type="button"
  role={checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
  tabindex="-1"
  aria-checked={checked}
  aria-disabled={blocked ? 'true' : undefined}
  title={blocked}
  {...rest}
  class={['row', { danger }, cls]}
  onclick={(e) => !blocked && onclick?.(e)}
>
  <span class="lead">{#if Icon}<Icon size={18} />{:else if checked}<Check size={15} />{/if}</span>
  <span class="words">{@render children()}</span>
  {#if blocked || keys || end}<span class="end">{#if blocked}{blocked}{:else if end}{@render end()}{:else}{keys}{/if}</span>{/if}
</button>

<style>
  .row {
    display: flex;
    align-items: center;
    gap: 11px;
    width: 100%;
    min-height: 36px;
    padding: 4px 9px;
    border-radius: 8px;
    background: none;
    font-weight: 500;
    text-align: left;
    white-space: nowrap;
  }
  .row:hover:not([aria-disabled]),
  .row:focus-visible:not([aria-disabled]) {
    --dim: var(--ink);
    background: var(--key2);
  }
  .row:focus-visible {
    outline-offset: -2.5px;
  }
  .row[aria-disabled] {
    background: none;
    color: var(--dim);
    cursor: default;
  }
  /* The button's own hover rule makes dim ink: not for a row that can't be used. */
  .row[aria-disabled]:hover:not(:disabled) {
    --dim: inherit;
  }
  .lead {
    display: grid;
    flex: none;
    place-items: center;
    width: 18px;
    color: var(--dim);
  }
  .danger .lead {
    color: inherit;
  }
  @media (pointer: coarse) {
    .row {
      min-height: 44px;
    }
  }
  .end {
    min-width: 0;
    margin-left: auto;
    padding-left: 14px;
    overflow: hidden;
    color: var(--dim);
    font-size: 12.5px;
    text-overflow: ellipsis;
  }
</style>
