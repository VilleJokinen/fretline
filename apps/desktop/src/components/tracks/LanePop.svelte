<!-- Behind ⋯ in a lane's head: what is changed less often than mute, solo and volume. -->
<script lang="ts">
  import type { InstrumentName } from '@fretline/song-core';
  import { TONE_GROUPS, toneLabel, toneOfProgram } from '../../player/tones.ts';
  import Button from '../../ui/Button.svelte';
  import Popup from '../../ui/Popup.svelte';
  import Select from '../../ui/Select.svelte';
  import Slider from '../../ui/Slider.svelte';
  import type { Lane, TracksView } from './tracks.svelte.ts';

  let { view, lane, opener, onclose }: { view: TracksView; lane: Extract<Lane, { kind: 'track' | 'clip' }>; opener?: HTMLElement; onclose: () => void } = $props();
  const app = $derived(view.app);
  const name = $derived(lane.kind === 'clip' ? lane.clip.name : lane.track.name);
  const at = $derived(lane.kind === 'clip' ? lane.clip.pan : lane.track.pan);
  function setPan(pan: number) {
    if (lane.kind === 'clip') view.backing.update(lane.clip.id, { pan });
    else app.updateTrack(lane.track.index, { pan });
  }
  const pan = (p: number) => (Math.abs(p) < 0.025 ? 'C' : `${p < 0 ? 'L' : 'R'}${Math.round(Math.abs(p) * 100)}`);
  const panSaid = (p: number) => (Math.abs(p) < 0.025 ? 'centre' : `${Math.round(Math.abs(p) * 100)} % ${p < 0 ? 'left' : 'right'}`);
  // The desktop keeps files in the library folder; the browser build (no file picker of its own) in IndexedDB.
  const storedIn = $derived(
    !app.current ? '' : view.backing.backend.pickFile ? `${app.current.source === 'shared' ? 'shared' : 'library'}/${app.current.id}/backing` : 'this browser',
  );
</script>

<Popup title={name} {opener} width={300} {onclose}>
  {#if lane.kind === 'track'}
    {@const t = lane.track}
    {#if app.rec}
      <div class="line">
        <Button
          size="small"
          on={!lane.take}
          disabled={!lane.take || view.recBusy}
          title={lane.take ? 'Play the synth (the tab) instead of the take' : 'The synth plays this track'}
          onclick={() => view.chooseTake(t.index, null)}>Use the synth part</Button
        >
      </div>
    {/if}
    <div class="line">
      <span class="word" aria-hidden="true">Sound</span>
      {#if t.isPercussion}
        <span>Drum kit</span>
      {:else}
        {@const preset = toneOfProgram(t.program)}
        <Select aria-label="{t.name} sound" bind:value={() => preset ?? 'original', (v) => void (v !== 'original' && app.setTone(t.index, v as InstrumentName))}>
          {#if !preset}<option value="original">{toneLabel(t.program)}</option>{/if}
          {#each TONE_GROUPS as g (g.label)}
            <optgroup label={g.label}>
              {#each g.tones as tone (tone.name)}<option value={tone.name}>{tone.label}</option>{/each}
            </optgroup>
          {/each}
        </Select>
      {/if}
    </div>
  {/if}
  <div class="line pan">
    <span class="word" aria-hidden="true">Pan</span>
    <Slider label="{name} pan" value={at} min={-1} max={1} step={0.05} normal={0} mid text={pan} said={panSaid} onchange={setPan} />
  </div>
  {#if lane.kind === 'clip'}
    {#if storedIn}<p>Stored in {storedIn}</p>{/if}
  {:else if app.settings.display.tabEditor}
    {@const why = app.whyNotEdit()}
    <div class="line"><Button size="small" disabled={!!why} title={why} onclick={() => (onclose(), void app.openSongWindow('tracks'))}>Tracks and tuning</Button></div>
  {/if}
</Popup>

<style>
  .line {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 36px;
  }
  .line + .line {
    margin-top: 6px;
  }
  .word {
    width: 52px;
    color: var(--dim);
  }
  .line > :global(:is(.slider, .field)) {
    flex: 1;
  }
  p {
    margin: 8px 0 0;
    color: var(--dim);
    font-size: 13px;
    overflow-wrap: anywhere;
  }
</style>
