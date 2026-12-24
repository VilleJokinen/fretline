<!-- The Edit tab's menu in the top bar: which track to edit. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import type { App } from '../app.svelte.ts';

  let { app, anchor }: { app: App; anchor: HTMLElement | undefined } = $props();
  let root: HTMLDivElement;

  const PALETTE = ['#e69f00', '#2fbf8f', '#56b4e9', '#cc79a7', '#f0e442', '#d55e00', '#0072b2', '#9aa3ad'];
  const KIND: Record<string, string> = { guitar: 'Guitar', bass: 'Bass', drums: 'Drums', keys: 'Keys' };
  /** The tracks the Edit menu offers, with what kind they are. */
  const items = $derived(
    app.mixer.map((m) => {
      const t = (app.editSong ?? app.songData)?.tracks[m.index];
      const kind = t ? (KIND[t.kind] ?? t.kind) : m.isPercussion ? 'Drums' : '';
      const strings = t && 'tuning' in t && Array.isArray(t.tuning) ? `${t.tuning.length} strings` : '';
      return { index: m.index, name: t?.name ?? m.name, detail: [kind, strings].filter(Boolean).join(' · '), color: PALETTE[m.index % PALETTE.length]! };
    }),
  );
  const menuPos = $derived.by(() => {
    const r = anchor?.getBoundingClientRect();
    return r ? { top: r.bottom + 4, right: Math.max(8, window.innerWidth - r.right - 60) } : { top: 60, right: 8 };
  });
  function menuKey(e: KeyboardEvent) {
    const items = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('.mi')];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      app.editMenuOpen = false;
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
    }
  }
  onMount(() => root.querySelector<HTMLButtonElement>('.mi.sel, .mi')?.focus());
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="menu-scrim" onpointerdown={() => (app.editMenuOpen = false)}></div>
<div bind:this={root} class="edit-menu" data-layer role="menu" tabindex="-1" aria-label="Edit which track?" style:top="{menuPos.top}px" style:right="{menuPos.right}px" data-own-keys onkeydown={menuKey}>
  <div class="mh">Edit which track?</div>
  {#if app.editBlocker && !app.editing}
    <p class="why">{app.editBlocker}</p>
  {:else}
    {#if app.current?.source === 'builtin' || (app.current && app.current.format !== 'json')}
      <p class="why">You'll edit a copy; the original stays as it is.</p>
    {/if}
    {#each items as t (t.index)}
      <button
        role="menuitemradio"
        aria-checked={app.editing && app.editTrack === t.index}
        class="mi"
        class:sel={app.editing && app.editTrack === t.index}
        onclick={() => app.setMode('edit', t.index)}
      >
        <span class="sw" style:background={t.color}></span>
        <span class="txt"><b>{t.name}</b><span class="k">{t.detail}</span></span>
        {#if app.editing && app.editTrack === t.index}<span class="tick">editing</span>
        {:else if !app.editing && app.lastEditedTrack === t.index}<span class="tick dim">last edited</span>{/if}
      </button>
    {/each}
    {#if app.editing}
      <hr />
      <button role="menuitem" class="mi" onclick={() => ((app.editMenuOpen = false), (app.trackSetupOpen = true))}>
        <span class="sw none"></span><span class="txt"><b>Track setup…</b><span class="k">Add, remove, rename, retune</span></span>
      </button>
    {/if}
  {/if}
</div>

<style>
  .menu-scrim {
    position: fixed;
    inset: 0;
    z-index: 59;
  }
  .edit-menu {
    position: fixed;
    z-index: 60;
    width: 290px;
    max-height: calc(100vh - 80px);
    overflow: auto;
    padding: 6px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: 0 12px 32px rgb(0 0 0 / 40%);
  }
  .mh {
    padding: 4px 8px 6px;
    font-size: 11px;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--text-dim);
  }
  .why {
    margin: 2px 8px 6px;
    font-size: 12px;
    color: var(--text-dim);
  }
  .mi {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    text-align: left;
    background: none;
    border: 0;
    padding: 7px 8px;
  }
  .mi:hover {
    background: var(--surface2);
  }
  .mi.sel {
    background: color-mix(in srgb, var(--accent) 14%, transparent);
  }
  .mi .sw {
    flex: none;
    width: 10px;
    height: 10px;
    border-radius: 50%;
  }
  .mi .sw.none {
    background: none;
  }
  .mi .txt {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1;
  }
  .mi b {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .mi .k {
    font-size: 12px;
    color: var(--text-dim);
  }
  .tick {
    font-size: 12px;
    color: var(--accent);
  }
  .tick.dim {
    color: var(--text-dim);
  }
  .edit-menu hr {
    border: 0;
    border-top: 1px solid var(--border);
    margin: 6px 0;
  }
</style>
