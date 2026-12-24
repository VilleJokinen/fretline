<!-- Tags in a list to tick: a long one must not push the songs off the screen. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { parseQuery } from '../../library/library.ts';
  import { escapeCloses } from '../../platform/focus.ts';
  import CaretDown from '../../ui/icons/CaretDown.svelte';
  import Tag from '../../ui/icons/Tag.svelte';

  let { app }: { app: App } = $props();

  const active = $derived(parseQuery(app.query).tags);
  let open = $state(false);
  let find = $state('');
  let box = $state<HTMLElement>();
  // Tags ticked when it opened come first, so they can be cleared without scrolling. The order holds while it
  // is open: moving a row would take the focus off its box.
  let pinned = $state<string[]>([]);
  const isPinned = (tag: string) => Number(pinned.includes(tag.toLowerCase()));
  const shown = $derived(
    app.tags
      .filter((t) => t.tag.toLowerCase().includes(find.trim().toLowerCase()))
      .sort((a, b) => isPinned(b.tag) - isPinned(a.tag)),
  );
  function toggle() {
    open = !open;
    if (open) pinned = [...active];
  }
  function clear() {
    for (const t of app.tags) if (active.includes(t.tag.toLowerCase())) app.toggleTag(t.tag);
  }
</script>

<svelte:window onpointerdown={(e) => open && box && !box.contains(e.target as Node) && (open = false)} />

<div class="tags" bind:this={box} use:escapeCloses={{ open: () => open, close: () => (open = false) }}>
  <button class="ghost chip-like" class:on={active.length > 0} aria-expanded={open} aria-haspopup="true" onclick={toggle}
    ><Tag size={15} /><span>Tags{active.length ? `, ${active.length}` : ''}</span><CaretDown size={10} /></button
  >
  {#if open}
    <div class="pop float" data-layer role="group" aria-label="Filter by tag">
      {#if app.tags.length > 8}<input type="search" placeholder="Find a tag" aria-label="Find a tag" bind:value={find} />{/if}
      <div class="list">
        {#each shown as t (t.tag.toLowerCase())}
          {@const on = active.includes(t.tag.toLowerCase())}
          <label class:on>
            <input type="checkbox" checked={on} onchange={() => app.toggleTag(t.tag)} />
            <span class="name">{t.tag}</span>
            <span class="dim">{t.count}</span>
          </label>
        {:else}
          <p class="dim">No tag matches.</p>
        {/each}
      </div>
      <div class="foot dim">
        <span>Songs with every ticked tag</span>
        {#if active.length}<button class="ghost" onclick={clear}>Clear</button>{/if}
      </div>
    </div>
  {/if}
</div>

<style>
  .tags {
    position: relative;
  }
  .chip-like {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    height: 32px;
    padding: 0 10px;
    border-radius: 8px;
    font-size: 13.5px;
  }
  .pop {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    z-index: 20;
    width: 240px;
    max-width: calc(100vw - 48px);
    padding: 8px;
  }
  .pop > input {
    width: 100%;
    margin-bottom: 6px;
  }
  .list {
    max-height: 280px;
    overflow: auto;
  }
  label {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 6px;
    border-radius: 6px;
    font-size: 13.5px;
    cursor: pointer;
  }
  label:hover,
  label.on {
    --dim: var(--ink);
    background: var(--key2);
  }
  label input {
    margin: 0;
  }
  .name {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dim {
    color: var(--dim);
    font-size: 12.5px;
  }
  p {
    margin: 6px;
  }
  .foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: 4px;
    padding: 6px 6px 0;
    border-top: 1px solid var(--line);
  }
</style>
