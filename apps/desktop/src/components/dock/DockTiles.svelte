<!--
  What is on while you play, the side panels, and Record. While a take is recorded only what matters then is left
  (docs/design/img/states.webp); the keys of the others work as always.
-->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { keyLabel } from '../../shortcuts/shortcuts.ts';
  import ChartLineUp from '../../ui/icons/ChartLineUp.svelte';
  import HandTap from '../../ui/icons/HandTap.svelte';
  import Metronome from '../../ui/icons/Metronome.svelte';
  import SpeakerSlash from '../../ui/icons/SpeakerSlash.svelte';
  import Tile from '../../ui/Tile.svelte';
  import Tracks from '../Tracks.svelte';
  import RecordButton from './RecordButton.svelte';

  let { app, recording }: { app: App; recording: boolean } = $props();
</script>

<div class="tiles extra">
  <Tile icon={HandTap} on={app.settings.practice.countIn} onclick={() => app.toggleCountIn()} tip="Count-in" keys={keyLabel(app, 'countIn')}>Count-in</Tile>
  <Tile icon={Metronome} on={app.settings.practice.metronome} onclick={() => app.toggleMetronome()} tip="Click" keys={keyLabel(app, 'metronome')} aria-label="Click, metronome">Click</Tile>
  {#if !recording}
    <Tile icon={SpeakerSlash} on={app.myPartMuted} onclick={() => app.toggleMyPart()} tip="Mute me" keys={keyLabel(app, 'myPart')} aria-label="Mute me, play along">Mute me</Tile>
  {/if}
</div>
<div class="tiles apart" class:hidden={app.practiceMode}>
  <Tracks {app} hidden={recording} />
  {#if !recording}
    <Tile
      icon={ChartLineUp}
      on={app.statsOpen}
      onclick={() => (app.statsOpen = !app.statsOpen)}
      data-stats-button
      onkeydown={(e) => {
        if (e.key !== 'Escape' || !app.statsOpen) return;
        e.preventDefault();
        e.stopPropagation();
        app.statsOpen = false;
      }}
      tip="Progress" keys={keyLabel(app, 'stats')}
      aria-label="Progress, practice stats">Progress</Tile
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
  /* The Mix button is in the phone's menu; its sheet still lives here. */
  :global(.app.phone) .tiles {
    display: contents;
  }
  :global(.app.phone) .tiles.extra,
  :global(.app.phone) .tiles :global(.tile) {
    display: none;
  }
</style>
