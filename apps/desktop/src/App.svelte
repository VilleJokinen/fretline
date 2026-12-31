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
  import Pages from './components/home/Pages.svelte';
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
  import { tick, untrack } from 'svelte';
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
  // Narrow (tablets, small windows): panels open over the score instead of beside it.
  // Phone: a player of its own (components/phone).
  /** The window's width and height. Both at once: a phone that is turned would be a tablet for a moment, and get a new player. */
  const measure = () => [innerWidth, innerHeight] as const;
  let size = $state.raw(measure());
  /** The loop-and-speed hint stays up, saying "That's it", after the user has done what it showed (until Got it or another song). */
  let hintLinger = $state(false);
  /** Focus is there with its band and its row, not only on its way. */
  let focusShown = $state(false);
  const focus = $derived(app.practiceMode && focusShown);
  /** The Tracks view is there, not only on its way. */
  let tracksShown = $state(false);
  const inTracks = $derived(app.mode === 'tracks' && !!app.backing && !app.practiceMode);
  const narrow = $derived(size[0] < NARROW_WIDTH);
  const phone = $derived(isPhone(...size));
  /** On a page the song stays loaded behind it, unseen. */
  const behind = $derived(app.place !== 'song');
  /** On a phone an invite link shows who invited you before anything else: until its window has been there, nothing is seen. */
  let invited = $state(untrack(() => app.place === 'song' && !isTauri()));
  let asked = false;
  $effect(() => {
    if (app.shared.joinOpen) asked = true;
    else if (asked || app.loadError) invited = false;
  });
  const viewShown = $derived(!!app.score && !app.practiceMode && !phone);
  /** A panel at the side of the tab. In a narrow window it lies over the card, and what is there gives way (`over`). */
  const side = $derived(!!app.panel && !behind && !app.practiceMode);
  $effect(() => {
    app.smallScreen = phone;
    // Edit mode has no phone layout: leave it (edits are saved) when the screen shrinks to a phone.
    if (phone)
      untrack(() => {
        if (!app.editing) return;
        app.toggleEdit();
        app.notify(SMALL_SCREEN_EDIT);
      });
  });
  const tip = $derived(
    app.mode === 'play' && !!app.score && !app.loadError && !app.practiceMode && !(phone && size[1] <= 500) && (app.settings.display.practiceHint || hintLinger),
  );
  $effect(() => {
    void app.opens;
    hintLinger = false;
  });

  // Our own menus call preventDefault first. Elsewhere in the packaged desktop app the webview's
  // Back/Reload menu is noise, so it is suppressed; the web build and dev builds keep the native one,
  // and Shift+right-click and text fields always do (docs/23).
  function onContextMenu(e: MouseEvent) {
    if (e.defaultPrevented || e.shiftKey || keepsNativeMenu(e.target)) return;
    if (isTauri() && !import.meta.env.DEV) e.preventDefault();
  }

  // The last one there was: its toolbar still asks for it while it goes, when app.tracks is null already.
  let lastTracks: App['tracks'] = null;
  const tracksView = $derived(app.tracks ? (lastTracks = app.tracks) : lastTracks);

  // Song info and Tracks and tuning opened from Play go back there.
  $effect(() => {
    if (!app.songInfoOpen && !app.trackSetupOpen) untrack(() => app.songWindowClosed());
  });

  // The parts in ui/ that move or fade stand still then.
  $effect(() => void document.documentElement.toggleAttribute('data-still', app.reducedMotion));
  // Edit opened from the top bar, or another track picked there: on to the tab, where the editing keys work.
  $effect(() => {
    void app.editTrack;
    if (app.editing && untrack(() => document.activeElement?.closest('.topbar .modes'))) void tick().then(focusScore);
  });
  // Leaving Focus or Tracks takes the button that did it away, and so does another size with the player: on to the score.
  let shownMode = '';
  $effect(() => {
    const now = `${app.mode} ${app.practiceMode} ${phone}`;
    if (shownMode && now !== shownMode) focusAfterDialog();
    shownMode = now;
  });
  // From place to place the focus goes to where the user went, not to a control that is hidden or gone.
  let shownPlace = untrack(() => app.place);
  $effect(() => {
    const now = app.place;
    if (now === shownPlace) return;
    shownPlace = now;
    void tick().then(focusScore);
  });

  function onDrop(e: DragEvent) {
    e.preventDefault();
    dragging = false;
    const files = [...(e.dataTransfer?.files ?? [])];
    // Audio goes to the backing tracks of the song on screen (docs/26); everything else is a song import.
    const audio = app.backing && !behind ? files.filter((f) => backingExt(f.name)) : [];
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
  onresize={() => (size = measure())}
  onkeydown={(e) => app.handleKey(e)}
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

<a class="skip" href={behind ? '#page' : '#score'} onclick={(e) => { e.preventDefault(); focusScore(); }}>{behind ? 'Skip to the page' : 'Skip to score'}</a>
{#if app.page !== 'home'}
  <!-- For a phone's Back (platform/backCloses.ts): from All songs, also from a song opened there, and from the bands it goes
       to Home, and from a band and from Settings to the page before. -->
  <button hidden data-layer="page" aria-label="Back" onclick={() => app.go(app.pageBefore)}></button>
{/if}
{#if behind}{#if phone}<Lazy when load={onDemand.phonePages} props={{ app }} />{:else}<Pages {app} />{/if}{/if}
<div
  class="app"
  class:behind={behind || (phone && invited)}
  class:narrow
  class:phone
  class:over={side && narrow && !phone}
  class:practice={app.practiceMode}
  class:editing={app.editing}
  class:tools={app.editing || inTracks}
  class:taking={!phone && !!app.rec && app.rec.status !== 'idle'}
  style:--side={app.mode === 'play' ? '344px' : '316px'}
>
  {#if !app.practiceMode}
    {#if phone}<Lazy when load={onDemand.playerTop} props={{ app }} />{:else}<TopBar {app} />{/if}
  {/if}
  <Lazy when={app.practiceMode} soon bind:shown={focusShown} undo={() => app.togglePracticeMode()} load={onDemand.stageView} props={{ app }} />
  <Lazy when={app.editing} soon load={onDemand.editToolbar} props={{ app }} />
  {#if app.tracks && tracksView}<Lazy when load={onDemand.tracksToolbar} props={{ view: tracksView }} {app} />{/if}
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
    <Lazy when={!behind} later load={onDemand.notices} props={{ app, song: true, tip }} />
    <!-- What Tracks lies over: all of the card but the notices. -->
    <div class="under">
      {#if tip}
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
      <div class="stage" class:joined={viewShown && app.view === 'horizontal' && app.settings.display.fretboard} inert={tracksShown && inTracks}>
        {#if app.soundFontFailed}
          <div class="status failed" role="alert">
            {app.soundsProblem.text} <button onclick={() => (focusScore(), app.retrySounds())}>{app.soundsProblem.label}</button>
          </div>
        {:else if !app.soundFontReady}
          <div class="status">Loading sounds… {Math.round(app.soundFontProgress * 100)} %</div>
        {:else if app.rendering && !app.score}
          <div class="status">Rendering…</div>
        {/if}
        <ScoreView {app} />
        {#if app.editing && app.editEmpty && app.settings.display.editorHint}<Lazy when load={onDemand.editHint} props={{ app }} />{/if}
        <Lazy when={app.view === 'highway' && !app.editing} soon undo={() => app.setView('page')} load={onDemand.highway} props={{ app }} />
        {#if viewShown}<ViewControl {app} short={side && narrow && size[0] < 730} />{/if}
      </div>
      <!-- A phone in landscape has no height to spare for it. -->
      <Lazy when={app.settings.display.fretboard && !(phone && size[1] <= 500)} soon load={onDemand.fretboard} props={{ app }} />
      {#if inTracks && app.backing}
        <Lazy when bind:shown={tracksShown} undo={() => app.setMode('play')} load={onDemand.tracksView} props={{ app, backing: app.backing }} />
      {/if}
    </div>
  </main>
  <Lazy when={side} soon undo={() => app.closePanel(false)} load={onDemand.sidePanel} props={{ app }} />
  <!-- The live region is always there: one added together with its text often goes unread. -->
  <div class="toasts" role="status">
    {#if app.toast}
      <div class="at-toast" class:over-view={viewShown && !behind && app.mode !== 'tracks'}>
        <Toast action={app.toastAction?.label} onaction={() => app.runToastAction()}>{app.toast}</Toast>
      </div>
    {/if}
  </div>
  {#if !focus}{#if phone}<Lazy when load={onDemand.playerDock} props={{ app }} />{:else}<Transport {app} />{/if}{/if}
</div>

<Lazy when={!!app.dockPop} soon waits undo={() => (app.dockPop = null)} load={onDemand.dockPops} props={{ app }} />
<Lazy when={!!app.contextMenu.current} keep soon menu {app} undo={() => app.contextMenu.close(false)} load={onDemand.contextMenu} props={{ menu: app.contextMenu }} />

{#if dragging}
  <div class="drop">
    {#if app.mode === 'tracks' && !behind}Drop to import · MP3, WAV, FLAC, OGG or M4A · it opens here for alignment{:else}Drop Guitar Pro, MusicXML, alphaTex, Song JSON or
      .fretline files to import{app.backing && !behind ? ', or audio for a backing track' : ''}{/if}
  </div>
{/if}
<Announcer {app} />

{#if phone && app.rec}
  <Lazy when={app.takesOpen} keep undo={() => (app.takesOpen = false)} load={() => import('./components/TakesDialog.svelte')} props={{ app }} />
{/if}
<Lazy when={!!app.recordingPart} keep undo={() => (app.recordingPart = null)} load={onDemand.recordingWindow} props={{ app }} />
<Lazy when={!!app.leavingTo} keep soon undo={() => (app.leavingTo = null)} load={onDemand.stopRecording} props={{ app }} />
<Lazy when={app.settingsWindow} keep undo={() => (app.settingsWindow = false)} load={onDemand.settingsWindow} props={{ app }} />
<Lazy when={app.newSongOpen} keep soon undo={() => (app.newSongOpen = false)} load={onDemand.newSongDialog} props={{ app }} />
<Lazy when={!!app.waitingFor && app.shared.state === 'connecting'} soon waits undo={() => (app.waitingFor = null)} load={onDemand.waitWindow} props={{ app }} />
<Lazy when={app.historyOpen} keep undo={() => (app.historyOpen = false)} load={() => import('./components/HistoryDialog.svelte')} props={{ app }} />
<Lazy when={!!app.upgradeFor} keep soon undo={() => (app.upgradeFor = null)} load={onDemand.proWindow} props={{ app }} />
<Lazy when={!!app.share} keep soon undo={() => (app.share = null)} load={onDemand.shareWindow} props={{ app }} />
<Lazy when={!!app.tagsEntry} keep soon undo={() => (app.tagsEntry = null)} load={onDemand.tagsDialog} props={{ app, entry: app.tagsEntry, onClose: () => (app.tagsEntry = null) }} />
<Lazy when={app.shared.joinOpen} keep undo={() => (app.shared.joinOpen = false)} load={() => import('./components/JoinDialog.svelte')} props={{ app }} />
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
    /* The tab, and the side panel when one is open. */
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-rows: auto minmax(0, 1fr) auto;
    grid-template-areas: 'top top' 'main side' 'transport transport';
    height: 100vh;
    height: 100dvh;
    background: var(--frame);
    padding: 0 env(safe-area-inset-right) 0 env(safe-area-inset-left);
    position: relative;
  }
  /* While a take is recorded only Stop is red. */
  .app.taking {
    --danger: var(--ink);
  }
  /* Its size stays, so that the song is drawn once. What is hidden can't be reached or read out either. */
  .app.behind {
    visibility: hidden;
  }
  /* The tools have a row of their own, also while they are on their way. */
  .app.tools {
    grid-template-rows: auto 66px minmax(0, 1fr) auto;
    grid-template-areas: 'top top' 'tools tools' 'main side' 'transport transport';
  }
  .app > :global(:is(.edit-toolbar, .tracks-toolbar)) {
    grid-area: tools;
  }
  .app > :global(.topbar) {
    grid-area: top;
  }
  .app > :global(.transport) {
    grid-area: transport;
  }
  .app > :global(.side) {
    grid-area: side;
  }
  .app.narrow > :global(.side) {
    grid-area: main;
    justify-self: end;
  }
  .app.over .stage > :global(.view) {
    right: calc(var(--side) + 16px);
  }
  .app.over .stage > :global(.edit-hint) {
    padding-right: calc(var(--side) + 16px);
  }
  main {
    grid-area: main;
    position: relative;
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
  }
  /* The card the tab lies on. In Focus it fills the width, as there is nothing beside it. */
  .app:not(.practice) > main {
    margin: 0 10px;
    border-radius: 14px;
    background: var(--page);
    overflow: clip;
  }
  .app.phone:not(.practice) > main {
    margin: 0 6px;
  }
  /* As high as its top and its dock, which are on their way at first: the tab is drawn once. */
  .app.phone:not(.practice) {
    grid-template-rows:
      minmax(calc(52px + env(safe-area-inset-top)), auto) minmax(0, 1fr)
      minmax(calc(210px + env(safe-area-inset-bottom)), auto);
  }
  @media (max-height: 500px) and (min-width: 480px) {
    .app.phone:not(.practice) {
      grid-template-rows:
        minmax(calc(44px + env(safe-area-inset-top)), auto) minmax(0, 1fr)
        minmax(calc(56px + env(safe-area-inset-bottom)), auto);
    }
  }
  .app:not(.phone, .practice) > .toasts {
    margin: 0 10px;
  }
  .app.practice > main {
    background: var(--page);
  }
  .under {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .stage {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  /* The strip and the fretboard are on one card: the view control is in that card's corner. */
  .stage.joined {
    position: static;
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
  @media (max-width: 1179px) {
    .toasts {
      padding-bottom: 8px;
    }
  }
  /* Beside the panel that lies there, as long as a line of text still fits. */
  @media (min-width: 730px) {
    .app.over > .toasts {
      padding-right: calc(var(--side) + 16px);
    }
  }
  /* On a page: at the bottom of its card. */
  .app.behind > .toasts {
    position: fixed;
    inset: auto 0 0 212px;
    margin: 0;
    padding: 0 16px 26px;
    visibility: visible;
  }
  .app.behind.phone > .toasts {
    inset: 0 0 auto;
    padding: calc(10px + env(safe-area-inset-top)) 12px 0;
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
  /* On a phone the thumb is at the bottom, so it comes from the top. */
  .app.phone .toasts {
    align-self: start;
    padding: 10px 12px 0;
  }
  .app.phone .at-toast {
    margin: 0;
  }
</style>
