<!-- The left end of a lane: what it is, Mute, Solo, how loud, and the ring of the track the next take goes on. The rest is behind ⋯. -->
<script lang="ts">
  import type { Clip } from '../../backing/clips.ts';
  import { trackMenu } from '../../menus/recording.ts';
  import { contextMenu } from '../../menus/trigger.ts';
  import { partKind } from '../../player/parts.ts';
  import { takeFacts, takeTitle } from '../../recording/takeText.ts';
  import { keyLabel, type Action } from '../../shortcuts/shortcuts.ts';
  import Bass from '../../ui/icons/Bass.svelte';
  import CaretDown from '../../ui/icons/CaretDown.svelte';
  import DotsThree from '../../ui/icons/DotsThree.svelte';
  import Drums from '../../ui/icons/Drums.svelte';
  import Guitar from '../../ui/icons/Guitar.svelte';
  import PianoKeys from '../../ui/icons/PianoKeys.svelte';
  import SpeakerHigh from '../../ui/icons/SpeakerHigh.svelte';
  import Tooltip from '../../ui/Tooltip.svelte';
  import LanePop from './LanePop.svelte';
  import type { Lane, TracksView } from './tracks.svelte.ts';

  let { view, lane }: { view: TracksView; lane: Lane } = $props();
  const app = $derived(view.app);
  const backing = $derived(view.backing);
  const rec = $derived(app.rec);

  const ICONS = { guitar: Guitar, bass: Bass, drums: Drums, keys: PianoKeys };
  let more = $state<HTMLButtonElement>();
  let open = $state(false);
  const key = (what: 'solo' | 'mute', i: number) => (i < 8 ? keyLabel(app, `${what}${i + 1}` as Action) : undefined);

  // Right-click on a track: the menu it has in the mix (docs/23).
  const menu = $derived({
    state: app.contextMenu,
    label: lane.kind === 'clip' ? lane.clip.name : lane.track.name,
    items: () => {
      if (lane.kind !== 'track') return null;
      const i = lane.track.index;
      return () => {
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
          toggleMine: () => app.updateTrack(i, { mine: !t.mine }),
          toggleShown: () => app.updateTrack(i, { shown: !t.shown }),
          setTone: (tone) => void app.setTone(i, tone),
          centrePan: () => app.updateTrack(i, { pan: 0 }),
          openTrackSetup: app.settings.display.tabEditor ? () => void app.openSongWindow('tracks') : undefined,
          setupBlocker: app.whyNotEdit(),
        });
      };
    },
  });
</script>

{#snippet sound(
  name: string,
  at: { mute: boolean; solo: boolean; volume: number },
  set: { mute: () => void; solo: () => void; volume: (v: number) => void },
  keys: { mute?: string; solo?: string },
)}
  <div class="row">
    <Tooltip text="Mute" keys={keys.mute}>
      <button class="ms" class:on={at.mute} aria-pressed={at.mute} aria-label="Mute {name}" onclick={set.mute}>Mute</button>
    </Tooltip>
    <Tooltip text="Solo" keys={keys.solo}>
      <button class="ms" class:on={at.solo} aria-pressed={at.solo} aria-label="Solo {name}" onclick={set.solo}>Solo</button>
    </Tooltip>
    <input
      type="range"
      min="0"
      max="1.5"
      step="0.01"
      value={at.volume}
      aria-label="{name} volume"
      aria-valuetext="{Math.round(at.volume * 100)} %"
      title="{Math.round(at.volume * 100)} %"
      oninput={(e) => set.volume(e.currentTarget.valueAsNumber)}
      ondblclick={() => set.volume(1)}
    />
    <button class="ghost more" bind:this={more} aria-label="More for {name}" aria-haspopup="dialog" aria-expanded={open} onclick={() => (open = !open)}><DotsThree size={17} /></button>
  </div>
{/snippet}

{#snippet clipHead(c: Clip)}
  <div class="title">
    <SpeakerHigh size={21} /><button class="ghost name" onclick={() => view.selectClip(c.id)} title={c.name}>{c.name}</button>
  </div>
  {@render sound(
    c.name,
    c,
    { mute: () => backing.update(c.id, { mute: !c.mute }), solo: () => backing.update(c.id, { solo: !c.solo }), volume: (volume) => backing.update(c.id, { volume }) },
    {},
  )}
  {#if c.id in backing.loading}<div class="loading" style:width="{(backing.loading[c.id] ?? 0) * 100}%"></div>{/if}
{/snippet}

<div class="head of-{lane.kind}" style:height="{lane.h}px" use:contextMenu={lane.kind === 'take' ? view.takeMenu(lane.track.index, lane.take) : menu}>
  {#if lane.kind === 'track'}
    {@const t = lane.track}
    {@const Icon = ICONS[partKind(t, app.editSong ?? app.songData)]}
    <div class="title">
      <Icon size={21} /><span class="name" title={t.name}>{t.name}</span>
      {#if rec?.recordable.includes(t.index)}
        <Tooltip text="Record onto this track">
          <button
            class="ghost arm"
            class:armed={rec.armed === t.index}
            class:busy={view.recBusy}
            aria-pressed={rec.armed === t.index}
            disabled={view.recBusy}
            aria-label="Arm {t.name} for recording"
            onclick={() => (rec.armed = t.index)}><span></span></button
          >
        </Tooltip>
      {/if}
    </div>
    {@render sound(
      t.name,
      t,
      { mute: () => app.toggleMute(t.index), solo: () => app.toggleSolo(t.index), volume: (volume) => app.updateTrack(t.index, { volume }) },
      { mute: key('mute', t.index), solo: key('solo', t.index) },
    )}
  {:else if lane.kind === 'take'}
    {@const tk = lane.take}
    <!-- The block in the lane is the same button for the keyboard. -->
    <button class="ghost take-name" tabindex="-1" aria-hidden="true" onclick={() => view.selectTake(lane.track.index, tk.id)}>
      <b>{takeTitle(app, tk)}</b><span>{takeFacts(tk)}</span>
    </button>
  {:else if lane.kind === 'more'}
    <button class="ghost others" aria-expanded={!lane.hidden} onclick={() => view.toggleTakes(lane.track.index)}>
      <CaretDown size={11} />{lane.hidden ? `${lane.hidden} more take${lane.hidden === 1 ? '' : 's'}` : 'Fewer takes'}<span class="sr-only">{' '}of {lane.track.name}</span>
    </button>
  {:else}
    {@render clipHead(lane.clip)}
  {/if}
</div>
{#if open && (lane.kind === 'track' || lane.kind === 'clip')}<LanePop {view} {lane} opener={more} onclose={() => (open = false)} />{/if}

<style>
  .head {
    position: relative;
    padding: 11px 14px 0;
    border-top: 1px solid var(--line);
  }
  .head:first-child {
    border-top-color: transparent;
  }
  .title {
    display: flex;
    align-items: center;
    gap: 9px;
    height: 26px;
  }
  .name {
    flex: 1;
    min-width: 0;
    padding: 0;
    color: var(--ink);
    font-size: 15px;
    font-weight: 700;
    line-height: 1.35;
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  button.name:hover:not(:disabled) {
    background: none;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 9px;
  }
  .ms {
    flex: none;
    height: 28px;
    padding: 0 9px;
    border-radius: 7px;
    font-size: 13px;
  }
  .row input {
    flex: 1;
    min-width: 0;
    margin: 0;
  }
  .more {
    display: grid;
    flex: none;
    place-items: center;
    width: 26px;
    height: 28px;
    padding: 0;
    border-radius: 7px;
    color: var(--dim);
  }
  .arm {
    display: grid;
    flex: none;
    place-items: center;
    width: 26px;
    height: 26px;
    padding: 0;
    border: 2px solid currentColor;
    border-radius: 50%;
    color: var(--faint);
  }
  .arm span {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: currentColor;
  }
  .arm.armed {
    color: var(--record);
  }
  /* While a take is recorded only Stop is red. */
  .arm.armed.busy {
    color: var(--ink);
  }
  .arm.armed:disabled {
    opacity: 1;
  }
  .head.of-take {
    padding: 0;
  }
  @media (pointer: coarse) {
    .head {
      padding-top: 5px;
    }
    .title {
      height: 44px;
    }
    .row {
      margin-top: 4px;
    }
    /* The ring stays as it is; around it there is room for a finger. */
    .arm {
      width: 44px;
      min-height: 44px;
      margin-right: -9px;
      border: 9px solid transparent;
      background-clip: padding-box;
      box-shadow: inset 0 0 0 2px currentColor;
    }
  }
  .take-name {
    display: block;
    width: 100%;
    height: 100%;
    padding: 0 14px 0 44px;
    border-radius: 0;
    color: var(--dim);
    font-size: 13px;
    line-height: 1.4;
    text-align: left;
  }
  .take-name > * {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .take-name b {
    color: var(--ink);
    font-size: 14px;
  }
  .head.of-more {
    display: block;
    width: auto;
    padding: 4px 14px 0 34px;
    border-radius: 0;
  }
  .others {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    height: 28px;
    padding: 0 10px;
    border-radius: 7px;
    color: var(--dim);
    font-size: 13px;
  }
  .others[aria-expanded='true'] :global(.icon) {
    transform: rotate(180deg);
  }
  .loading {
    position: absolute;
    left: 0;
    bottom: 0;
    height: 2px;
    background: var(--ink);
  }
</style>
