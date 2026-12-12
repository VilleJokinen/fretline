<script lang="ts">
  import { App } from './app.svelte.ts';
  import type { LibraryBackend } from './library/library.ts';
  import type { RuntimeBridge } from './runtime/runtime.ts';
  import type { StatsBackend } from './practice/stats.ts';
  import type { KeyValueStore } from './settings/settings.ts';
  import type { SoundFontBackend } from './player/soundfonts.ts';
  import type { RecorderBackend } from './recording/backend.ts';
  import RecordPanel from './components/RecordPanel.svelte';
  import Library from './components/Library.svelte';
  import Highway from './components/Highway.svelte';
  import Fretboard from './components/Fretboard.svelte';
  import ScoreView from './components/ScoreView.svelte';
  import EditToolbar from './components/EditToolbar.svelte';
  import EditInspector from './components/EditInspector.svelte';
  import EditHint from './components/EditHint.svelte';
  import TrackSetupDialog from './components/TrackSetupDialog.svelte';
  import SongInfoDialog from './components/SongInfoDialog.svelte';
  import NewSongDialog from './components/NewSongDialog.svelte';
  import HistoryDialog from './components/HistoryDialog.svelte';
  import ShareDialog from './components/ShareDialog.svelte';
  import SettingsDialog from './components/SettingsDialog.svelte';
  import ShortcutHelp from './components/ShortcutHelp.svelte';
  import CommandPalette from './components/CommandPalette.svelte';
  import StatsPanel from './components/StatsPanel.svelte';
  import TopBar from './components/TopBar.svelte';
  import Transport from './components/Transport.svelte';
  import WelcomeDialog from './components/WelcomeDialog.svelte';
  import UpdateBanner from './components/UpdateBanner.svelte';
  import ZoomControl from './components/ZoomControl.svelte';
  import StageView from './components/StageView.svelte';

  let {
    store,
    library,
    runtime,
    stats,
    onBeforeClose,
    soundFonts,
    recorder,
  }: {
    store?: KeyValueStore;
    library?: LibraryBackend;
    runtime?: RuntimeBridge;
    stats?: StatsBackend;
    onBeforeClose?: (fn: () => Promise<void>) => void;
    soundFonts?: SoundFontBackend;
    recorder?: RecorderBackend;
  } = $props();

  // svelte-ignore state_referenced_locally
  const app = new App(store, library, runtime, stats, onBeforeClose, soundFonts, recorder);
  (window as unknown as { fretline: App }).fretline = app;

  let dragging = $state(false);
  // Below this width the score needs the room: the library hides, and the top bar button shows it over the score.
  const NARROW = 1100;
  let width = $state(window.innerWidth);
  let peek = $state(false);
  const narrow = $derived(width < NARROW);
  // The Record panel is a column of its own, so the score narrows instead of being covered.
  const recShown = $derived(!!app.rec?.open && !app.practiceMode);
  const showLibrary = $derived(!app.practiceMode && (narrow ? peek : app.settings.display.showLibrary));
  function toggleLibrary() {
    if (narrow) peek = !peek;
    else app.run('toggleLibrary');
  }
  // Opening a song from the library shown over the score puts it away again.
  $effect(() => {
    void app.current;
    peek = false;
  });

  function onDrop(e: DragEvent) {
    e.preventDefault();
    dragging = false;
    if (e.dataTransfer?.files.length) void app.importFiles(e.dataTransfer.files);
  }
</script>

<svelte:document
  onfullscreenchange={() => {
    // Leaving browser fullscreen another way (holding Esc, browser UI) also leaves practice mode.
    if (!document.fullscreenElement && app.practiceMode) app.practiceMode = false;
  }}
/>

<svelte:window
  bind:innerWidth={width}
  onkeydown={(e) => app.handleKey(e)}
  ondragover={(e) => {
    e.preventDefault();
    dragging = true;
  }}
  ondragleave={(e) => {
    if (!e.relatedTarget) dragging = false;
  }}
  ondrop={onDrop}
/>

<a class="skip" href="#score" onclick={(e) => { e.preventDefault(); document.getElementById('score')?.focus(); }}>Skip to score</a>
<div
  class="app"
  class:no-library={!showLibrary || narrow}
  class:peek={narrow && showLibrary}
  class:practice={app.practiceMode}
  class:rec-open={recShown}
>
  {#if !app.practiceMode}
    <TopBar {app} libraryShown={showLibrary} onToggleLibrary={toggleLibrary} />
  {/if}
  {#if showLibrary}
    <Library {app} />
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
    {#if !app.soundFontReady}
      <div class="status">Loading sounds… {Math.round(app.soundFontProgress * 100)} %</div>
    {:else if app.rendering && !app.score}
      <div class="status">Rendering…</div>
    {/if}
    {#if app.editing}
      <EditToolbar {app} />
      {#if app.editEmpty && app.settings.display.editorHint}<EditHint {app} />{/if}
      {#if app.inspectorOpen}<EditInspector {app} />{/if}
    {/if}
    <div class="stage">
      {#if app.practiceMode}<StageView {app} />{/if}
      <ScoreView {app} />
      {#if app.view === 'highway' && !app.editing}
        <Highway {app} />
      {:else if app.score && !app.practiceMode}
        <ZoomControl {app} />
      {/if}
    </div>
    {#if app.settings.display.fretboard}
      <Fretboard {app} />
    {/if}
    {#if app.statsOpen && !app.practiceMode}
      <StatsPanel {app} />
    {/if}
  </main>
  {#if recShown && app.rec}
    <RecordPanel {app} rec={app.rec} />
  {/if}
  <Transport {app} />
</div>

{#if dragging}
  <div class="drop">Drop Guitar Pro, MusicXML, alphaTex, Song JSON or .fretline files to import</div>
{/if}
{#if app.toast}
  <div class="toast" role="status">
    {app.toast}
    {#if app.toastAction}
      <button class="toast-action" onclick={() => app.runToastAction()}>{app.toastAction.label}</button>
    {/if}
  </div>
{/if}

<UpdateBanner {app} />
<SettingsDialog {app} />
<WelcomeDialog {app} />
<NewSongDialog {app} />
<HistoryDialog {app} />
<ShareDialog {app} />
<TrackSetupDialog {app} />
<SongInfoDialog {app} />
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
  main:focus {
    outline: none;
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
    position: relative;
  }
  .app.no-library {
    grid-template-columns: 1fr;
    grid-template-areas: 'top' 'main' 'transport';
  }
  .app.rec-open {
    grid-template-columns: 256px 1fr 340px;
    grid-template-areas:
      'top top top'
      'library main rec'
      'transport transport transport';
  }
  .app.no-library.rec-open {
    grid-template-columns: 1fr 340px;
    grid-template-areas: 'top top' 'main rec' 'transport transport';
  }
  .app > :global(.rec) {
    grid-area: rec;
  }
  .app.practice {
    grid-template-rows: 0 1fr auto;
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
    font-weight: 600;
  }
</style>
