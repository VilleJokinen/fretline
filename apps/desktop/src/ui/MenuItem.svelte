<!-- A row of a menu: icon, words, and at the end its key, a note or, when it can't be used, the reason in words. -->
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
    as = 'tick',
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
    /** How it shows that. */
    as?: 'tick' | 'one' | 'switch';
    /** Delete, remove, leave. */
    danger?: boolean;
    children: Snippet;
    /** Instead of the key: an arrow for a submenu, "last edited". */
    end?: Snippet;
  } = $props();
</script>

<button
  type="button"
  role={checked === undefined ? 'menuitem' : as === 'one' ? 'menuitemradio' : 'menuitemcheckbox'}
  tabindex="-1"
  aria-checked={checked}
  aria-disabled={blocked ? 'true' : undefined}
  {...rest}
  class={['row', { danger }, cls]}
  onclick={(e) => !blocked && onclick?.(e)}
>
  {#if Icon || (checked !== undefined && as !== 'switch')}
    <span class="lead">{#if Icon}<Icon size={18} />{:else if checked}<Check size={15} />{/if}</span>
  {/if}
  <span class="words">{@render children()}</span>
  {#if blocked}<span class="end why">{blocked}</span>
  {:else if end}<span class="end">{@render end()}</span>
  {:else if keys}<span class="end">{keys.replace(/\+(?=.)/g, ' ')}</span>{/if}
  {#if as === 'switch'}<span class="sw" class:on={checked}></span>
  {:else if Icon && checked}<span class="tick"><Check size={15} /></span>{/if}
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
  }
  /* The row that will be picked: under the pointer, or where the keys are. */
  :global([role='menu']:not([data-by-keys])) .row:hover:not([aria-disabled]),
  .row:focus-visible:not([aria-disabled]) {
    --dim: color-mix(in oklab, var(--on-ink) 75%, var(--ink));
    background: var(--ink);
    color: var(--on-ink);
    outline: none;
  }
  :global([data-by-keys]) .row:hover:not(:focus-visible, [aria-disabled]) {
    background: none;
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
  .danger:not([aria-disabled]) {
    color: var(--danger);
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
  .words {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .end {
    flex: 0 0 auto;
    max-width: 60%;
    margin-left: auto;
    padding-left: 14px;
    overflow: hidden;
    color: var(--dim);
    font-size: 12.5px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* A reason is read to its end. */
  .why {
    flex-shrink: 1;
    line-height: 1.3;
    text-align: right;
    white-space: normal;
  }
  .words:has(+ .why) {
    flex-shrink: 0;
  }
  .tick {
    display: grid;
    flex: none;
  }
  .words:nth-last-child(2) + .tick {
    margin-left: auto;
  }
  /* As a switch elsewhere (app.css), but the row is what is pressed. */
  .sw {
    position: relative;
    flex: none;
    width: 40px;
    height: 24px;
    margin-left: auto;
    border: 2px solid var(--field);
    border-radius: 12px;
  }
  .end + .sw {
    margin-left: 0;
  }
  .sw::after {
    content: '';
    position: absolute;
    top: 3px;
    left: 3px;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--dim);
    transition: translate 0.12s;
  }
  .sw.on {
    border-color: var(--ink);
    background: var(--ink);
  }
  .sw.on::after {
    background: var(--on-ink);
    translate: 16px;
  }
  .row:is(:hover, :focus-visible):not([aria-disabled]) .sw {
    border-color: currentColor;
  }
  :global(:root[data-still]) .sw::after {
    transition: none;
  }
  @media (pointer: coarse) {
    .row {
      min-height: 44px;
    }
  }
</style>
