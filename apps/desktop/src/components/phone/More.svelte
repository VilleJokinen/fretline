<!--
  What a phone's player doesn't keep on the screen, in one sheet: the tools as tiles, then the rest as rows. How the tab is
  shown is a step in the same sheet. What opens something else closes this first, so that there is one sheet at a time.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import type { App } from '../../app.svelte.ts';
  import { openFrom } from '../../menus/contextMenu.svelte.ts';
  import { escapeCancels } from '../../platform/escape.ts';
  import { SMALL_SCREEN_EDIT } from '../../platform/screen.ts';
  import { myPart, tuningOf } from '../../player/parts.ts';
  import { VIEW_NAMES, type ViewMode } from '../../settings/settings.ts';
  import ChoiceBar from '../../ui/ChoiceBar.svelte';
  import SheetRow from '../../ui/SheetRow.svelte';
  import Switch from '../../ui/Switch.svelte';
  import Tile from '../../ui/Tile.svelte';
  import Window from '../../ui/Window.svelte';
  import Article from '../../ui/icons/Article.svelte';
  import CaretLeft from '../../ui/icons/CaretLeft.svelte';
  import CornersOut from '../../ui/icons/CornersOut.svelte';
  import GearSix from '../../ui/icons/GearSix.svelte';
  import Guitar from '../../ui/icons/Guitar.svelte';
  import MagnifyingGlass from '../../ui/icons/MagnifyingGlass.svelte';
  import Note from '../../ui/icons/Note.svelte';
  import PencilSimple from '../../ui/icons/PencilSimple.svelte';
  import UserPlus from '../../ui/icons/UserPlus.svelte';
  import Waveform from '../../ui/icons/Waveform.svelte';
  import DockTiles from '../dock/DockTiles.svelte';
  import TrainerChip from '../dock/TrainerChip.svelte';
  import ZoomButtons from '../ZoomButtons.svelte';

  /** `from`: the button that opens it. */
  let { app, open, from, onclose }: { app: App; open: boolean; from?: HTMLElement; onclose: () => void } = $props();

  const VIEWS = (Object.keys(VIEW_NAMES) as ViewMode[]).map((value) => ({ value, label: VIEW_NAMES[value] }));
  const takes = $derived(app.mixer.reduce((n, t) => n + (app.rec?.takesOf(t.index).length ?? 0), 0));
  const part = $derived(app.score ? myPart(app.mixer) : null);
  const recording = $derived(!!app.rec && app.rec.status !== 'idle');

  let step = $state<'all' | 'view'>('all');
  let why = $state(false);
  let sheet = $state<Window>();
  let box = $state<HTMLElement>();
  $effect.pre(() => {
    if (open) return;
    step = 'all';
    why = false;
  });

  // A take began: Stop is by the play controls.
  let was = false;
  $effect(() => {
    if (recording && !was && open) onclose();
    was = recording;
  });

  /** Close it first, at once, so that the focus is back on its button before what comes next. */
  function leave(then: (from: HTMLElement) => void) {
    sheet?.close();
    onclose();
    if (from) then(from);
  }
  function go(to: typeof step) {
    step = to;
    void tick().then(() => box?.querySelector<HTMLElement>(to === 'view' ? '.back' : '[data-step]')?.focus());
  }
</script>

<Window bind:this={sheet} title="More" look="tray" {open} {onclose}>
  {#if open}
    <div class="more" bind:this={box} use:escapeCancels={() => (step === 'view' ? go('all') : false)}>
      {#if step === 'view'}
        <div class="head">
          <!-- A layer of its own for the phone's Back (platform/backCloses.ts). -->
          <button class="ghost back" data-layer="click" data-moves aria-label="Back to More" onclick={() => go('all')}><CaretLeft size={18} /></button>
          <h2>Tab view</h2>
        </div>
        <ChoiceBar label="Score view" options={VIEWS} value={app.view} onchange={(v) => app.setView(v)} />
        <!-- The highway has a size of its own. -->
        {#if app.view !== 'highway'}
          <div class="zoom" role="group" aria-label="Zoom"><span>Zoom</span><div class="sizes"><ZoomButtons {app} /></div></div>
        {/if}
        <div class="switch"><Switch checked={app.settings.display.fretboard} onchange={() => app.run('fretboard')}>Fretboard</Switch></div>
      {:else}
        <div class="tools"><DockTiles {app} {recording} opens={(panel) => ({ onclick: () => leave(() => app.openPanel(panel)) })}>
            {#snippet trainer()}<TrainerChip {app} asking={false} onpress={() => leave((opener) => (app.dockPop = { kind: 'trainer', opener }))} />{/snippet}
            {#snippet focus()}<Tile icon={CornersOut} onclick={() => leave(() => app.togglePracticeMode())} tip="Focus" aria-label="Focus, practice mode">Focus</Tile>{/snippet}
          </DockTiles></div>
        {#if part}
          <SheetRow icon={Guitar} end={tuningOf(app.player, part.track)} onclick={() => leave((at) => openFrom(app.contextMenu, at, 'You play', (m) => m.partItems(app)))}
            >You play {part.track.name}{part.more ? ` +${part.more}` : ''}</SheetRow
          >
        {/if}
        <SheetRow icon={Article} end={VIEW_NAMES[app.view]} data-step onclick={() => go('view')}>Tab view</SheetRow>
        {#if app.current?.source === 'shared'}
          <SheetRow icon={Note} end={app.shared.openNotes.length || ''} onclick={() => leave(() => app.shared.showNotes())}>Notes from the band</SheetRow>
        {/if}
        {#if takes}<SheetRow icon={Waveform} end={takes} onclick={() => leave(() => (app.takesOpen = true))}>Takes</SheetRow>{/if}
        <SheetRow icon={UserPlus} disabled={!app.current} onclick={() => leave(() => app.openShare())}>Share</SheetRow>
        <SheetRow icon={MagnifyingGlass} onclick={() => leave(() => (app.paletteOpen = true))}>Search</SheetRow>
        <SheetRow icon={GearSix} onclick={() => leave(() => (app.settingsOpen = true))}>Settings</SheetRow>
        {#if app.settings.display.tabEditor}
          <SheetRow icon={PencilSimple} end="on a bigger screen" faint aria-expanded={why} onclick={() => (why = !why)}>Edit</SheetRow>
          {#if why}<p role="status">{SMALL_SCREEN_EDIT}</p>{/if}
        {/if}
      {/if}
    </div>
  {/if}
</Window>

<style>
  .tools {
    /* Four in a row, two when the text is much larger. */
    --tile: 100%;
    --tile-high: 74px;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(max(4.6em, (100% - 24px) / 4), 1fr));
    gap: 8px;
    margin-bottom: 8px;
  }
  .tools :global(.tiles) {
    display: contents;
  }
  .tools :global(.tile:not(.on, .trainer)) {
    background: var(--key);
  }
  .tools :global(.tile) {
    border-radius: 14px;
    min-width: 0;
  }
  .tools :global(button.tile.on::after) {
    bottom: 0;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 2px;
    margin: -6px 0 8px -10px;
  }
  .back {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    padding: 0;
    color: var(--ink);
  }
  h2 {
    margin: 0;
    font-size: 17px;
    font-weight: 700;
  }
  .more > :global(.segmented) {
    display: flex;
  }
  /* As wide as each other while they fit, else as their words, on as many lines as that takes. */
  .more > :global(.segmented button) {
    flex: 1 0 auto;
    min-width: calc(100% / 3);
    height: auto;
    min-height: 44px;
    padding: 0 6px;
  }
  .zoom,
  .switch {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 52px;
    margin-top: 8px;
    font-size: 15px;
    font-weight: 600;
  }
  .zoom {
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  .zoom > span {
    flex: 1;
  }
  .sizes {
    display: flex;
    gap: 6px;
  }
  .sizes > :global(.box > button) {
    display: grid;
    place-items: center;
    width: auto;
    min-width: 52px;
    height: 44px;
    white-space: nowrap;
  }
  .switch > :global(label) {
    flex: 1;
  }
  p {
    margin: 0;
    padding: 0 8px 8px 44px;
    color: var(--dim);
    font-size: 13.5px;
  }
</style>
