<!--
  A line of Settings: what it is, one plain line about it when that is needed, and what changes it at the right.
  With `checked` it is a switch, and the whole line presses it.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import Switch from '../../ui/Switch.svelte';

  let {
    title,
    sub,
    checked,
    onchange,
    disabled,
    wide = false,
    children,
  }: {
    title: string;
    sub?: string | Snippet;
    checked?: boolean;
    onchange?: (on: boolean) => void;
    disabled?: boolean;
    /** On a phone the control goes under the words. */
    wide?: boolean;
    /** The control. It is named by the title: `aria-labelledby={ids.title}`. */
    children?: Snippet<[{ title: string; sub: string | undefined }]>;
  } = $props();
  const id = $props.id();
  const ids = $derived({ title: `${id}-t`, sub: sub ? `${id}-s` : undefined });
</script>

{#snippet words()}
  <span class="words">
    <span id={ids.title} class="title">{title}</span>
    {#if sub}<span id={ids.sub} class="sub">{#if typeof sub === 'string'}{sub}{:else}{@render sub()}{/if}</span>{/if}
  </span>
{/snippet}

{#if checked !== undefined}
  <label class="line">
    {@render words()}
    <Switch bind:checked={() => checked, (on) => onchange?.(on)} {disabled} aria-labelledby={ids.title} aria-describedby={ids.sub} />
  </label>
{:else}
  <div class="line" class:wide>
    {@render words()}
    {#if children}<span class="control">{@render children(ids)}</span>{/if}
  </div>
{/if}

<style>
  .line {
    display: flex;
    align-items: center;
    gap: 16px;
    min-height: 52px;
    padding: 6px 0;
    border-bottom: 1px solid var(--line);
  }
  label {
    cursor: pointer;
  }
  .words {
    display: grid;
    flex: 1;
    min-width: 0;
    line-height: 1.35;
  }
  .title {
    overflow-wrap: anywhere;
  }
  .sub {
    color: var(--dim);
    font-size: 13.5px;
    overflow-wrap: anywhere;
  }
  .control {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    max-width: 60%;
  }
  .control :global(.field) {
    width: 170px;
  }
  .control :global(.slider) {
    width: 230px;
  }
  .control :global(.slider .number) {
    text-align: right;
  }
  /* A low window: closer together, so that a section still fits it. */
  @media (max-height: 700px) and (min-width: 700px) {
    .line {
      min-height: 46px;
      padding: 4px 0;
    }
  }
  @media (max-width: 699px) {
    .line {
      gap: 12px;
    }
    .wide {
      display: grid;
      gap: 6px;
      padding: 9px 0;
    }
    .wide .control {
      justify-content: flex-start;
      max-width: 100%;
    }
    .wide .control :global(.field) {
      flex: 1 1 170px;
    }
    .wide .control :global(.slider) {
      width: 100%;
    }
  }
</style>
