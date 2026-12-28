<!--
  What is on while you play, the side panels, and Record. While a take is recorded only what matters then is left
  (docs/design/img/states.webp); the keys of the others work as always.
-->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { keyLabel } from '../../shortcuts/shortcuts.ts';
  import ChartLineUp from '../../ui/icons/ChartLineUp.svelte';
  import HandTap from '../../ui/icons/HandTap.svelte';
  import Faders from '../../ui/icons/Faders.svelte';
  import Metronome from '../../ui/icons/Metronome.svelte';
  import SpeakerSlash from '../../ui/icons/SpeakerSlash.svelte';
  import Tile from '../../ui/Tile.svelte';
  import { panelButton } from '../panelButton.ts';
  import RecordButton from './RecordButton.svelte';

  let { app, recording }: { app: App; recording: boolean } = $props();

  // Something other than plain playback is going on: the closed Mix says so.
  const mixed = $derived(app.myPartMuted || app.mixer.some((t) => t.mute || t.solo));
</script>

<div class="tiles extra">
  <Tile icon={HandTap} on={app.settings.practice.countIn} onclick={() => app.toggleCountIn()} tip="Count-in" keys={keyLabel(app, 'countIn')}>Count-in</Tile>
  <Tile icon={Metronome} on={app.settings.practice.metronome} onclick={() => app.toggleMetronome()} tip="Click" keys={keyLabel(app, 'metronome')} aria-label="Click, metronome">Click</Tile>
  {#if !recording}
    <Tile icon={SpeakerSlash} on={app.myPartMuted} onclick={() => app.toggleMyPart()} tip="Mute me" keys={keyLabel(app, 'myPart')} aria-label="Mute me, play along">Mute me</Tile>
  {/if}
</div>
<div class="tiles apart" class:hidden={app.practiceMode}>
  {#if !recording}
    {#if app.mixer.length}
      <Tile icon={Faders} {...panelButton(app, 'mix')} on={app.panel === 'mix' || mixed} tip="Mix" keys={keyLabel(app, 'toggleMixer')}>Mix</Tile>
    {/if}
    <Tile icon={ChartLineUp} {...panelButton(app, 'progress')} on={app.panel === 'progress'} tip="Progress" keys={keyLabel(app, 'stats')} aria-label="Progress, practice stats"
      >Progress</Tile
    >
  {/if}
</div>
{#if app.rec && (recording || !app.practiceMode)}
  <div class="tiles extra" class:apart={!recording}><RecordButton {app} rec={app.rec} running={recording} /></div>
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
  .hidden {
    display: none;
  }
  /* On a phone they are in its menu. */
  :global(.app.phone) .tiles {
    display: contents;
  }
  :global(.app.phone) .tiles.extra,
  :global(.app.phone) .tiles :global(.tile) {
    display: none;
  }
</style>
