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
  import RecordStrip from './components/RecordStrip.svelte';
  import Library from './components/Library.svelte';
  import Fretboard from './components/Fretboard.svelte';
  import ScoreView from './components/ScoreView.svelte';
  import DraftStrip from './components/DraftStrip.svelte';
  import EditToolbar from './components/EditToolbar.svelte';
  import EditHint from './components/EditHint.svelte';
  import PracticeHint from './components/PracticeHint.svelte';
  import NewSongDialog from './components/NewSongDialog.svelte';
  import UpgradeDialog from './components/UpgradeDialog.svelte';
  import ShareDialog from './components/ShareDialog.svelte';
  import SharedBanner from './components/SharedBanner.svelte';
  import ShortcutHelp from './components/ShortcutHelp.svelte';
  import CommandPalette from './components/CommandPalette.svelte';
  import TopBar from './components/TopBar.svelte';
  import Transport from './components/Transport.svelte';
  import WelcomeDialog from './components/WelcomeDialog.svelte';
  import UpdateBanner from './components/UpdateBanner.svelte';
  import UnsavedTake from './components/UnsavedTake.svelte';
  import ZoomControl from './components/ZoomControl.svelte';
  import ContextMenu from './components/ContextMenu.svelte';
  import { focusAfterDialog, focusScore } from './platform/focus.ts';
  import Announcer from './components/Announcer.svelte';
  import Lazy from './components/Lazy.svelte';
  import { keepsNativeMenu } from './menus/menu.ts';
  import { isTauri } from '@tauri-apps/api/core';
  import PhoneMenu from './components/PhoneMenu.svelte';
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
  const stripShown = $derived(!!app.rec && app.rec.status !== 'idle' && app.mode !== 'tracks');
  const narrow = $derived(width < NARROW_WIDTH);
  const phone = $derived(isPhone(width, height));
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
  // A phone: the message over the top of the screen goes when the library is opened or the connection
  // drops, so it covers neither the list nor the offline banner.
  let libraryWas = false;
  $effect(() => {
    const opened = showLibrary && !libraryWas;
    libraryWas = showLibrary;
    const offline = app.shared.state === 'offline';
    if (phone && (opened || offline) && app.toast && untrack(() => app.toast === app.yieldingToast)) untrack(() => app.dismissToast());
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
    if (el?.closest('input, select, textarea, dialog, [data-own-keys], [role="menu"]') || document.querySelector('dialog[open]')) return false;
    if (app.contextMenu.current) return false;
    e.preventDefault();
    peek = false;
    document.querySelector<HTMLElement>('.topbar button')?.focus();
    return true;
  }
  // Leaving Practice mode or Tracks takes the button that did it away: on to the score.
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
      <button class="scrim" data-layer="click" aria-label="Close library" tabindex="-1" onclick={() => (peek = false)}></button>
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
    {#if app.openDraft && !app.practiceMode}
      <DraftStrip {app} />
    {/if}
    {#if app.current?.source === 'shared' && app.shared.state && !app.practiceMode}
      <SharedBanner {app} />
    {/if}
    {#if app.editing}
      <EditToolbar {app} />
      {#if app.editEmpty && app.settings.display.editorHint}<EditHint {app} />{/if}
      {#if app.inspectorOpen}<Lazy when load={() => import('./components/EditInspector.svelte')} props={{ app }} />{/if}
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
    <div class="stage">
      {#if app.soundFontFailed}
        <div class="status failed" role="alert">
          {app.soundsProblem.text} <button onclick={() => (focusScore(), app.retrySounds())}>{app.soundsProblem.label}</button>
        </div>
      {:else if !app.soundFontReady}
        <div class="status">Loading sounds… {Math.round(app.soundFontProgress * 100)} %</div>
      {:else if app.rendering && !app.score}
        <div class="status">Rendering…</div>
      {/if}
      {#if app.practiceMode}<Lazy when load={() => import('./components/StageView.svelte')} props={{ app }} />{/if}
      <ScoreView {app} />
      {#if app.view === 'highway' && !app.editing}
        <Lazy when load={() => import('./components/Highway.svelte')} props={{ app }} />
      {:else if app.score && !app.practiceMode && !phone}
        <ZoomControl {app} />
      {/if}
    </div>
    <!-- A phone in landscape has no height to spare for it. -->
    {#if app.settings.display.fretboard && !(phone && height <= 500)}
      <Fretboard {app} />
    {/if}
    {#if app.statsOpen && !app.practiceMode}
      <Lazy when load={() => import('./components/StatsPanel.svelte')} props={{ app }} />
    {/if}
    {#if app.mode === 'tracks' && app.backing && !app.practiceMode}
      <Lazy when load={() => import('./components/BackingView.svelte')} props={{ app, backing: app.backing }} />
    {/if}
    {#if app.rec && stripShown}
      <RecordStrip {app} rec={app.rec} />
    {/if}
  </main>
  {#if offering}
    <Lazy when load={() => import('./components/SoundOffer.svelte')} props={{ app }} />
  {/if}
  <Transport {app} />
</div>

<ContextMenu menu={app.contextMenu} />

{#if app.rec?.unsaved}
  <UnsavedTake {app} rec={app.rec} />
{/if}

{#if dragging}
  <div class="drop">
    {#if app.mode === 'tracks'}Drop to import · MP3, WAV, FLAC, OGG or M4A · it opens here for alignment{:else}Drop Guitar Pro, MusicXML, alphaTex, Song JSON or
      .fretline files to import{app.backing ? ', or audio for a backing track' : ''}{/if}
  </div>
{/if}
<Announcer {app} />
<!-- The live region is always there: one added together with its text often goes unread. -->
<div role="status">
  {#if app.toast}
    <div class="toast" class:over-strip={stripShown}>
      {app.toast}
      {#if app.toastAction}
        <button class="toast-action" onclick={() => app.runToastAction()}>{app.toastAction.label}</button>
      {/if}
    </div>
  {/if}
</div>

{#if phone}
  <PhoneMenu {app} bind:open={menuOpen} />
  {#if app.rec}<Lazy when={app.takesOpen} keep load={() => import('./components/TakesDialog.svelte')} props={{ app }} />{/if}
{/if}
<UpdateBanner {app} />
<Lazy when={app.settingsOpen} keep load={() => import('./components/SettingsDialog.svelte')} props={{ app }} />
<WelcomeDialog {app} />
<NewSongDialog {app} />
<Lazy when={app.historyOpen} keep load={() => import('./components/HistoryDialog.svelte')} props={{ app }} />
<UpgradeDialog {app} />
<Lazy when={app.shared.notesOpen} keep load={() => import('./components/NotesDialog.svelte')} props={{ app }} />
<ShareDialog {app} />
<Lazy when={!!app.exportEntry} keep load={() => import('./components/ExportDialog.svelte')} props={{ app }} />
<Lazy when={app.shared.shareOpen || app.shared.joinOpen} keep load={() => import('./components/SharedDialogs.svelte')} props={{ app }} />
<Lazy when={!!app.shared.startEntry} keep load={() => import('./components/StartBandDialog.svelte')} props={{ app }} />
<Lazy when={app.trackSetupOpen} keep load={() => import('./components/TrackSetupDialog.svelte')} props={{ app }} />
<Lazy when={app.songInfoOpen} keep load={() => import('./components/SongInfoDialog.svelte')} props={{ app }} />
<Lazy when={app.harmonizeOpen} keep load={() => import('./components/HarmonizeDialog.svelte')} props={{ app }} />
<ShortcutHelp {app} />
<CommandPalette {app} />

<style>
  .skip {
    position: fixed;
    top: 8px;
    left: 8px;
    z-index: 50;
    padding: 6px 12px;
    border-radius: 6px;
    background: var(--surface2);
    border: 1px solid var(--accent);
    transform: translateY(-200%);
  }
  .skip:focus {
    transform: none;
  }
  main:focus:not(:focus-visible) {
    outline: none;
  }
  main:focus-visible {
    outline-offset: -2px;
  }
  .app {
    display: grid;
    grid-template-columns: 256px 1fr;
    grid-template-rows: auto 1fr auto;
    grid-template-areas:
      'top top'
      'library main'
      'transport transport';
    height: 100vh;
    height: 100dvh;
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
    box-shadow: 8px 0 24px rgb(0 0 0 / 0.35);
  }
  .scrim {
    grid-area: main;
    z-index: 14;
    border: 0;
    border-radius: 0;
    padding: 0;
    background: rgb(0 0 0 / 0.45);
  }
  .scrim:hover:not(:disabled) {
    background: rgb(0 0 0 / 0.45);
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
    background: var(--surface2);
    color: var(--text-dim);
  }
  .status.failed {
    left: 14px;
    width: fit-content;
    margin-left: auto;
    color: var(--text);
    border: 1px solid var(--danger);
  }
  .problem {
    margin: 16px;
    padding: 12px 16px;
    border: 1px solid var(--danger);
    border-radius: 8px;
    background: var(--surface);
  }
  .problem .next {
    margin: 8px 0;
    color: var(--text-dim);
  }
  .problem ul {
    margin: 8px 0 0;
    padding-left: 18px;
  }
  .problem .path {
    color: var(--text-dim);
    font-family: var(--mono);
    font-size: 12px;
  }
  .drop {
    position: fixed;
    inset: 12px;
    display: grid;
    place-items: center;
    border: 2px dashed var(--accent);
    border-radius: 12px;
    background: color-mix(in srgb, var(--bg) 85%, transparent);
    font-size: 18px;
    pointer-events: none;
    z-index: 20;
  }
  .toast {
    position: fixed;
    bottom: 112px;
    left: 50%;
    transform: translateX(-50%);
    padding: 8px 14px;
    border-radius: 8px;
    background: var(--surface2);
    border: 1px solid var(--border);
    z-index: 30;
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .toast-action {
    flex: none;
    font-weight: 600;
  }
  /* Clear of the recording strip and its Stop button. */
  @media (min-width: 1100px) {
    .toast.over-strip {
      bottom: 162px;
    }
  }
  /* The transport can be two rows tall here, so toasts come from the top. */
  @media (max-width: 1099px) {
    .toast {
      top: 62px;
      bottom: auto;
      width: max-content;
      max-width: calc(100vw - 24px);
    }
  }
</style>
