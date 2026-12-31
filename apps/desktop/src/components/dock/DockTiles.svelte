<!--
  What is on while you play, the side panels, and Record. In Tracks Record is the main button, and More has the rest. While a take is recorded only what matters then is left
  (docs/design/img/states.webp); the keys of the others work as always. A phone has them in its More sheet, with the trainer
  and Focus (phone/More).
-->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { keyLabel } from '../../shortcuts/shortcuts.ts';
  import { menuButton } from '../../menus/contextMenu.svelte.ts';
  import CornersOut from '../../ui/icons/CornersOut.svelte';
  import ChartLineUp from '../../ui/icons/ChartLineUp.svelte';
  import DotsThree from '../../ui/icons/DotsThree.svelte';
  import HandTap from '../../ui/icons/HandTap.svelte';
  import Faders from '../../ui/icons/Faders.svelte';
  import Metronome from '../../ui/icons/Metronome.svelte';
  import SpeakerSlash from '../../ui/icons/SpeakerSlash.svelte';
  import Tile from '../../ui/Tile.svelte';
  import { panelButton } from '../panelButton.ts';
  import RecordButton from './RecordButton.svelte';
  import TrainerChip from './TrainerChip.svelte';

  let {
    app,
    recording,
    tracks = false,
    leave,
  }: {
    app: App;
    recording: boolean;
    /** Under the lanes of Tracks. */
    tracks?: boolean;
    /** In a phone's More: closes it, before what a tile opens. `from` is the button that opens More. */
    leave?: (then: (from: HTMLElement) => void) => void;
  } = $props();

  let more = $state<HTMLElement>();
  /** The button of a side panel. */
  const opens = (panel: 'mix' | 'progress') => (leave ? { onclick: () => leave(() => app.openPanel(panel)) } : panelButton(app, panel));
  // Something other than plain playback is going on: the closed Mix says so.
  const mixed = $derived(app.myPartMuted || app.mixer.some((t) => t.mute || t.solo));
</script>

<div class="tiles extra">
  <Tile icon={HandTap} on={app.settings.practice.countIn} onclick={() => app.toggleCountIn()} tip="Count-in" keys={keyLabel(app, 'countIn')}>Count-in</Tile>
  <Tile icon={Metronome} on={app.settings.practice.metronome} onclick={() => app.toggleMetronome()} tip="Click" keys={keyLabel(app, 'metronome')} aria-label="Click, metronome">Click</Tile>
  {#if tracks && !recording}
    <span class="more" bind:this={more}>
      <!-- Its panels give the focus back to it. -->
      <Tile icon={DotsThree} data-panel="mix progress take" tip="Trainer, Mute me, Mix, Progress, take and input" {@attach menuButton(app.contextMenu, 'More', (m) => m.dockMoreItems(app, () => more?.querySelector('button') ?? null))}>More</Tile>
      {#if mixed || app.trainer}<span class="dot" title="Something in it is on"></span>{/if}
    </span>
  {:else if !recording}
    <Tile icon={SpeakerSlash} on={app.myPartMuted} onclick={() => app.toggleMyPart()} tip="Mute me" keys={keyLabel(app, 'myPart')} aria-label="Mute me, play along">Mute me</Tile>
  {/if}
</div>
{#if leave}<TrainerChip {app} asking={false} onpress={() => leave((opener) => (app.dockPop = { kind: 'trainer', opener }))} />{/if}
{#if !tracks}<div class="tiles apart">
  {#if !recording}
    {#if app.mixer.length}
      <Tile icon={Faders} {...opens('mix')} on={app.panel === 'mix' || mixed} tip="Mix" keys={keyLabel(app, 'toggleMixer')}>Mix</Tile>
    {/if}
    <Tile icon={ChartLineUp} {...opens('progress')} on={app.panel === 'progress'} tip="Progress" keys={keyLabel(app, 'stats')} aria-label="Progress, practice stats"
      >Progress</Tile
    >
  {/if}
</div>{/if}
{#if leave}<Tile icon={CornersOut} onclick={() => leave(() => app.togglePracticeMode())} tip="Focus" aria-label="Focus, practice mode">Focus</Tile>{/if}
{#if app.rec}
  <div class="tiles extra" class:apart={!recording && !tracks}><RecordButton {app} rec={app.rec} running={recording} big={tracks} /></div>
{:else if tracks}
  <p class="tiles extra cannot">This browser can’t record here.</p>
{/if}

<style>
  .tiles {
    display: flex;
    flex: none;
    gap: inherit;
  }
  .apart {
    margin-left: var(--apart);
  }
  .more {
    position: relative;
  }
  /* The trainer runs, or a track is muted: what a closed menu can't say otherwise. */
  .dot {
    position: absolute;
    top: 9px;
    left: calc(50% + 15px);
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--ink);
    pointer-events: none;
  }
  .cannot {
    margin: 0;
    color: var(--dim);
    font-size: 13px;
  }
</style>
