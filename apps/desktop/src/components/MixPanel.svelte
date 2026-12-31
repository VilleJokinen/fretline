<!-- The mix: what you hear of each track, how loud, and for the open one also its sound, pan and reverb. -->
<script lang="ts">
  import type { InstrumentName } from '@fretline/song-core';
  import type { App, MixerTrack } from '../app.svelte.ts';
  import { contextMenu } from '../menus/trigger.ts';
  import { trackMenu } from '../menus/recording.ts';
  import { partKind } from '../player/parts.ts';
  import { TONE_GROUPS, toneLabel, toneOfProgram } from '../player/tones.ts';
  import { takeTitle } from '../recording/takeText.ts';
  import { keyLabel, type Action } from '../shortcuts/shortcuts.ts';
  import Button from '../ui/Button.svelte';
  import Bass from '../ui/icons/Bass.svelte';
  import CaretDown from '../ui/icons/CaretDown.svelte';
  import Drums from '../ui/icons/Drums.svelte';
  import Guitar from '../ui/icons/Guitar.svelte';
  import PianoKeys from '../ui/icons/PianoKeys.svelte';
  import Star from '../ui/icons/Star.svelte';
  import Select from '../ui/Select.svelte';
  import Slider from '../ui/Slider.svelte';
  import Switch from '../ui/Switch.svelte';
  import Tooltip from '../ui/Tooltip.svelte';

  let { app }: { app: App } = $props();

  const ICONS = { guitar: Guitar, bass: Bass, drums: Drums, keys: PianoKeys };
  const id = $props.id();

  /** The row that was pressed: null for none. Until then your own part is open. */
  let pressed = $state<number | null | undefined>();
  const songId = $derived(app.current?.id);
  $effect(() => {
    void songId;
    pressed = undefined;
  });
  const openRow = $derived(pressed === undefined ? Math.max(0, app.mixer.findIndex((t) => t.mine)) : pressed);

  /** The open row stays the one it is, also when it stops being your part. */
  function toggleMine(i: number) {
    if (pressed === undefined) pressed = openRow;
    app.updateTrack(i, { mine: !app.mixer[i]!.mine });
  }

  /** "Take 3", "Joni, take 3" when a take plays instead of the synth. */
  function takeOf(t: MixerTrack): string | null {
    const take = app.rec?.replaced.has(t.index) ? app.rec.activeOf(t.index) : null;
    return take ? takeTitle(app, take) : null;
  }
  const silent = (t: MixerTrack) => app.myPartMuted && t.mine;

  const number = (v: number) => String(Math.round(v * 100));
  const pan = (p: number) => (Math.abs(p) < 0.025 ? 'C' : `${p < 0 ? 'L' : 'R'}${Math.round(Math.abs(p) * 100)}`);
  const panSaid = (p: number) => (Math.abs(p) < 0.025 ? 'centre' : `${Math.round(Math.abs(p) * 100)} % ${p < 0 ? 'left' : 'right'}`);
  const EXPORT_ONLY = 'You hear this in an export. While you play, synth tracks share the song’s reverb.';
  const reverb = $derived(app.reverbAmount);
  const key = (what: 'solo' | 'mute', i: number) => (i < 8 ? keyLabel(app, `${what}${i + 1}` as Action) : undefined);

  // Right-click menu (docs/23): the same commands as the row's buttons.
  const rowMenu = (i: number) => ({
    state: app.contextMenu,
    label: app.mixer[i]?.name ?? 'Track',
    items: () => () => {
      const t = app.mixer[i];
      if (!t) return [];
      return trackMenu({
        index: i,
        name: t.name,
        mute: t.mute,
        solo: t.solo,
        mine: t.mine,
        shown: t.shown,
        isPercussion: t.isPercussion,
        program: t.program,
        pan: t.pan,
        soloKey: key('solo', i),
        muteKey: key('mute', i),
        toggleSolo: () => app.toggleSolo(i),
        toggleMute: () => app.toggleMute(i),
        toggleMine: () => toggleMine(i),
        toggleShown: () => app.updateTrack(i, { shown: !t.shown }),
        setTone: (tone) => void app.setTone(i, tone),
        centrePan: () => app.updateTrack(i, { pan: 0 }),
        openTrackSetup: app.settings.display.tabEditor ? () => void app.openSongWindow('tracks') : undefined,
        setupBlocker: app.whyNotEdit(),
      });
    },
  });
</script>

<ul class="mixer">
  {#each app.mixer as t, i (t.index)}
    {@const Icon = ICONS[partKind(t, app.editSong ?? app.songData)]}
    {@const open = openRow === i}
    {@const take = takeOf(t)}
    <li class="trk" class:open use:contextMenu={rowMenu(i)}>
      <div class="r">
        <button class="ghost name" aria-expanded={open} aria-controls="{id}-{i}" onclick={() => (pressed = open ? null : i)}>
          <Icon size={20} /><span class="label" title={t.name}>{t.name}</span>
          {#if !open}<span class="hear">{silent(t) ? 'Mute me is on' : (take ?? 'Synth')}</span><CaretDown size={10} />{/if}
        </button>
        {#if open}
          <button class="ghost mine" aria-pressed={t.mine} aria-label="You play {t.name}" onclick={() => toggleMine(i)}
            ><Star size={14} on={t.mine} /><span>You play this</span></button
          >
        {/if}
      </div>
      <div class="r">
        <Tooltip text="Mute" keys={key('mute', i)}>
          <button class="small" class:on={t.mute} aria-pressed={t.mute} aria-label="Mute {t.name}" onclick={() => app.toggleMute(i)}>Mute</button>
        </Tooltip>
        <Tooltip text="Solo" keys={key('solo', i)}>
          <button class="small" class:on={t.solo} aria-pressed={t.solo} aria-label="Solo {t.name}" onclick={() => app.toggleSolo(i)}>Solo</button>
        </Tooltip>
        <Slider label="{t.name} volume" value={t.volume} max={1.5} step={0.05} normal={1} text={number} onchange={(volume) => app.updateTrack(i, { volume })} />
      </div>
      {#if open}
        <div class="more" id="{id}-{i}">
          {#if silent(t) || take}<p class="hear">{silent(t) ? 'Silent while Mute me is on' : `You hear ${take}`}</p>{/if}
          <div class="r">
            <span class="lb" aria-hidden="true">Sound</span>
            {#if t.isPercussion}
              <span class="kit">Drum kit</span>
            {:else}
              {@const preset = toneOfProgram(t.program)}
              <Select
                aria-label="{t.name} sound"
                bind:value={() => preset ?? 'original', (v) => void (v !== 'original' && app.setTone(i, v as InstrumentName))}
              >
                {#if !preset}<option value="original">{toneLabel(t.program)}</option>{/if}
                {#each TONE_GROUPS as g (g.label)}
                  <optgroup label={g.label}>
                    {#each g.tones as tone (tone.name)}<option value={tone.name}>{tone.label}</option>{/each}
                  </optgroup>
                {/each}
              </Select>
            {/if}
          </div>
          <div class="r">
            <span class="lb" aria-hidden="true">Pan</span>
            <Slider label="{t.name} pan" value={t.pan} min={-1} max={1} step={0.05} normal={0} mid text={pan} said={panSaid} onchange={(p) => app.updateTrack(i, { pan: p })} />
          </div>
          <div class="r">
            <span class="lb" aria-hidden="true">Reverb</span>
            <Slider label="{t.name} reverb" value={t.reverb} max={1} step={0.05} text={number} title={app.trackReverbWorks(t.index) ? undefined : EXPORT_ONLY} onchange={(r) => app.updateTrack(i, { reverb: r })} />
          </div>
          <Switch checked={t.shown} aria-label="Show {t.name} in the tab" onchange={(shown) => app.updateTrack(i, { shown })}><span class="lb">Show in the tab</span></Switch>
        </div>
      {/if}
    </li>
  {/each}
</ul>
<div class="song">
  <div class="r">
    <span class="lb" aria-hidden="true">Song reverb</span>
    <Slider label="Song reverb" value={reverb} max={1} step={0.05} text={number} onchange={(v) => app.setSongReverb(v)} />
  </div>
  {#if app.songReverb !== null}
    <Button kind="plain" size="small" class="default" aria-label="Use the default reverb, {number(app.settings.audio.reverb)}" onclick={() => app.setSongReverb(null)}>Use default</Button>
  {/if}
  <p>Saved with the song.{#if app.current?.source === 'shared'}{' '}Your bandmates keep their own mix.{/if}</p>
</div>

<style>
  .mixer {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .trk {
    margin-bottom: 8px;
    padding: 10px 12px;
    border-radius: 12px;
  }
  .open {
    --under: var(--key);
    padding: 12px;
    background: var(--key);
  }
  /* On a second line what has no room beside the rest, when the text is much larger. */
  .r {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .r + .r,
  .r + .more,
  .more > :global(* + *) {
    margin-top: 11px;
  }
  .r > :global(.slider) {
    flex: 1 1 8em;
    gap: 8px;
  }
  .r :global(.slider .number) {
    width: 2.62em;
    min-width: 2.62em;
    font-size: 13px;
    text-align: right;
  }
  .r > :global(.field) {
    flex: 1 1 8em;
    min-width: 0;
  }
  .r :global(select) {
    height: 34px;
    background-color: var(--page);
  }
  .name {
    display: flex;
    flex: 1 1 6em;
    align-items: center;
    gap: 9px;
    min-width: 0;
    /* The whole head is the button; its text stands where the row's does. */
    margin: -5px -7px;
    padding: 4px 6px;
    font-size: 15px;
    line-height: 20px;
  }
  .name:hover:not(:disabled) {
    background: none;
  }
  .name :global(.icon) {
    flex: none;
  }
  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    color: var(--ink);
    font-weight: 700;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name :global(.icon:first-child) {
    color: var(--ink);
  }
  .hear {
    margin: 0;
    color: var(--dim);
    font-size: 12.5px;
  }
  .name .hear {
    max-width: 55%;
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name :global(.icon:last-child) {
    margin-left: -4px;
  }
  .mine {
    display: flex;
    flex: none;
    align-items: center;
    gap: 5px;
    margin: -5px -7px -5px 0;
    padding: 4px 6px;
    font-size: 12.5px;
    font-weight: 600;
  }
  .mine:hover:not(:disabled) {
    background: var(--key2);
  }
  .small {
    height: 30px;
    padding: 0 9px;
    border-radius: 8px;
    font-size: 13px;
  }
  .open .small {
    background: var(--page);
  }
  .open .small:hover {
    background: var(--key2);
  }
  .small.on,
  .open .small.on {
    background: var(--ink);
    color: var(--on-ink);
  }
  .lb {
    flex: none;
    width: 4em;
    color: var(--dim);
    font-size: 13px;
  }
  .more :global(label .lb) {
    width: auto;
  }
  .kit {
    font-size: 14px;
  }
  .song {
    margin: 10px 12px 0;
    padding-top: 14px;
    border-top: 1px solid var(--line);
  }
  .song .lb {
    width: 7.1em;
  }
  .song > :global(.default) {
    display: flex;
    margin: 6px -9px 0 auto;
  }
  .song p {
    margin: 12px 0 0;
    color: var(--dim);
    font-size: 13px;
  }
</style>
