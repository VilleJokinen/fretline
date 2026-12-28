<!-- The tools of Tracks in one row over the card, where the editor has its own. -->
<script lang="ts">
  import { NARROW_WIDTH } from '../../platform/screen.ts';
  import { BACKING_EXTS } from '../../backing/clips.ts';
  import type { SnapMode } from '../../backing/align.ts';
  import { menuButton } from '../../menus/contextMenu.svelte.ts';
  import ArrowClockwise from '../../ui/icons/ArrowClockwise.svelte';
  import ArrowCounterClockwise from '../../ui/icons/ArrowCounterClockwise.svelte';
  import ArrowsOutLineHorizontal from '../../ui/icons/ArrowsOutLineHorizontal.svelte';
  import Cursor from '../../ui/icons/Cursor.svelte';
  import Export from '../../ui/icons/Export.svelte';
  import FileAudio from '../../ui/icons/FileAudio.svelte';
  import MagnetStraight from '../../ui/icons/MagnetStraight.svelte';
  import MagnifyingGlassMinus from '../../ui/icons/MagnifyingGlassMinus.svelte';
  import MagnifyingGlassPlus from '../../ui/icons/MagnifyingGlassPlus.svelte';
  import Metronome from '../../ui/icons/Metronome.svelte';
  import SlidersHorizontal from '../../ui/icons/SlidersHorizontal.svelte';
  import RecordDot from '../../ui/icons/Record.svelte';
  import Stop from '../../ui/icons/Stop.svelte';
  import IconButton from '../../ui/IconButton.svelte';
  import Tile from '../../ui/Tile.svelte';
  import type { TracksView } from './tracks.svelte.ts';

  let { view }: { view: TracksView } = $props();
  const app = $derived(view.app);
  const backing = $derived(view.backing);
  const rec = $derived(app.rec);

  const SNAPS: { mode: SnapMode; word: string; menu: string }[] = [
    { mode: 'off', word: 'off', menu: 'Off' },
    { mode: 'beat', word: 'beat', menu: 'Beat' },
    { mode: 'half', word: '½ beat', menu: 'Half a beat' },
    { mode: '10ms', word: '10 ms', menu: '10 ms' },
  ];
  const snap = $derived(SNAPS.find((s) => s.mode === view.snap)!);
  const what = $derived(view.takeSel ? 'take' : 'clip');

  function onFileInput(e: Event & { currentTarget: HTMLInputElement }) {
    const f = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (f) void backing.importSource({ file: f, name: f.name });
  }

  const armedName = $derived(rec ? (app.mixer[rec.armed]?.name ?? null) : null);
  function toggleInput() {
    view.inputOpen = !view.inputOpen;
    // In a small window the side panel lies where it opens: the one opened last is there.
    if (view.inputOpen && window.innerWidth < NARROW_WIDTH) app.closePanel();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions: the keys of Tracks work from here too. -->
<div class="tracks-toolbar" role="toolbar" aria-label="Tracks" tabindex="-1" onkeydown={view.onKey}>
  <Tile icon={FileAudio} tip="Import audio, or drop a file anywhere" aria-label="Import audio" disabled={!backing.available} onclick={view.chooseFile}>Import</Tile>
  <input bind:this={view.fileInput} type="file" hidden accept={BACKING_EXTS.map((e) => `.${e}`).join(',')} onchange={onFileInput} />
  <div class="group" role="group" aria-label="Tool">
    <Tile icon={Cursor} on={view.tool === 'move'} tip="Drag audio to move it" onclick={() => (view.tool = 'move')}>Move</Tile>
    <Tile icon={Metronome} on={view.tool === 'mark'} tip="Click a hit in a waveform: it jumps to the nearest beat line" onclick={view.toggleMark}>Mark beat</Tile>
    <Tile
      icon={MagnetStraight}
      tip="What audio snaps to while you drag it. Alt drags freely"
      {@attach menuButton(app.contextMenu, 'Snap', () => SNAPS.map((s) => ({ kind: 'check', label: s.menu, checked: s.mode === view.snap, run: () => (view.snap = s.mode) })))}
      >Snap: {snap.word}</Tile
    >
  </div>
  <div class="group" role="group" aria-label="Undo and redo">
    <Tile icon={ArrowCounterClockwise} tip="Undo" keys="Ctrl+Z" aria-label="Undo {what} change" disabled={!view.canUndo} onclick={view.undo}>Undo</Tile>
    <Tile icon={ArrowClockwise} tip="Redo" keys="Ctrl+Shift+Z" aria-label="Redo clip change" disabled={!view.canRedo} onclick={view.redo}>Redo</Tile>
  </div>
  <span class="grow"></span>
  {#if rec}
    <!-- Until the dock has them: recording and its input. -->
    <div class="group" role="group" aria-label="Recording">
      <Tile
        class="record-take"
        icon={view.recBusy ? Stop : RecordDot}
        record={!view.recBusy}
        tip={view.recBusy ? 'Stop recording' : armedName ? `Record a take on ${armedName}` : 'Record a take'}
        keys="Shift+R"
        aria-label={view.recBusy ? 'Stop recording' : `Record ${armedName ?? ''}`}
        disabled={rec.status === 'starting' || rec.status === 'saving' || (!view.recBusy && !armedName)}
        onclick={() => void app.toggleRecording()}>{view.recBusy ? 'Stop' : 'Record'}</Tile
      >
      <Tile icon={SlidersHorizontal} on={view.inputOpen} tip="Input device, level, tuner, latency and export settings" aria-expanded={view.inputOpen} onclick={toggleInput}>Input</Tile>
    </div>
  {/if}
  <div class="zoom" role="group" aria-label="Zoom">
    <IconButton icon={MagnifyingGlassMinus} label="Zoom out" onclick={() => view.setZoom(view.zoomPos - 0.1)} />
    <input type="range" min="0" max="1" step="0.001" value={view.zoomPos} oninput={(e) => view.setZoom(e.currentTarget.valueAsNumber)} aria-label="Zoom" aria-valuetext="{Math.round(view.zoomPos * 100)} %" />
    <IconButton icon={MagnifyingGlassPlus} label="Zoom in" onclick={() => view.setZoom(view.zoomPos + 0.1)} />
  </div>
  <Tile icon={ArrowsOutLineHorizontal} tip="Show the whole song" onclick={view.fit}>Fit song</Tile>
  {#if rec}
    <Tile
      icon={Export}
      tip="Write every track, the backing tracks and a mix as {rec.exportExt.toUpperCase()} files{rec.canFlac ? ' (format in Settings → General)' : ''}"
      aria-label={rec.exporting ?? 'Export mix'}
      disabled={!!rec.exporting || !backing.list.length}
      onclick={() => void rec.exportWav()}>Export mix</Tile
    >
  {/if}
</div>

<style>
  .tracks-toolbar {
    --tile: clamp(68px, 5.3vw, 76px);
    --tile-high: 56px;
    position: relative;
    z-index: 6;
    display: flex;
    align-items: flex-start;
    gap: 1px;
    height: 66px;
    padding: 2px 12px 0 10px;
  }
  @media (max-width: 899px) {
    .tracks-toolbar {
      overflow-x: auto;
      scrollbar-width: none;
    }
  }
  .tracks-toolbar :global(.tile) {
    gap: 3px;
  }
  .tracks-toolbar :global(.tile > .icon) {
    height: 20px;
  }
  .group {
    display: flex;
    flex: none;
    gap: 1px;
    margin-left: 14px;
  }
  .grow {
    flex: 1;
  }
  .zoom {
    display: flex;
    flex: 0 1 190px;
    align-items: center;
    gap: 3px;
    min-width: 120px;
    height: 56px;
    margin: 0 10px;
  }
  .zoom input {
    flex: 1;
    min-width: 0;
    margin: 0;
  }
  .zoom :global(button) {
    width: 30px;
    color: var(--dim);
  }
</style>
