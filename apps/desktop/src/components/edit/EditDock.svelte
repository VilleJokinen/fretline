<!-- The right half of the dock in Edit: where the caret is and what typing does there, then what is on while you write. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { caretWords } from '../../editor/caretWords.ts';
  import { editRow } from '../../editor/help.ts';
  import { keyLabel } from '../../shortcuts/shortcuts.ts';
  import ClockCounterClockwise from '../../ui/icons/ClockCounterClockwise.svelte';
  import HandTap from '../../ui/icons/HandTap.svelte';
  import Metronome from '../../ui/icons/Metronome.svelte';
  import PianoKeys from '../../ui/icons/PianoKeys.svelte';
  import SidebarSimple from '../../ui/icons/SidebarSimple.svelte';
  import UserSound from '../../ui/icons/UserSound.svelte';
  import Tile from '../../ui/Tile.svelte';
  import Tooltip from '../../ui/Tooltip.svelte';
  import { panelButton } from '../panelButton.ts';

  let { app }: { app: App } = $props();

  const info = $derived(app.editInfo);
  const at = $derived(app.selectionLabel ?? (info ? caretWords(info, app.editSong?.tracks[app.editTrack]?.tuning) : ''));
  const typing = $derived(`typing ${app.editInsert ? 'inserts' : 'replaces'} notes`);
  const mode = editRow({ kind: 'insertMode' });
  const details = editRow({ kind: 'inspector' });
  // The editor's keys go on working after a press.
  const keep = (e: MouseEvent) => e.preventDefault();
</script>

<Tooltip text={app.editInsert ? 'Let typing replace notes' : 'Let typing insert notes'} keys={mode.keys}>
  <button class="ghost at-caret" onmousedown={keep} onclick={() => app.runEdit({ kind: 'insertMode' })}><b>{at}</b><span>{typing}</span></button>
</Tooltip>
<div class="tiles">
  <Tile icon={HandTap} on={app.settings.practice.countIn} onmousedown={keep} onclick={() => app.toggleCountIn()} tip="Count-in" keys={keyLabel(app, 'countIn')}>Count-in</Tile>
  <Tile icon={Metronome} on={app.settings.practice.metronome} onmousedown={keep} onclick={() => app.toggleMetronome()} tip="Click" keys={keyLabel(app, 'metronome')} aria-label="Click, metronome">Click</Tile>
  <Tile icon={UserSound} on={app.editOnlyTrack} onmousedown={keep} onclick={() => app.setEditOnlyTrack(!app.editOnlyTrack)} tip="Hear only the track you edit">Solo track</Tile>
  <Tile icon={PianoKeys} on={app.settings.display.fretboard} onmousedown={keep} onclick={() => app.run('fretboard')} tip="Fretboard" keys={keyLabel(app, 'fretboard')}>Fretboard</Tile>
</div>
<div class="tiles apart">
  <Tile icon={ClockCounterClockwise} onmousedown={keep} onclick={() => void app.openHistory()} disabled={!app.canShowHistory} tip="History" keys={keyLabel(app, 'history')}>History</Tile>
  <Tile class="details" icon={SidebarSimple} {...panelButton(app, 'details')} on={app.panel === 'details'} aria-pressed={app.panel === 'details'} onmousedown={keep} tip="Details" keys={details.keys}>{details.word}</Tile>
</div>

<style>
  .at-caret {
    display: flex;
    flex: 0 1 auto;
    flex-direction: column;
    align-items: flex-end;
    justify-content: center;
    min-width: 0;
    height: var(--tile-high);
    margin-right: 4px;
    padding: 0 8px;
    border-radius: 12px;
    line-height: 1.3;
    white-space: nowrap;
  }
  .at-caret > * {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  b {
    color: var(--ink);
    font-size: 14px;
  }
  span {
    font-size: 12.5px;
    font-weight: 500;
  }
  /* "High E string, empty" fits. */
  @media (max-width: 1179px) {
    .at-caret {
      margin-right: 0;
      padding: 0 4px;
    }
    b {
      font-size: 13.5px;
    }
  }
  .tiles {
    display: flex;
    flex: none;
    gap: inherit;
  }
  .apart {
    margin-left: var(--apart);
  }
  /* The panel is on the right. */
  .tiles :global(.details .icon) {
    transform: scaleX(-1);
  }
</style>
