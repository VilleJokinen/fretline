<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { bindingLabel, DEFAULT_SHORTCUTS, type Action } from '../shortcuts/shortcuts.ts';

  let { app, libraryShown, onToggleLibrary }: { app: App; libraryShown: boolean; onToggleLibrary: () => void } = $props();

  const key = (a: Action) => bindingLabel(app.settings.shortcuts[a] ?? DEFAULT_SHORTCUTS[a]);
  const tip = (label: string, a: Action) => `${label} (${key(a)})`;

  const title = $derived(app.score?.title || app.current?.title || 'Fretline');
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
  <div class="song">
    <h1>{title}</h1>
    {#if meta}<span class="meta">{meta}</span>{/if}
  </div>
  <div class="spacer"></div>
  <button class="search" onclick={() => (app.paletteOpen = true)} title={tip('Search songs, sections and commands', 'palette')}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>
    <span class="label long">Songs, sections, commands</span><span class="label short">Search</span>
    <kbd>{key('palette')}</kbd>
  </button>
  <div class="segmented" role="group" aria-label="Score view" title={tip('Switch view', 'cycleView')}>
    <button class:on={app.view === 'page'} aria-pressed={app.view === 'page'} onclick={() => app.setView('page')}>Page</button>
    <button class:on={app.view === 'horizontal'} aria-pressed={app.view === 'horizontal'} onclick={() => app.setView('horizontal')}>Strip</button>
    <button class:on={app.view === 'highway'} aria-pressed={app.view === 'highway'} onclick={() => app.setView('highway')}>Highway</button>
  </div>
  {#if app.settings.display.tabEditor}
    <button
      class="edit"
      class:on={app.editing}
      aria-pressed={app.editing}
      disabled={!app.editing && !!app.editBlocker}
      onclick={() => app.toggleEdit()}
      title={app.editing ? tip('Leave Edit mode', 'editMode') : (app.editBlocker ?? (app.current?.source === 'builtin' ? 'Edit a copy of this example song (the example stays)' : app.current?.format !== 'json' ? 'Edit a copy of this song as a Fretline song (the original stays)' : tip('Edit this song (preview)', 'editMode')))}>Edit</button
    >
  {/if}
  <button class="ghost icon" onclick={() => app.togglePracticeMode()} title={tip('Practice mode', 'practiceMode')} aria-label="Practice mode">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
  </button>
  <button class="ghost icon" onclick={() => (app.settingsOpen = true)} title="Settings" aria-label="Settings">
    <svg viewBox="0 0 24 24" aria-hidden="true"
      ><circle cx="12" cy="12" r="3" /><path
        d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"
      /></svg
    >
  </button>
</header>

<style>
  .topbar {
    display: flex;
    align-items: center;
    gap: 10px;
    height: 48px;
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
  .meta {
    font-size: 12px;
    color: var(--text-dim);
    white-space: nowrap;
  }
  .edit {
    height: 32px;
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
</style>
