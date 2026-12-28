<!--
  The dock: the section map, then one row of controls (docs/38-design.md#the-window). On the left play and where the song
  is, in the middle loop, speed and trainer, on the right what is on while you play, the panels and Record. In Edit
  the right side is the editor's (edit/EditDock.svelte), but not while a take is recorded. In Tracks the ruler is the map, and what isn't about recording is behind More. The parts are in dock/. A phone keeps play, back to the start, loop and speed; the rest is in its menu (PhoneMenu).
-->
<script lang="ts">
  import { tick } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { focusAfterDialog } from '../platform/focus.ts';
  import { keyLabel } from '../shortcuts/shortcuts.ts';
  import { trackInText } from './dock/clock.ts';
  import DockTiles from './dock/DockTiles.svelte';
  import LoopChip from './dock/LoopChip.svelte';
  import PlayCluster from './dock/PlayCluster.svelte';
  import SpeedChip from './dock/SpeedChip.svelte';
  import TrainerChip from './dock/TrainerChip.svelte';
  import Lazy from './Lazy.svelte';
  import { editDock } from './onDemand.ts';
  import SectionBar from './SectionBar.svelte';

  let { app }: { app: App } = $props();

  /** A take is being recorded, and this is the screen that says so. */
  const recording = $derived(!!app.rec && app.rec.status !== 'idle');
  const says = $derived.by(() => {
    const rec = app.rec;
    return recording && rec?.status === 'recording' ? `Recording ${trackInText(app.mixer[rec.armed]?.name ?? 'a take')}` : null;
  });
  /** A finished pass waits for its grade. */
  const waiting = $derived(!!app.loop?.enabled && app.recordsStats && app.settings.practice.grading && app.awaitingGrade);
  // Focus has its own, larger question, and a phone has it in its menu.
  const asking = $derived(waiting && !recording && !app.practiceMode && !app.smallScreen);

  const writing = $derived(app.editing && !recording);
  // Focus shows the tab, also from Tracks.
  const tracks = $derived(app.mode === 'tracks' && !app.practiceMode);

  // Recording takes buttons away. If the one with the focus is among them, the keys go to the score.
  let row = $state<HTMLElement>();
  let had = false;
  $effect.pre(() => {
    void recording;
    had = !!row?.contains(document.activeElement);
  });
  $effect(() => {
    void recording;
    if (had) void tick().then(focusAfterDialog);
  });
</script>

<footer class="transport" aria-label="Transport">
  <!-- Tracks has the parts on its ruler. -->
  {#if !tracks}<SectionBar {app} />{/if}
  <div class="row" class:recording class:writing class:tracks class:far={(app.timeline?.bars.length ?? 0) > 99} bind:this={row}>
    <PlayCluster {app} {says} />
    <div class="loop-part"><LoopChip {app} {asking} waits={recording} /></div>
    <SpeedChip {app} />
    <div class="break"></div>
    {#if !recording && (!(writing || tracks) || asking)}<div class="trainer-part"><TrainerChip {app} {asking} /></div>{/if}
    <div class="end">
      <Lazy when={writing} soon load={editDock} props={{ app }} />
      {#if !writing}<DockTiles {app} {recording} {tracks} />{/if}
    </div>
    {#if app.practiceMode}
      <button class="ghost" aria-label="Exit Focus" onclick={() => app.togglePracticeMode()}>
        Exit <kbd>{keyLabel(app, 'practiceMode')}</kbd>
      </button>
    {/if}
  </div>
  <!-- The question once, for who can't see it. -->
  <span class="sr-only" aria-live="polite">{waiting ? `How was pass ${app.passCount}? Again or good?` : ''}</span>
</footer>

<style>
  /* The map has 10 px around it, for the playhead, the frame and bandmates that stand out of it. */
  .transport {
    padding: 10px 10px 0;
  }
  .row {
    --tile: 66px;
    --tile-high: 58px;
    --apart: 16px;
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 86px;
    padding: 0 4px 0 2px;
  }
  .end {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
  }
  /* Three groups, with the same room between them. */
  .loop-part,
  .end {
    margin-left: auto;
  }
  .loop-part {
    flex: none;
    margin-right: 4px;
  }
  .trainer-part {
    flex: none;
    margin-left: 4px;
  }
  .break {
    display: none;
  }
  .tracks .end {
    gap: 10px;
  }
  /* No room for the trainer's chip: it is a tile, first of the group on the right (dock/TrainerChip.svelte). */
  @media (max-width: 1279px) {
    .row {
      --tile: 58px;
      --apart: 8px;
    }
    .row :global(.chip) {
      width: 184px;
    }
    .trainer-part {
      margin-left: auto;
    }
    .row:not(.recording, .tracks) .end {
      margin-left: 0;
    }
  }
  /* Lower and closer together. */
  @media (max-width: 1179px) {
    .transport {
      padding-top: 8px;
    }
    .row {
      --tile: 58px;
      --tile-high: 54px;
      --apart: 0px;
      gap: 3px;
      min-height: 74px;
      padding: 0;
    }
    .end {
      gap: 3px;
    }
    .row :global(.chip) {
      width: 158px;
      height: 48px;
      padding: 0 9px;
      gap: 9px;
    }
  }
  @media (max-width: 1179px) and (pointer: coarse) {
    .row {
      --tile: 54px;
    }
  }
  @media (min-width: 900px) and (max-width: 1023px) {
    .row {
      --tile: 54px;
    }
    .far {
      --tile: 52px;
    }
    .row :global(.chip) {
      width: 136px;
    }
  }
  /* Two rows: play, loop and speed, then the tiles. */
  @media (max-width: 899px), (max-width: 1023px) and (pointer: coarse) {
    .row {
      --tile: 62px;
      flex-wrap: wrap;
      row-gap: 6px;
      padding: 8px 0;
    }
    .row :global(.chip) {
      width: 164px;
    }
    .break {
      display: block;
      flex-basis: 100%;
    }
  }
  /* As narrow as the trainer's chip fits. */
  @media (min-width: 1280px) and (max-width: 1379px) {
    .row {
      --tile: 60px;
      --apart: 8px;
    }
  }
  /* Edit says where the caret is: the chips give it the room, or it goes on the second row. */
  .writing .end {
    flex: 0 1 auto;
    min-width: 0;
  }
  @media (max-width: 1279px) {
    .row.writing .end {
      margin-left: auto;
    }
  }
  @media (max-width: 1179px) {
    .writing {
      --tile: 57px;
    }
    .writing :global(.chip) {
      width: 146px;
    }
  }
  @media (max-width: 1023px) {
    .row.writing {
      --tile: 62px;
      flex-wrap: wrap;
      row-gap: 6px;
      padding: 8px 0;
    }
    .row.writing :global(.chip) {
      width: 164px;
    }
    .writing .break {
      display: block;
      flex-basis: 100%;
    }
    .writing .end {
      flex: 1 1 0;
    }
    .writing .end :global(.at-caret) {
      margin-right: auto;
      align-items: flex-start;
    }
  }
  /* Room for "Looping bars 103–106"; in a smaller window the longer "Bar 103 of 126" takes it from the tiles. */
  @media (min-width: 1280px) {
    .far :global(.chip.loop) {
      width: 206px;
    }
  }
  @media (min-width: 1180px) and (max-width: 1279px) {
    .far {
      --tile: 56px;
    }
  }
  @media (min-width: 1024px) and (max-width: 1179px) {
    .far {
      --tile: 55px;
    }
  }
  @media (min-width: 1024px) and (max-width: 1179px) and (pointer: coarse) {
    .far {
      --tile: 52px;
    }
  }
  @media (pointer: coarse) {
    kbd {
      display: none;
    }
  }
  :global(.app.phone) .transport {
    padding: 10px 8px max(8px, env(safe-area-inset-bottom));
  }
  :global(.app.phone) .row {
    flex-wrap: nowrap;
    justify-content: space-between;
    gap: 6px;
    min-height: 0;
    margin-top: 6px;
    padding: 0;
  }
  :global(.app.phone) .break,
  :global(.app.phone) .trainer-part {
    display: none;
  }
  :global(.app.phone) .end {
    display: contents;
  }
  :global(.app.phone) .loop-part {
    flex: 1 1 44px;
    min-width: 44px;
    margin: 0;
  }
  :global(.app.phone) .row :global(.chip) {
    justify-content: center;
    width: 100%;
    padding: 0 10px;
    gap: 8px;
  }
  :global(.app.phone) .row :global(.chip.hint .sub) {
    display: none;
  }
  /* The part's colour and name say it; there is no room for the icon too. */
  @media (min-width: 360px) and (max-width: 479px) {
    :global(.app.phone) .row :global(.chip.on > .icon) {
      display: none;
    }
  }
  @media (max-width: 359px) {
    :global(.app.phone) .row :global(.chip .words) {
      display: none;
    }
    :global(.app.phone) .row {
      gap: 4px;
    }
  }
  /* Phone in landscape: sections and controls share one line, so the score keeps the height. */
  @media (max-height: 500px) and (max-width: 1023px) and (orientation: landscape) {
    :global(.app.phone) .transport {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    :global(.app.phone) .transport > :global(.sections) {
      flex: 1;
      min-width: 0;
    }
    :global(.app.phone) .row {
      margin-top: 0;
    }
    :global(.app.phone) .loop-part {
      max-width: 120px;
    }
  }
</style>
