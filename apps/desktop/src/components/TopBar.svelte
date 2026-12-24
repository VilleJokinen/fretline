<script lang="ts">
  import { focusAfterDialog } from '../platform/focus.ts';
  import type { App } from '../app.svelte.ts';
  import BandButton from './BandButton.svelte';
  import Lazy from './Lazy.svelte';
  import { editMenu } from './onDemand.ts';
  import { bindingLabel, DEFAULT_SHORTCUTS, type Action } from '../shortcuts/shortcuts.ts';
  import { PRODUCT_NAME } from '../product.ts';
  import CaretDown from '../ui/icons/CaretDown.svelte';
  import CornersOut from '../ui/icons/CornersOut.svelte';
  import DotsThreeVertical from '../ui/icons/DotsThreeVertical.svelte';
  import GearSix from '../ui/icons/GearSix.svelte';
  import MagnifyingGlass from '../ui/icons/MagnifyingGlass.svelte';
  import SidebarSimple from '../ui/icons/SidebarSimple.svelte';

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

  const editName = $derived((app.editSong ?? app.songData)?.tracks[app.editTrack]?.name ?? app.mixer[app.editTrack]?.name ?? '');
  let dd = $state<HTMLDivElement>();
  let menuWasOpen = false;
  $effect(() => {
    // Picking a track or Escape removes the menu that had the focus: on to the score, where the editing keys work.
    if (!app.editMenuOpen && menuWasOpen) focusAfterDialog();
    menuWasOpen = app.editMenuOpen;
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
    <SidebarSimple size={18} on={libraryShown} />
  </button>
  <img class="logo" src="/favicon.svg" alt="" width="26" height="26" />
  <div class="song">
    <h1>{title}</h1>
    {#if meta}<span class="meta">{meta}</span>{/if}
  </div>
  {#if app.current?.source === 'shared' && app.shared.state && !phone}<BandButton {app} />{/if}
  <div class="spacer"></div>
  <button class="search" onclick={() => (app.paletteOpen = true)} title={tip('Search songs, sections and commands', 'palette')} aria-label="Search">
    <MagnifyingGlass size={18} />
    <span class="label long">Songs, sections, commands</span><span class="label short">Search</span>
    <kbd>{key('palette')}</kbd>
  </button>
  {#if phone}
    <button class="ghost icon more" onclick={onMore} title="More" aria-label={askGrade ? 'More: grade the last pass' : recording ? 'More: recording' : 'More'}>
      <DotsThreeVertical size={20} />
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
    <CornersOut size={18} />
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
            >Edit{#if app.editing && editName}<span class="which">: {editName}</span>{/if}<span class="chev"><CaretDown size={10} /></span></button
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
    <GearSix size={20} />
  </button>
  {/if}
</header>

<Lazy when={app.editMenuOpen} soon waits undo={() => (app.editMenuOpen = false)} load={editMenu} props={{ app, anchor: dd }} />

<style>
  .topbar {
    display: flex;
    align-items: center;
    gap: 10px;
    height: 56px;
    padding: 0 12px;
    background: var(--frame);
  }
  .song {
    display: flex;
    align-items: baseline;
    gap: 10px;
    min-width: 0;
  }
  h1 {
    margin: 0;
    font-size: 17px;
    font-weight: 700;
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
    font-size: 12.5px;
    color: var(--dim);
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
    font-size: 12px;
    line-height: 1;
    color: var(--dim);
    white-space: nowrap;
  }
  /* Room between the groups, no line. */
  .sep {
    flex: none;
    width: 1px;
  }
  .dd {
    display: flex;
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
    display: flex;
    margin-left: 5px;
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
  .search {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 300px;
    height: 32px;
    color: var(--dim);
    font-weight: 500;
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
    background: none;
    color: inherit;
  }
  .segmented button {
    height: 30px;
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
    background: var(--ink);
  }
  .badge.recording {
    background: var(--record);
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
