<script lang="ts">
  import { App } from './app.svelte.ts';
  import type { LibraryBackend } from './library/library.ts';
  import type { RuntimeBridge } from './runtime/runtime.ts';
  import type { StatsBackend } from './practice/stats.ts';
  import type { KeyValueStore } from './settings/settings.ts';
  import Library from './components/Library.svelte';
  import Mixer from './components/Mixer.svelte';
  import ScoreView from './components/ScoreView.svelte';
  import SettingsDialog from './components/SettingsDialog.svelte';
  import ShortcutHelp from './components/ShortcutHelp.svelte';
  import CommandPalette from './components/CommandPalette.svelte';
  import StatsPanel from './components/StatsPanel.svelte';
  import Transport from './components/Transport.svelte';
  import UpdateBanner from './components/UpdateBanner.svelte';
  import ZoomControl from './components/ZoomControl.svelte';

  let {
    store,
    library,
    runtime,
    stats,
    onBeforeClose,
  }: {
    store?: KeyValueStore;
    library?: LibraryBackend;
    runtime?: RuntimeBridge;
    stats?: StatsBackend;
    onBeforeClose?: (fn: () => Promise<void>) => void;
  } = $props();

  // svelte-ignore state_referenced_locally
  const app = new App(store, library, runtime, stats, onBeforeClose);
  (window as unknown as { fretline: App }).fretline = app;

  let dragging = $state(false);
  const showLibrary = $derived(app.settings.display.showLibrary && !app.practiceMode);
  const showMixer = $derived(app.settings.display.showMixer && !app.practiceMode && app.mixer.length > 0);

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

<div class="app" class:no-library={!showLibrary}>
  <Transport {app} />
  {#if showLibrary}
    <Library {app} />
  {/if}
  <!-- The previous song's score stays in the alphaTab host until another one renders; hide it behind a load error. -->
  <main class:stale={!!app.loadError && !app.score}>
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
    <ScoreView {app} />
    {#if app.score && !app.practiceMode}
      <ZoomControl {app} />
    {/if}
    {#if app.statsOpen && !app.practiceMode}
      <StatsPanel {app} />
    {/if}
  </main>
  {#if showMixer}
    <Mixer {app} />
  {/if}
</div>

{#if dragging}
  <div class="drop">Drop Guitar Pro, MusicXML, alphaTex or Song JSON files to import</div>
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
<ShortcutHelp {app} />
<CommandPalette {app} />

<style>
  .app {
    display: grid;
    grid-template-columns: 260px 1fr;
    grid-template-rows: auto 1fr auto;
    grid-template-areas:
      'transport transport'
      'library main'
      'mixer mixer';
    height: 100vh;
  }
  .app.no-library {
    grid-template-columns: 1fr;
    grid-template-areas: 'transport' 'main' 'mixer';
  }
  .app > :global(.transport) {
    grid-area: transport;
  }
  .app > :global(.library) {
    grid-area: library;
  }
  .app > :global(.mixer) {
    grid-area: mixer;
  }
  main {
    grid-area: main;
    position: relative;
    min-height: 0;
    min-width: 0;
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
    bottom: 64px;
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
