<!--
  The top bar: the way to the songs, the open song's name with its menu, whether it is saved, search, Settings, the band,
  Share, and Play, Edit and Tracks in the corner. A phone keeps the name, search and one menu for the rest (PhoneMenu).
-->
<script lang="ts">
  import { tick } from 'svelte';
  import { focusAfterDialog, nameField } from '../platform/focus.ts';
  import type { App } from '../app.svelte.ts';
  import BandButton from './BandButton.svelte';
  import Lazy from './Lazy.svelte';
  import { editMenu } from './onDemand.ts';
  import { menuButton } from '../menus/contextMenu.svelte.ts';
  import { shareMenu, songRowMenu } from '../menus/library.ts';
  import { libraryMenuHost } from '../menus/libraryHost.ts';
  import { bindingLabel, DEFAULT_SHORTCUTS, type Action } from '../shortcuts/shortcuts.ts';
  import { PRODUCT_NAME } from '../product.ts';
  import Button from '../ui/Button.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import CaretDown from '../ui/icons/CaretDown.svelte';
  import CaretLeft from '../ui/icons/CaretLeft.svelte';
  import Check from '../ui/icons/Check.svelte';
  import DotsThreeVertical from '../ui/icons/DotsThreeVertical.svelte';
  import GearSix from '../ui/icons/GearSix.svelte';
  import MagnifyingGlass from '../ui/icons/MagnifyingGlass.svelte';
  import UserPlus from '../ui/icons/UserPlus.svelte';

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

  const title = $derived(app.songTitle || PRODUCT_NAME);

  /** The name being written, after Rename in the song's menu. */
  let draft = $state<string | null>(null);
  $effect(() => {
    void app.current?.id;
    draft = null;
  });
  let nameButton = $state<HTMLButtonElement>();
  /** `back`: ended with a key, so the focus goes to the name again. */
  function finishRename(save: boolean, back = false) {
    if (draft === null) return;
    const to = draft;
    draft = null;
    if (back) void tick().then(() => nameButton?.focus());
    if (save && app.current) void app.renameSong(app.current, to);
  }
  const host = () =>
    libraryMenuHost(app, {
      startRename: () => (draft = title),
      askLeave: (e) => void app.shared.leave(e.id),
    });
  const songItems = () => {
    const e = app.current;
    if (!e) return [];
    const songs = app.shared.roomSize(e.id);
    const leave = app.shared.byId(e.id)?.role === 'owner' ? 'Delete it for everyone' : songs > 1 ? `Leave the band (${songs} songs)` : 'Leave it';
    return songRowMenu(host(), e, { leave, list: libraryShown });
  };
  const shareItems = () => (app.current ? shareMenu(host(), app.current) : []);

  const SAVE_TEXT = { saved: 'Saved', pending: 'Unsaved', saving: 'Saving', failed: 'Not saved' } as const;
  /** While editing, and as long as something isn't saved. In a band what you write goes out live. */
  const saved = $derived.by(() => {
    if (!app.editing && app.saveStatus === 'saved') return null;
    if (app.current?.source === 'shared') return app.shared.state === 'online' ? 'Live' : 'Offline';
    return SAVE_TEXT[app.saveStatus];
  });
</script>

<header class="topbar">
  <Button
    kind="plain"
    class="songs"
    aria-label="Songs"
    aria-expanded={libraryShown}
    title={tip(libraryShown ? 'Hide the songs' : 'Show the songs', 'toggleLibrary')}
    onclick={onToggleLibrary}><CaretLeft size={18} /><span class="word">Songs</span></Button
  >
  {#if phone || !app.current}
    <div class="name plain">
      <h1>{title}</h1>
      {#if app.songArtist}<span class="artist">{app.songArtist}</span>{/if}
    </div>
  {:else if draft !== null}
    <form class="rename" onsubmit={(e) => (e.preventDefault(), finishRename(true, true))}>
      <input
        use:nameField
        bind:value={draft}
        maxlength="120"
        aria-label="New title for {title}"
        onkeydown={(e) => e.key === 'Escape' && (e.stopPropagation(), finishRename(false, true))}
        onblur={() => finishRename(true)}
      />
    </form>
  {:else}
    <h1>
      <button class="ghost name" bind:this={nameButton} title="Song menu" {@attach menuButton(app.contextMenu, title, songItems)}>
        <span class="title">{title}</span>
        {#if app.songArtist}<span class="artist">{app.songArtist}</span>{/if}
        <CaretDown size={10} />
      </button>
    </h1>
  {/if}
  <div class="spacer"></div>
  {#if saved && !phone}
    <span class="saved" class:failed={saved === 'Not saved'} class:quiet={saved !== 'Not saved' && saved !== 'Offline'}>{#if saved === 'Saved'}<Check size={15} />{/if}{saved}</span>
  {/if}
  <IconButton icon={MagnifyingGlass} label="Search" keys={phone ? undefined : key('palette')} onclick={() => (app.paletteOpen = true)} />
  {#if phone}
    <button class="ghost more" onclick={onMore} title="More" aria-label={askGrade ? 'More: grade the last pass' : recording ? 'More: recording' : 'More'}>
      <DotsThreeVertical size={20} />
      {#if askGrade || recording}<span class="badge"></span>{/if}
    </button>
  {:else}
    <IconButton icon={GearSix} label="Settings" onclick={() => (app.settingsOpen = true)} />
    {#if app.current?.source === 'shared' && app.shared.state}<BandButton {app} />{/if}
    <Button class="share" icon={UserPlus} aria-label="Share" disabled={!app.current} {@attach menuButton(app.contextMenu, 'Share', shareItems)}>Share</Button>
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
  {/if}
</header>

<Lazy when={app.editMenuOpen} soon waits undo={() => (app.editMenuOpen = false)} load={editMenu} props={{ app, anchor: dd }} />

<style>
  .topbar {
    position: relative;
    display: flex;
    align-items: center;
    gap: 6px;
    height: 56px;
    padding: 0 12px 0 10px;
  }
  .topbar > :global(*) {
    flex: none;
  }
  .topbar > :global(.songs) {
    padding: 0 11px 0 7px;
  }
  .topbar :global(.songs .words > span) {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  h1 {
    margin: 0;
    font: inherit;
  }
  .topbar > h1,
  .topbar > .name {
    flex: 0 1 auto;
    min-width: 0;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 9px;
    max-width: 100%;
    height: 36px;
    padding: 0 9px;
  }
  .title,
  .plain h1 {
    flex: 0 1 auto;
    min-width: 0;
    /* Its own width is rounded down: without this the last letters can be cut. */
    padding-right: 1px;
    overflow: hidden;
    color: var(--ink);
    font-size: 17px;
    font-weight: 700;
    letter-spacing: -0.005em;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* The artist gives way first, all of it: a share of a pixel taken from the title would cut its last letters. */
  .artist {
    flex: 0 1000000 auto;
    min-width: 0;
    margin-top: 2px;
    overflow: hidden;
    color: var(--dim);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name :global(.icon) {
    flex: none;
  }
  .topbar > .rename {
    flex: 0 1 320px;
    min-width: 0;
  }
  .rename input {
    width: 100%;
    height: 36px;
    font-size: 17px;
    font-weight: 700;
  }
  .topbar > .spacer {
    flex: 1;
  }
  .saved {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-right: 6px;
    color: var(--dim);
  }
  .saved.failed {
    color: var(--danger);
  }
  .modes {
    margin-left: 8px;
  }
  .modes button {
    height: 32px;
    padding: 0 15px;
    white-space: nowrap;
  }
  .dd {
    display: flex;
  }
  .edit {
    display: flex;
    align-items: center;
  }
  .edit .which {
    max-width: 120px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .chev {
    display: flex;
    margin-left: 8px;
  }
  .more {
    position: relative;
    display: grid;
    place-items: center;
    width: 44px;
    padding: 0;
    color: var(--ink);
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
  @media (max-width: 1179px) {
    .topbar {
      height: 52px;
    }
    .word,
    .topbar :global(.share .words) {
      display: none;
    }
    .topbar > :global(.songs) {
      padding: 0 9px;
    }
  }
  @media (max-width: 899px) {
    .modes {
      margin-left: 2px;
    }
    .modes button {
      padding: 0 10px;
    }
    .name {
      padding: 0 5px;
    }
    .edit .which {
      max-width: 80px;
    }
  }
  /* The title keeps the room: that all is well, the artist and the track's name give way. The tab still says the name. */
  @media (max-width: 767px) {
    .saved.quiet,
    h1 .artist,
    .edit .which {
      display: none;
    }
  }
  @media (pointer: coarse) {
    .topbar {
      height: 60px;
    }
  }
  :global(.app.phone) .topbar {
    height: 52px;
    padding: 0 6px;
    gap: 4px;
  }
  /* The artist under the title: there is no width for both. */
  :global(.app.phone) .plain {
    display: block;
    height: auto;
    line-height: 1.25;
  }
  :global(.app.phone) .artist {
    display: block;
    margin: 0;
    font-size: 12.5px;
  }
</style>
