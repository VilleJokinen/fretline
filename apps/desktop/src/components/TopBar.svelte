<!--
  The top bar: the way back to the songs, the open song's name with its menu, the part you play, whether it is saved, search,
  the band, Share, and Play, Edit and Tracks in the corner. A phone keeps the name, search and one menu for the rest (PhoneMenu).
-->
<script lang="ts">
  import { tick } from 'svelte';
  import { focusScore, nameField } from '../platform/focus.ts';
  import type { App } from '../app.svelte.ts';
  import BandButton from './BandButton.svelte';
  import { menuButton, openFrom } from '../menus/contextMenu.svelte.ts';
  import { shareMenu, songMenu } from '../menus/library.ts';
  import { libraryMenuHost } from '../menus/libraryHost.ts';
  import { editItems, partItems } from '../menus/playerHost.ts';
  import { myPart, partKind, tuningOf } from '../player/parts.ts';
  import { keyLabel } from '../shortcuts/shortcuts.ts';
  import { PRODUCT_NAME } from '../product.ts';
  import Button from '../ui/Button.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import Tooltip from '../ui/Tooltip.svelte';
  import Bass from '../ui/icons/Bass.svelte';
  import CaretDown from '../ui/icons/CaretDown.svelte';
  import CaretLeft from '../ui/icons/CaretLeft.svelte';
  import Check from '../ui/icons/Check.svelte';
  import DotsThreeVertical from '../ui/icons/DotsThreeVertical.svelte';
  import Drums from '../ui/icons/Drums.svelte';
  import Guitar from '../ui/icons/Guitar.svelte';
  import MagnifyingGlass from '../ui/icons/MagnifyingGlass.svelte';
  import PianoKeys from '../ui/icons/PianoKeys.svelte';
  import UserPlus from '../ui/icons/UserPlus.svelte';

  let {
    app,
    phone,
    onMore,
  }: { app: App; phone: boolean; onMore: () => void } = $props();

  // Things in the overflow menu that need attention while it is closed.
  const recording = $derived(app.rec?.status === 'recording');
  const askGrade = $derived(!!app.loop?.enabled && app.recordsStats && app.settings.practice.grading && app.awaitingGrade);

  const editName = $derived((app.editSong ?? app.songData)?.tracks[app.editTrack]?.name ?? app.mixer[app.editTrack]?.name ?? '');
  let editArrow = $state<HTMLButtonElement>();
  const EDIT_LIST = 'Edit which track?';
  $effect(() => {
    if (!app.editMenuAsked) return;
    app.editMenuAsked = false;
    if (editArrow) openFrom(app.contextMenu, editArrow, EDIT_LIST, () => editItems(app));
  });
  function edit() {
    app.setMode('edit');
    // Where the editing keys work.
    if (app.editing) focusScore();
  }

  const PART_ICONS = { guitar: Guitar, bass: Bass, drums: Drums, keys: PianoKeys };
  const part = $derived.by(() => {
    const p = app.score ? myPart(app.mixer) : null;
    if (!p) return null;
    const { track, more } = p;
    const name = more ? `${track.name} +${more}` : track.name;
    return { name, icon: PART_ICONS[partKind(track, app.editSong ?? app.songData)], tuning: tuningOf(app.player, track) };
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
  const host = () => libraryMenuHost(app, () => (draft = title));
  const songItems = () => (app.current ? songMenu(host(), app.current) : []);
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
  <Tooltip text="Songs" keys={keyLabel(app, 'toggleLibrary')}>
    <Button kind="plain" class="songs" aria-label="Songs" data-layer={app.place === 'song' ? 'click' : undefined} onclick={() => app.go()}
      ><CaretLeft size={18} /><span class="word">Songs</span></Button
    >
  </Tooltip>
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
      <button class="ghost name" bind:this={nameButton} {@attach menuButton(app.contextMenu, title, songItems)}>
        <span class="title">{title}</span>
        {#if app.songArtist}<span class="artist">{app.songArtist}</span>{/if}
        <CaretDown size={10} />
      </button>
    </h1>
  {/if}
  {#if part && !phone}
    <button class={['part', { editing: app.editing }]} aria-label="{part.name}{part.tuning && `, ${part.tuning}`}: the part you play" {@attach menuButton(app.contextMenu, 'You play', () => partItems(app))}>
      <part.icon size={17} /><span class="track">{part.name}</span>{#if part.tuning}<span class="tuning">{part.tuning}</span>{/if}<CaretDown size={10} />
    </button>
  {/if}
  <div class="spacer"></div>
  {#if saved && !phone}
    <span class="saved" class:failed={saved === 'Not saved'} class:quiet={saved !== 'Not saved' && saved !== 'Offline'}>{#if saved === 'Saved'}<Check size={15} />{/if}{saved}</span>
  {/if}
  <IconButton icon={MagnifyingGlass} label="Search" keys={phone ? undefined : keyLabel(app, 'palette')} onclick={() => (app.paletteOpen = true)} />
  {#if phone}
    <button class="ghost more" onclick={onMore} aria-label={askGrade ? 'More: grade the last pass' : recording ? 'More: recording' : 'More'}>
      <DotsThreeVertical size={20} />
      {#if askGrade || recording}<span class="badge"></span>{/if}
    </button>
  {:else}
    {#if app.current?.source === 'shared' && app.shared.state}<BandButton {app} />{/if}
    <Button class="share" icon={UserPlus} aria-label="Share" disabled={!app.current} {@attach menuButton(app.contextMenu, 'Share', shareItems)}>Share</Button>
    <!-- The arrow is no tab, so it is not in the list of tabs; it is drawn beside Edit all the same. -->
    <div class="segmented modes">
      <div class="tabs" role="tablist" aria-label="Mode">
        <Tooltip text="Play" keys={keyLabel(app, 'modePlay')}>
          <button role="tab" class:on={app.mode === 'play'} aria-selected={app.mode === 'play'} onclick={() => app.setMode('play')}>Play</button>
        </Tooltip>
        {#if app.settings.display.tabEditor}
          <Tooltip text="Edit" keys={keyLabel(app, 'modeEdit')}>
            <button
              role="tab"
              class="edit"
              class:on={app.editing}
              aria-selected={app.editing}
              aria-label={app.editing && editName ? `Edit: ${editName}` : 'Edit'}
              disabled={!app.mixer.length}
              onclick={edit}
              >Edit{#if app.editing && editName}<span class="which">: {editName}</span>{/if}</button
            >
          </Tooltip>
        {/if}
        {#if app.backing}
          <Tooltip text="Tracks" keys={keyLabel(app, 'modeTracks')}>
            <button role="tab" class="to-tracks" class:on={app.mode === 'tracks'} aria-selected={app.mode === 'tracks'} onclick={() => app.setMode('tracks')}>Tracks</button>
          </Tooltip>
        {/if}
      </div>
      {#if app.settings.display.tabEditor}
        <button
          class="arrow"
          class:on={app.editing}
          bind:this={editArrow}
          aria-label="Choose the track to edit"
          disabled={!app.mixer.length}
          {@attach menuButton(app.contextMenu, EDIT_LIST, () => editItems(app))}><CaretDown size={10} /></button
        >
      {/if}
    </div>
  {/if}
</header>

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
  .tabs {
    display: contents;
  }
  /* Edit and its arrow are one button to look at. */
  .modes .edit {
    display: flex;
    order: 1;
    align-items: center;
    padding-right: 6px;
    border-radius: 7px 0 0 7px;
  }
  .modes .arrow {
    display: grid;
    order: 1;
    place-items: center;
    padding: 0 11px 0 4px;
    border-radius: 0 7px 7px 0;
  }
  .modes .to-tracks {
    order: 2;
  }
  /* The part you play. */
  .topbar > .part {
    display: flex;
    /* It gives way before the song's name does, its tuning first. */
    flex: 0 1000 auto;
    align-items: center;
    gap: 8px;
    min-width: 88px;
    height: 36px;
    margin-left: 4px;
    padding: 0 12px;
    white-space: nowrap;
  }
  .track {
    max-width: 180px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tuning {
    flex: 0 1000 auto;
    min-width: 0;
    overflow: hidden;
    color: var(--dim);
    font-weight: 500;
  }
  .part :global(.icon) {
    flex: none;
  }
  .edit .which {
    max-width: 120px;
    overflow: hidden;
    text-overflow: ellipsis;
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
  @media (max-width: 959px) {
    .tuning {
      display: none;
    }
    .track {
      max-width: 110px;
    }
  }
  @media (max-width: 899px) {
    .modes {
      margin-left: 2px;
    }
    .modes button {
      padding: 0 10px;
    }
    .modes .edit {
      padding-right: 4px;
    }
    .modes .arrow {
      padding: 0 8px 0 2px;
    }
    .name {
      padding: 0 5px;
    }
    /* The Edit tab says the track. */
    .topbar > .part.editing {
      display: none;
    }
    .edit .which {
      max-width: 80px;
    }
  }
  /* The title keeps the room: that all is well, the artist and the track's name give way. The tab still says the name. */
  @media (max-width: 767px) {
    .saved.quiet,
    h1 .artist,
    .track,
    .edit .which {
      display: none;
    }
    .topbar > .part {
      min-width: 0;
      padding: 0 8px;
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
