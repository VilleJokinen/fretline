<!--
  Something needs the user: one line under the top bar or a page's head, with one main button at most
  (docs/38-design.md#messages). What is so, then what it means. In a narrow place the buttons are under the text.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import type { IconComponent } from './Icon.svelte';

  let {
    title,
    icon: Icon,
    children,
    actions,
    more,
    ...rest
  }: Omit<HTMLAttributes<HTMLElement>, 'title'> & {
    title: string;
    icon: IconComponent;
    children?: Snippet;
    actions?: Snippet;
    /** Under the line, when the user asked for it. */
    more?: Snippet;
  } = $props();
</script>

<div class="box">
  <section aria-label={title} {...rest} class="notice-line">
    <span class="mark"><Icon size={19} /></span>
    <p><strong>{title}</strong>{' '}{#if children}<span class="says">{@render children()}</span>{/if}</p>
    {#if actions}<div class="actions">{@render actions()}</div>{/if}
    {#if more}<div class="more">{@render more()}</div>{/if}
  </section>
</div>

<style>
  .box {
    container-type: inline-size;
  }
  .notice-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 12px;
    min-height: 44px;
    padding: 6px 7px 6px 15px;
    border-radius: 12px;
    background: var(--key);
  }
  .mark {
    display: grid;
    flex: none;
  }
  p {
    flex: 1 1 0;
    min-width: 0;
    margin: 0;
    line-height: 1.4;
  }
  strong {
    margin-right: 8px;
    font-weight: 600;
  }
  .says {
    color: var(--dim);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
  }
  /* On the line's own shade a quiet button would not show, nor what is under the pointer. */
  .actions :global(button:not(.primary, .ghost, .danger)),
  .actions :global(button:is(.ghost, .danger):hover:not(:disabled)) {
    background: var(--key2);
  }
  .more {
    flex-basis: 100%;
    padding: 0 8px 6px 31px;
    color: var(--dim);
  }
  @container (max-width: 639px) {
    .notice-line {
      align-items: flex-start;
      padding: 10px 10px 8px 12px;
    }
    .actions {
      flex-basis: 100%;
    }
    .more {
      padding-left: 0;
    }
  }
  @media (pointer: coarse) {
    .actions :global(button) {
      min-width: 44px;
      min-height: 44px;
    }
  }
</style>
