<script lang="ts">
  import { focusAfterDialog } from '../platform/focus.ts';
  import type { App } from '../app.svelte.ts';
  import BandButton from './BandButton.svelte';
  import { bindingLabel, DEFAULT_SHORTCUTS, type Action } from '../shortcuts/shortcuts.ts';
  import { PRODUCT_NAME } from '../product.ts';

  let {
    app,
    phone,
    libraryShown,
    onToggleLibrary,
    onMore,
  }: { app: App; phone: boolean; libraryShown: boolean; onToggleLibrary: () => void; onMore: () => void } = $props();

  // Things in the overflow menu that need attention while it is closed.
  const recording = $derived(app.rec?.status === 'recording');
  const askGrade = $derived(!!app.loop?.enabled && app.recordsStats && app.settings.practice.grading && app.awaitingGrade);

  const key = (a: Action) => bindingLabel(app.settings.shortcuts[a] ?? DEFAULT_SHORTCUTS[a]);
  const tip = (label: string, a: Action) => `${label} (${key(a)})`;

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
  const editName = $derived((app.editSong ?? app.songData)?.tracks[app.editTrack]?.name ?? app.mixer[app.editTrack]?.name ?? '');
  let dd = $state<HTMLDivElement>();
  const menuPos = $derived.by(() => {
    void app.editMenuOpen;
    const r = dd?.getBoundingClientRect();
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
  let menuWasOpen = false;
  $effect(() => {
    // Picking a track or Escape removes the menu that had the focus: on to the score, where the editing keys work.
    if (!app.editMenuOpen && menuWasOpen) focusAfterDialog();
    menuWasOpen = app.editMenuOpen;
    if (app.editMenuOpen) queueMicrotask(() => document.querySelector<HTMLButtonElement>('.edit-menu .mi.sel, .edit-menu .mi')?.focus());
  });

  const title = $derived(app.score?.title || app.current?.title || PRODUCT_NAME);
  const meta = $derived.by(() => {
    const parts: string[] = [];
    const artist = app.score?.artist || app.current?.artist;
    if (artist) parts.push(artist);
    const first = app.score ? app.timeline?.bars[0] : undefined;
    if (first) {
      parts.push(`${Math.round(first.tempo)} BPM`);
      parts.push(first.timeSignature.join('/'));
    }
    return parts.join(' · ');
  });
</script>

<header class="topbar">
  <button
    class="ghost icon"
    class:on={libraryShown}
    aria-pressed={libraryShown}
    onclick={onToggleLibrary}
    title={tip(libraryShown ? 'Hide library' : 'Show library', 'toggleLibrary')}
    aria-label="Library"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></svg>
  </button>
  <img class="logo" src="/favicon.svg" alt="" width="26" height="26" />
  <div class="song">
    <h1>{title}</h1>
    {#if meta}<span class="meta">{meta}</span>{/if}
  </div>
  {#if app.current?.source === 'shared' && app.shared.state && !phone}<BandButton {app} />{/if}
  <div class="spacer"></div>
  <button class="search" onclick={() => (app.paletteOpen = true)} title={tip('Search songs, sections and commands', 'palette')} aria-label="Search">
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>
    <span class="label long">Songs, sections, commands</span><span class="label short">Search</span>
    <kbd>{key('palette')}</kbd>
  </button>
  {#if phone}
    <button class="ghost icon more" onclick={onMore} title="More" aria-label={askGrade ? 'More: grade the last pass' : recording ? 'More: recording' : 'More'}>
      <svg class="dots" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="12" cy="19" r="1" /></svg>
      {#if askGrade || recording}<span class="badge" class:recording></span>{/if}
    </button>
  {:else}
  {#if app.mode !== 'tracks'}
    <div class="cluster">
      <span class="cap">View</span>
      <div class="segmented" role="group" aria-label="Score view" title={tip('Switch view', 'cycleView')}>
        <button class:on={app.view === 'page'} aria-pressed={app.view === 'page'} onclick={() => app.setView('page')}>Page</button>
        <button class:on={app.view === 'horizontal'} aria-pressed={app.view === 'horizontal'} onclick={() => app.setView('horizontal')}>Strip</button>
        <button
          class:on={app.view === 'highway'}
          aria-pressed={app.view === 'highway'}
          disabled={app.editing}
          title={app.editing ? 'Highway is for playing: switch to Play' : undefined}
          onclick={() => app.setView('highway')}>Highway</button
        >
      </div>
    </div>
  {/if}
  <button class="focus" onclick={() => app.togglePracticeMode()} title={tip('Practice mode: just the score and the controls', 'practiceMode')} aria-label="Practice mode">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
    <span class="long">Practice</span>
  </button>
  <div class="sep"></div>
  <div class="cluster">
    <span class="cap">Mode</span>
    <div class="segmented modes" role="tablist" aria-label="Mode">
      <button role="tab" class:on={app.mode === 'play'} aria-selected={app.mode === 'play'} onclick={() => app.setMode('play')} title={tip('Play', 'modePlay')}>Play</button>
      {#if app.settings.display.tabEditor}
        <div class="dd" bind:this={dd}>
          <button
            role="tab"
            class="edit"
            class:on={app.editing}
            aria-selected={app.editing}
            aria-label={app.editing && editName ? `Edit: ${editName}` : 'Edit'}
            aria-haspopup="menu"
            aria-expanded={app.editMenuOpen}
            disabled={!app.mixer.length}
            onclick={() => (app.editMenuOpen = !app.editMenuOpen)}
            title={app.editBlocker ?? tip('Edit: choose a track', 'modeEdit')}
            >Edit{#if app.editing && editName}<span class="which">: {editName}</span>{/if}<span class="chev" aria-hidden="true">▾</span></button
          >
        </div>
      {/if}
      {#if app.backing}
        <button role="tab" class:on={app.mode === 'tracks'} aria-selected={app.mode === 'tracks'} onclick={() => app.setMode('tracks')} title={tip('Tracks: takes, backing audio and mixer', 'modeTracks')}
          >Tracks</button
        >
      {/if}
    </div>
  </div>
  <div class="sep"></div>
  <button class="ghost icon" onclick={() => (app.settingsOpen = true)} title="Settings" aria-label="Settings">
    <svg viewBox="0 0 24 24" aria-hidden="true"
      ><circle cx="12" cy="12" r="3" /><path
        d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"
      /></svg
    >
  </button>
  {/if}
</header>

{#if app.editMenuOpen}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="menu-scrim" onpointerdown={() => (app.editMenuOpen = false)}></div>
  <div class="edit-menu" data-layer role="menu" tabindex="-1" aria-label="Edit which track?" style:top="{menuPos.top}px" style:right="{menuPos.right}px" data-own-keys onkeydown={menuKey}>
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
{/if}

<style>
  .topbar {
    display: flex;
    align-items: center;
    gap: 10px;
    height: 56px;
    padding: 0 12px;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
  }
  .song {
    display: flex;
    align-items: baseline;
    gap: 10px;
    min-width: 0;
  }
  h1 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* On a wide window the details beside the title give way first; a very long title still ends in "…". */
  @media (min-width: 900px) {
    h1 {
      flex: 0 0 auto;
      max-width: 30vw;
    }
  }
  .meta {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: 12px;
    color: var(--text-dim);
    white-space: nowrap;
  }
  .logo {
    flex: none;
    display: block;
    border-radius: 6px;
  }
  .cluster {
    display: flex;
    flex-direction: column;
    gap: 2px;
    flex: none;
  }
  .cap {
    padding-left: 2px;
    font-size: 10px;
    line-height: 1;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--text-dim);
    white-space: nowrap;
  }
  .sep {
    flex: none;
    width: 1px;
    height: 28px;
    background: var(--border);
  }
  .modes button {
    font-weight: 600;
  }
  .modes button.on {
    box-shadow: inset 0 -2px var(--accent);
  }
  .dd {
    display: flex;
    border-left: 1px solid var(--border);
    border-right: 1px solid var(--border);
  }
  .modes .edit {
    gap: 0;
  }
  .edit .which {
    max-width: 120px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .chev {
    font-size: 10px;
    margin-left: 5px;
    opacity: 0.8;
  }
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
  .edit,
  .focus {
    height: 30px;
    display: flex;
    align-items: center;
    gap: 6px;
    white-space: nowrap;
  }
  .spacer {
    flex: 1;
  }
  .icon {
    width: 34px;
    height: 32px;
    padding: 0;
    display: grid;
    place-items: center;
  }
  svg {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
    display: block;
  }
  .search {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 300px;
    height: 32px;
    background: var(--bg);
    border-color: var(--control-border);
    color: var(--text-dim);
    text-align: left;
  }
  .search .label {
    flex: 1;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .search .short {
    display: none;
  }
  kbd {
    font: inherit;
    font-size: 11px;
    padding: 0 5px;
    line-height: 16px;
    border: 1px solid var(--border);
    border-radius: 4px;
  }
  .segmented {
    display: flex;
    border: 1px solid var(--border);
    border-radius: 6px;
    overflow: hidden;
  }
  .segmented button {
    border: 0;
    border-radius: 0;
    background: none;
    color: var(--text-dim);
    height: 30px;
  }
  .segmented button.on {
    background: var(--border);
    color: var(--text);
  }
  @media (max-width: 1180px) {
    .focus .long {
      display: none;
    }
    .search {
      width: 200px;
    }
    .search .long {
      display: none;
    }
    .search .short {
      display: block;
    }
  }
  .more {
    position: relative;
  }
  .badge {
    position: absolute;
    top: 7px;
    right: 7px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--accent);
  }
  .badge.recording {
    background: var(--danger);
  }
  @media (max-width: 1099px) {
    .topbar {
      gap: 8px;
    }
    .song {
      flex: 1;
    }
    h1 {
      min-width: 0;
    }
    .spacer {
      display: none;
    }
    .search {
      flex: none;
      justify-content: center;
      width: 36px;
      padding: 0;
      background: none;
      border-color: transparent;
    }
    .search .short,
    .search .long,
    .search kbd {
      display: none;
    }
  }
  @media (max-width: 899px) {
    .meta {
      display: none;
    }
  }
  @media (pointer: coarse) {
    .topbar {
      height: 60px;
    }
    kbd {
      display: none;
    }
  }
  :global(.app.phone) .topbar {
    height: 52px;
    padding: 0 6px;
    gap: 4px;
  }
</style>
