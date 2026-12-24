<script lang="ts">
  import { App } from './app.svelte.ts';
  import type { LibraryBackend } from './library/library.ts';
  import type { RuntimeBridge } from './runtime/runtime.ts';
  import type { StatsBackend } from './practice/stats.ts';
  import type { KeyValueStore } from './settings/settings.ts';
  import type { SoundFontBackend } from './player/soundfonts.ts';
  import type { RecorderBackend } from './recording/backend.ts';
  import type { BackingBackend } from './backing/backend.ts';
  import type { TokenStore } from './account/account.svelte.ts';
  import Library from './components/Library.svelte';
  import ScoreView from './components/ScoreView.svelte';
  import PracticeHint from './components/PracticeHint.svelte';
  import TopBar from './components/TopBar.svelte';
  import Transport from './components/Transport.svelte';
  import ViewControl from './components/ViewControl.svelte';
  import { focusAfterDialog, focusScore } from './platform/focus.ts';
  import Announcer from './components/Announcer.svelte';
  import Lazy from './components/Lazy.svelte';
  import Toast from './ui/Toast.svelte';
  import * as onDemand from './components/onDemand.ts';
  import { keepsNativeMenu } from './menus/menu.ts';
  import { isTauri } from '@tauri-apps/api/core';
  import { untrack } from 'svelte';
  import { isPhone, NARROW_WIDTH, SMALL_SCREEN_EDIT } from './platform/screen.ts';
  import { backingExt } from './backing/clips.ts';

  let {
    store,
    library,
    runtime,
    stats,
    onBeforeClose,
    soundFonts,
    recorder,
    backing,
    tokens,
  }: {
    store?: KeyValueStore;
    library?: LibraryBackend;
    runtime?: RuntimeBridge;
    stats?: StatsBackend;
    onBeforeClose?: (mayClose: () => Promise<boolean>) => void;
    soundFonts?: SoundFontBackend;
    recorder?: RecorderBackend;
    backing?: BackingBackend;
    tokens?: TokenStore;
  } = $props();

  // svelte-ignore state_referenced_locally
  const app = new App(store, library, runtime, stats, onBeforeClose, soundFonts, recorder, backing, tokens);
  (window as unknown as { fretline: App }).fretline = app;

  let dragging = $state(false);
  // Narrow (tablets, small windows): the library and Record panel open over the score instead of beside it.
  // Phone: a reduced player; the rest moves into the overflow menu.
  let width = $state(window.innerWidth);
  let height = $state(window.innerHeight);
  let peek = $state(false);
  /** The loop-and-speed hint stays up, saying "That's it", after the user has done what it showed (until Got it or another song). */
  let hintLinger = $state(false);
  let menuOpen = $state(false);
  /** The Tracks view is there, not only on its way. */
  let tracksShown = $state(false);
  const stripShown = $derived(!!app.rec && app.rec.status !== 'idle' && app.mode !== 'tracks');
  const narrow = $derived(width < NARROW_WIDTH);
  const phone = $derived(isPhone(width, height));
  const viewShown = $derived(!!app.score && !app.practiceMode && !phone);
  $effect(() => {
    app.smallScreen = phone;
    if (!phone) menuOpen = false;
    // Edit mode has no phone layout: leave it (edits are saved) when the screen shrinks to a phone.
    else
      untrack(() => {
        if (!app.editing) return;
        app.toggleEdit();
        app.notify(SMALL_SCREEN_EDIT);
      });
  });
  // On a wide window the Record panel is a column of its own, so the score narrows instead of being covered.
  const showLibrary = $derived(!app.practiceMode && (narrow ? peek : app.settings.display.showLibrary));
  function toggleLibrary() {
    if (narrow) peek = !peek;
    else app.run('toggleLibrary');
  }
  // A phone turned or resized to something bigger keeps the unanswered offer: the row fits any size.
  const offering = $derived(app.soundOffer && !app.practiceMode);
  // One thing at a time on a first start: the better sounds wait for the practice tip, unless the
  // screen is too short to show it.
  $effect(() => {
    if (app.soundsToOffer && !(app.settings.display.practiceHint && !(phone && height <= 500))) untrack(() => void app.offerSounds());
  });
  // A phone: the message over the top of the screen goes when the library is opened, so it doesn't cover
  // the list. SharedBanner does the same for the offline banner.
  let libraryWas = false;
  $effect(() => {
    const opened = showLibrary && !libraryWas;
    libraryWas = showLibrary;
    if (phone && opened && app.toast && untrack(() => app.toast === app.yieldingToast)) untrack(() => app.dismissToast());
  });
  // Opening a song from the library shown over the score puts it away again.
  $effect(() => {
    void app.opens;
    peek = false;
    hintLinger = false;
  });
  // A new user starting in a narrow window would see no song list at all: once the startup song is
  // in, show the library over it, until they open a song or close it.
  let startupChecked = false;
  $effect(() => {
    if (startupChecked || !app.score) return;
    startupChecked = true;
    if (narrow && !app.entries.some((e) => e.source !== 'shared' && e.source !== 'builtin')) peek = true;
  });

  // Our own menus call preventDefault first. Elsewhere in the packaged desktop app the webview's
  // Back/Reload menu is noise, so it is suppressed; the web build and dev builds keep the native one,
  // and Shift+right-click and text fields always do (docs/23).
  function onContextMenu(e: MouseEvent) {
    if (e.defaultPrevented || e.shiftKey || keepsNativeMenu(e.target)) return;
    if (isTauri() && !import.meta.env.DEV) e.preventDefault();
  }

  /** Escape puts away the library shown over the score, rather than stopping playback behind it. */
  function closeDrawer(e: KeyboardEvent): boolean {
    const el = e.target as HTMLElement | null;
    if (e.key !== 'Escape' || e.defaultPrevented || !narrow || !showLibrary) return false;
    if (el?.closest('input, select, textarea, dialog, [data-own-keys], [role="menu"]') || document.querySelector('dialog[open], [data-on-the-way]')) return false;
    if (app.contextMenu.current) return false;
    e.preventDefault();
    peek = false;
    document.querySelector<HTMLElement>('.topbar button')?.focus();
    return true;
  }
  // The parts in ui/ that move or fade stand still then.
  $effect(() => void document.documentElement.toggleAttribute('data-still', app.reducedMotion));
  // Leaving Focus or Tracks takes the button that did it away: on to the score.
  let shownMode = '';
  $effect(() => {
    const now = `${app.mode} ${app.practiceMode}`;
    if (shownMode && now !== shownMode) focusAfterDialog();
    shownMode = now;
  });

  function onDrop(e: DragEvent) {
    e.preventDefault();
    dragging = false;
    const files = [...(e.dataTransfer?.files ?? [])];
    // Audio goes to the open song's backing tracks (docs/26); everything else is a song import.
    const audio = app.backing ? files.filter((f) => backingExt(f.name)) : [];
    const songs = files.filter((f) => !audio.includes(f));
    if (audio[0] && app.backing) {
      app.setMode('tracks');
      void app.backing.importSource({ file: audio[0], name: audio[0].name });
      if (audio.length > 1) app.notify('One audio file at a time: drop the others after this one.');
    }
    if (songs.length) void app.importFiles(songs);
  }
</script>

<svelte:document
  onclosecapture={focusAfterDialog}
  onfullscreenchange={() => {
    // Leaving browser fullscreen another way (holding Esc, browser UI) also leaves practice mode.
    if (!document.fullscreenElement && app.practiceMode) app.practiceMode = false;
  }}
/>

<svelte:window
  bind:innerWidth={width}
  bind:innerHeight={height}
  onkeydown={(e) => (closeDrawer(e) ? undefined : app.handleKey(e))}
  onfocus={() => void app.account.backFromCheckout()}
  oncontextmenu={onContextMenu}
  ondragover={(e) => {
    e.preventDefault();
    dragging = true;
  }}
  ondragleave={(e) => {
    if (!e.relatedTarget) dragging = false;
  }}
  ondrop={onDrop}
/>

<a class="skip" href="#score" onclick={(e) => { e.preventDefault(); focusScore(); }}>Skip to score</a>
<div
  class="app"
  class:no-library={!showLibrary || narrow}
  class:peek={narrow && showLibrary}
  class:narrow
  class:phone
  class:practice={app.practiceMode}
  class:offering
>
  {#if !app.practiceMode}
    <TopBar {app} {phone} libraryShown={showLibrary} onToggleLibrary={toggleLibrary} onMore={() => (menuOpen = true)} />
  {/if}
  {#if showLibrary}
    <Library {app} />
    {#if narrow}
      <button class="scrim" data-layer="click" aria-label="Close the songs" tabindex="-1" onclick={() => (peek = false)}></button>
    {/if}
  {/if}
  <!-- The previous song's score stays in the alphaTab host until another one renders; hide it behind a load error. -->
  <main id="score" tabindex="-1" class:stale={!!app.loadError && !app.score}>
    {#if app.loadError}
      <div class="problem" role="alert">
        <strong>{app.loadError}</strong>
        {#if app.diagnostics.length}
          <ul>
            {#each app.diagnostics as d, i (i)}
              <li><code>{d.code}</code> {d.message} <span class="path">{d.path}</span></li>
            {/each}
          </ul>
          {#if app.current?.format === 'json'}
            <p class="next">
              {app.current.author === 'claude'
                ? 'Ask Claude to fix this song. It reopens here once it is saved.'
                : 'Fix the file and import it again.'}
            </p>
          {/if}
        {/if}
        {#if app.current?.source === 'imported'}
          <button onclick={() => app.current && app.removeSong(app.current)}>Remove from library</button>
        {/if}
      </div>
    {/if}
    <Lazy when={!!app.openDraft && !app.practiceMode} soon load={onDemand.draftStrip} props={{ app }} />
    <Lazy when={app.current?.source === 'shared' && !!app.shared.state && !app.practiceMode} soon load={onDemand.sharedBanner} props={{ app }} />
    <Lazy when={app.editing} soon load={onDemand.editToolbar} props={{ app }} />
    {#if app.editing}
      {#if app.editEmpty && app.settings.display.editorHint}<Lazy when load={onDemand.editHint} props={{ app }} />{/if}
      {#if app.inspectorOpen}<Lazy when undo={() => (app.inspectorOpen = false)} load={() => import('./components/EditInspector.svelte')} props={{ app }} />{/if}
    {:else if app.mode === 'play' && app.score && !app.loadError && !app.practiceMode && !(phone && height <= 500) && (app.settings.display.practiceHint || hintLinger)}
      <PracticeHint
        {app}
        {phone}
        onDone={() => {
          hintLinger = true;
          app.updateSettings((s) => (s.display.practiceHint = false));
        }}
        onClose={() => (hintLinger = false)}
      />
    {/if}
    <!-- Tracks lies over the score: the keyboard must not end up behind it. -->
    <div class="stage" inert={tracksShown && app.mode === 'tracks' && !app.practiceMode}>
      {#if app.soundFontFailed}
        <div class="status failed" role="alert">
          {app.soundsProblem.text} <button onclick={() => (focusScore(), app.retrySounds())}>{app.soundsProblem.label}</button>
        </div>
      {:else if !app.soundFontReady}
        <div class="status">Loading sounds… {Math.round(app.soundFontProgress * 100)} %</div>
      {:else if app.rendering && !app.score}
        <div class="status">Rendering…</div>
      {/if}
      {#if app.practiceMode}<Lazy when undo={() => app.togglePracticeMode()} load={() => import('./components/StageView.svelte')} props={{ app }} />{/if}
      <ScoreView {app} />
      {#if app.view === 'highway' && !app.editing}
        <Lazy when undo={() => app.setView('page')} load={() => import('./components/Highway.svelte')} props={{ app }} />
      {/if}
      {#if viewShown}<ViewControl {app} />{/if}
    </div>
    <!-- A phone in landscape has no height to spare for it. -->
    <Lazy when={app.settings.display.fretboard && !(phone && height <= 500)} soon load={onDemand.fretboard} props={{ app }} />
    {#if app.statsOpen && !app.practiceMode}
      <Lazy when undo={() => (app.statsOpen = false)} load={() => import('./components/StatsPanel.svelte')} props={{ app }} />
    {/if}
    {#if app.mode === 'tracks' && app.backing && !app.practiceMode}
      <Lazy when bind:shown={tracksShown} undo={() => app.setMode('play')} load={() => import('./components/BackingView.svelte')} props={{ app, backing: app.backing }} />
    {/if}
    {#if app.rec}<Lazy when={stripShown} soon load={onDemand.recordStrip} props={{ app, rec: app.rec }} />{/if}
  </main>
  <!-- The live region is always there: one added together with its text often goes unread. -->
  <div class="toasts" role="status">
    {#if app.toast}
      <div class="at-toast" class:over-strip={stripShown} class:over-view={viewShown}>
        <Toast action={app.toastAction?.label} onaction={() => app.runToastAction()}>{app.toast}</Toast>
      </div>
    {/if}
  </div>
  {#if offering}
    <Lazy when load={() => import('./components/SoundOffer.svelte')} props={{ app }} />
  {/if}
  <Transport {app} />
</div>

<Lazy when={!!app.contextMenu.current} keep soon menu {app} undo={() => app.contextMenu.close(false)} load={onDemand.contextMenu} props={{ menu: app.contextMenu }} />

{#if app.rec}<Lazy when={!!app.rec.unsaved} soon load={onDemand.unsavedTake} props={{ app, rec: app.rec }} />{/if}

{#if dragging}
  <div class="drop">
    {#if app.mode === 'tracks'}Drop to import · MP3, WAV, FLAC, OGG or M4A · it opens here for alignment{:else}Drop Guitar Pro, MusicXML, alphaTex, Song JSON or
      .fretline files to import{app.backing ? ', or audio for a backing track' : ''}{/if}
  </div>
{/if}
<Announcer {app} />

{#if phone}
  <Lazy when={menuOpen} keep soon undo={() => (menuOpen = false)} load={onDemand.phoneMenu} props={{ app, open: menuOpen, onClose: () => (menuOpen = false) }} />
  {#if app.rec}<Lazy when={app.takesOpen} keep undo={() => (app.takesOpen = false)} load={() => import('./components/TakesDialog.svelte')} props={{ app }} />{/if}
{/if}
<Lazy when={!!app.update} load={onDemand.updateBanner} props={{ app }} />
<Lazy when={app.settingsOpen} keep undo={() => (app.settingsOpen = false)} load={() => import('./components/SettingsDialog.svelte')} props={{ app }} />
<Lazy when={app.welcomeOpen} keep soon undo={() => (app.welcomeOpen = false)} load={onDemand.welcomeDialog} props={{ app }} />
<Lazy when={app.newSongOpen} keep soon undo={() => (app.newSongOpen = false)} load={onDemand.newSongDialog} props={{ app }} />
<Lazy when={app.historyOpen} keep undo={() => (app.historyOpen = false)} load={() => import('./components/HistoryDialog.svelte')} props={{ app }} />
<Lazy when={!!app.upgradeFor} keep soon undo={() => (app.upgradeFor = null)} load={onDemand.upgradeDialog} props={{ app }} />
<Lazy when={app.shared.notesOpen} keep undo={() => (app.shared.notesOpen = false)} load={() => import('./components/NotesDialog.svelte')} props={{ app }} />
<Lazy when={!!app.shareEntry} keep soon undo={() => (app.shareEntry = null)} load={onDemand.shareDialog} props={{ app }} />
<Lazy when={!!app.tagsEntry} keep soon undo={() => (app.tagsEntry = null)} load={onDemand.tagsDialog} props={{ app, entry: app.tagsEntry, onClose: () => (app.tagsEntry = null) }} />
<Lazy when={!!app.exportEntry} keep undo={() => (app.exportEntry = null)} load={() => import('./components/ExportDialog.svelte')} props={{ app }} />
<Lazy when={app.shared.shareOpen || app.shared.joinOpen} keep undo={() => (app.shared.shareOpen = app.shared.joinOpen = false)} load={() => import('./components/SharedDialogs.svelte')} props={{ app }} />
<Lazy when={!!app.shared.startEntry} keep undo={() => (app.shared.startEntry = null)} load={() => import('./components/StartBandDialog.svelte')} props={{ app }} />
<Lazy when={app.trackSetupOpen} keep undo={() => (app.trackSetupOpen = false)} load={() => import('./components/TrackSetupDialog.svelte')} props={{ app }} />
<Lazy when={app.songInfoOpen} keep undo={() => (app.songInfoOpen = false)} load={() => import('./components/SongInfoDialog.svelte')} props={{ app }} />
<Lazy when={app.harmonizeOpen} keep undo={() => (app.harmonizeOpen = false)} load={() => import('./components/HarmonizeDialog.svelte')} props={{ app }} />
<Lazy when={app.helpOpen} keep soon undo={() => (app.helpOpen = false)} load={onDemand.shortcutHelp} props={{ app }} />
<Lazy when={app.paletteOpen} keep soon undo={() => (app.paletteOpen = false)} load={onDemand.commandPalette} props={{ app }} />

<style>
  .skip {
    position: fixed;
    top: 8px;
    left: 8px;
    z-index: 50;
    padding: 6px 12px;
    border-radius: 9px;
    background: var(--ink);
    color: var(--on-ink);
    transform: translateY(-200%);
  }
  .skip:focus {
    transform: none;
  }
  main:focus:not(:focus-visible) {
    outline: none;
  }
  main:focus-visible {
    outline-offset: -3px;
  }
  /* The app puts the focus here when what had it goes away. That shows only to someone who uses the keys. */
  main:global([data-quiet]):focus-visible {
    outline: none;
  }
  .app {
    display: grid;
    grid-template-columns: 256px minmax(0, 1fr);
    grid-template-rows: auto 1fr auto;
    grid-template-areas:
      'top top'
      'library main'
      'transport transport';
    height: 100vh;
    height: 100dvh;
    background: var(--frame);
    padding: 0 env(safe-area-inset-right) 0 env(safe-area-inset-left);
    position: relative;
  }
  .app.no-library {
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas: 'top' 'main' 'transport';
  }
  .app.practice {
    grid-template-rows: 0 1fr auto;
  }
  /* The sound offer's own row. The library keeps its column if the window has grown since it was offered. */
  .app.offering {
    grid-template-rows: auto 1fr auto auto;
    grid-template-areas:
      'top top'
      'library main'
      'library offer'
      'transport transport';
  }
  .app.offering.no-library {
    grid-template-areas: 'top' 'main' 'offer' 'transport';
  }
  .app > :global(.topbar) {
    grid-area: top;
  }
  .app > :global(.transport) {
    grid-area: transport;
  }
  .app > :global(.library) {
    grid-area: library;
  }
  /* Narrow window: the library opens over the score instead of beside it. */
  .app.peek > :global(.library) {
    grid-area: main;
    justify-self: start;
    width: 256px;
    z-index: 15;
    box-shadow: var(--shadow);
  }
  .scrim {
    grid-area: main;
    z-index: 14;
    border: 0;
    border-radius: 0;
    padding: 0;
    background: var(--scrim);
  }
  .scrim:hover:not(:disabled) {
    background: var(--scrim);
  }
  .app.phone :global(.stats) {
    width: 100%;
  }
  .app.phone.peek > :global(.library) {
    width: min(320px, 85%);
  }
  @media (pointer: coarse) {
    .app.peek > :global(.library) {
      width: min(320px, 85%);
    }
  }
  main {
    grid-area: main;
    position: relative;
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
  }
  /* The card the tab lies on. On a phone and in Focus it fills the width, as there is nothing beside it. */
  .app:not(.phone, .practice) > main {
    margin: 0 10px;
    border-radius: 14px;
    background: var(--page);
    overflow: clip;
  }
  .app:not(.phone, .practice) > .toasts {
    margin: 0 10px;
  }
  .app:not(.no-library) > :is(main, .toasts) {
    margin-left: 0;
  }
  .app:is(.phone, .practice) > main {
    background: var(--page);
  }
  .stage {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  main.stale :global(.scroller) {
    visibility: hidden;
  }
  .status {
    position: absolute;
    top: 10px;
    right: 14px;
    z-index: 5;
    padding: 4px 10px;
    border-radius: 6px;
    font-size: 12px;
    background: var(--raise);
    color: var(--dim);
  }
  .status.failed {
    left: 14px;
    width: fit-content;
    margin-left: auto;
    color: var(--ink);
  }
  .problem {
    margin: 16px;
    padding: 14px 18px;
    border-radius: 14px;
    background: var(--key);
  }
  .problem .next {
    margin: 8px 0;
    color: var(--dim);
  }
  .problem ul {
    margin: 8px 0 0;
    padding-left: 18px;
  }
  .problem .path {
    color: var(--dim);
    font-family: var(--mono);
    font-size: 12px;
  }
  .drop {
    position: fixed;
    inset: 12px;
    display: grid;
    place-items: center;
    border: 2px dashed var(--ink);
    border-radius: 12px;
    background: color-mix(in srgb, var(--page) 85%, transparent);
    font-size: 18px;
    pointer-events: none;
    z-index: 20;
  }
  /* Over the card: its lower edge is 10 px above the map, and a toast 16. */
  .toasts {
    grid-area: main;
    align-self: end;
    z-index: 30;
    display: grid;
    justify-items: center;
    padding: 0 16px 6px;
    container-type: inline-size;
    pointer-events: none;
  }
  .at-toast {
    max-width: 100%;
    pointer-events: auto;
  }
  /* It leaves the view control in its corner free: beside it, or above it where there is no room. */
  .at-toast.over-view {
    max-width: calc(100% - 720px);
  }
  @container (max-width: 1080px) {
    .at-toast.over-view {
      max-width: 100%;
      margin-bottom: 56px;
    }
  }
  /* Clear of the recording strip and its Stop button. */
  .at-toast.over-strip {
    margin-bottom: 56px;
  }
  @container (max-width: 1080px) {
    .at-toast.over-strip.over-view {
      margin-bottom: 112px;
    }
  }
  /* On a phone the thumb is at the bottom, so it comes from the top. */
  .app.phone .toasts {
    align-self: start;
    padding: 10px 12px 0;
  }
  .app.phone .at-toast {
    margin: 0;
  }
</style>
