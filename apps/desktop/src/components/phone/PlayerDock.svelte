<!--
  The bottom of a phone's player (docs/design/img/phone.webp): the map as a row to swipe, the loop and the speed, then the time,
  play and back to the start. The parts are the desktop dock's, laid out for a thumb. While a finished pass waits, Again and
  Good stand beside play, and while a take is recorded Stop does. Lying down all of it is one row, 56 high.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import type { App } from '../../app.svelte.ts';
  import { focusAfterDialog } from '../../platform/focus.ts';
  import Answers from '../dock/Answers.svelte';
  import { trackInText } from '../dock/clock.ts';
  import LoopChip from '../dock/LoopChip.svelte';
  import PlayCluster from '../dock/PlayCluster.svelte';
  import RecordButton from '../dock/RecordButton.svelte';
  import SpeedChip from '../dock/SpeedChip.svelte';
  import MapRow from './MapRow.svelte';

  let { app }: { app: App } = $props();

  const recording = $derived(!!app.rec && app.rec.status !== 'idle');
  const says = $derived(recording && app.rec?.status === 'recording' ? `Recording ${trackInText(app.mixer[app.rec.armed]?.name ?? 'a take')}` : null);
  const waiting = $derived(!!app.loop?.enabled && app.recordsStats && app.settings.practice.grading && app.awaitingGrade);
  const asking = $derived(waiting && !recording);

  // What stands beside play changes. If the button with the focus was there, the keys go to the score.
  let row = $state<HTMLElement>();
  let had = false;
  $effect.pre(() => {
    void [asking, recording];
    had = !!row?.contains(document.activeElement);
  });
  $effect(() => {
    void [asking, recording];
    if (had) void tick().then(focusAfterDialog);
  });
</script>

<footer class="transport" aria-label="Transport">
  <div class="dock">
  <div class="map"><MapRow {app} /></div>
  <div class="chips">
    <LoopChip {app} {asking} waits={recording} />
    <SpeedChip {app} />
  </div>
  <div class="row" class:asking class:recording bind:this={row}>
    <PlayCluster {app} {says} />
    {#if asking}<Answers {app} />{/if}
    {#if recording && app.rec}<div class="stop"><RecordButton {app} rec={app.rec} running /></div>{/if}
  </div>
  </div>
  <!-- The question once, for who can't see it. -->
  <span class="sr-only" aria-live="polite">{waiting ? `How was pass ${app.passCount}? Again or good?` : ''}</span>
</footer>

<style>
  .transport {
    container-type: inline-size;
  }
  .dock {
    padding: 7px 0 calc(14px + env(safe-area-inset-bottom));
  }
  /* Its place while the song is on its way. */
  .map {
    min-width: 0;
    min-height: 44px;
  }
  .chips {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    margin-top: 7px;
    padding: 0 10px;
  }
  .chips :global(.chip),
  .chips :global(.speed) {
    width: 100%;
    height: auto;
    min-height: 56px;
  }
  .chips :global(.long) {
    display: none;
  }
  .chips :global(.speed button) {
    width: 44px;
    height: 48px;
  }
  .chips :global(.speed .value) {
    flex: 1;
    height: auto;
    min-height: 44px;
    width: auto;
    min-width: 0;
    padding: 0;
  }
  .row {
    display: grid;
    grid-template-columns: 1fr 68px 1fr;
    align-items: center;
    min-height: 68px;
    margin-top: 14px;
    padding: 0 10px;
  }
  .row > * {
    grid-row: 1;
  }
  .row :global(.keys) {
    display: contents;
  }
  .row :global(.play) {
    grid-area: 1 / 2;
    width: 68px;
    height: 68px;
  }
  .row :global(.play .icon) {
    width: 30px;
    height: 30px;
  }
  .row :global(.back) {
    grid-area: 1 / 3;
    justify-self: end;
    width: 48px;
    height: 48px;
    color: var(--ink);
  }
  .row :global(.readout) {
    grid-area: 1 / 1;
    min-width: 0;
    margin: 0 10px 0 6px;
  }
  .row :global(.time) {
    font-size: 21px;
  }
  .row :global(.line > span) {
    max-width: 100%;
  }
  /* The answers stand where the time and the way back are. */
  .row :global(.ask) {
    display: contents;
  }
  .row :global(.answer) {
    grid-area: 1 / 1;
    justify-self: center;
    width: 104px;
    max-width: calc(100% - 12px);
  }
  .row :global(.answer.primary) {
    grid-area: 1 / 3;
  }
  .row :global(.letter) {
    display: none;
  }
  .asking :global(:is(.back, .readout)),
  .recording :global(.back) {
    display: none;
  }
  .stop {
    grid-area: 1 / 3;
    justify-self: end;
  }
  .stop :global(.stop) {
    min-width: 0;
    padding: 0 12px;
  }
  @media (max-width: 389px) {
    .stop :global(.stop .icon) {
      display: none;
    }
  }
  /* Lying down: one row, 56 high. */
  @media (max-height: 500px) and (min-width: 480px) {
    .dock {
      display: flex;
      align-items: center;
      gap: 8px;
      min-height: calc(56px + env(safe-area-inset-bottom));
      padding: 0 6px env(safe-area-inset-bottom);
    }
    .row {
      display: flex;
      gap: 6px;
      order: -1;
      min-height: 0;
      margin: 0;
      padding: 0;
    }
    .row :global(.play) {
      order: -1;
      width: 48px;
      height: 48px;
    }
    .row :global(.play .icon) {
      width: 22px;
      height: 22px;
    }
    .row :global(.back) {
      width: 44px;
      height: 44px;
    }
    .row :global(.readout) {
      margin: 0 4px 0 0;
    }
    .row :global(.time) {
      font-size: 17px;
    }
    .row :global(.answer),
    .stop :global(.stop) {
      height: 48px;
    }
    .row :global(.answer) {
      flex: none;
      width: auto;
      min-width: 68px;
      max-width: none;
    }
    .map {
      --map-edge: 6px;
      flex: 1;
    }
    .chips {
      display: flex;
      margin: 0;
      padding: 0;
    }
    .chips :global(.chip) {
      width: 132px;
      min-height: 48px;
    }
    .chips :global(.speed) {
      width: 156px;
      min-height: 48px;
    }
    .chips :global(.speed button) {
      height: 44px;
    }
  }
  /* Much larger text: the loop over the speed, and their words and the bar on as many lines as they need. */
  @container (max-width: 18em) {
    .chips {
      grid-template-columns: minmax(0, 1fr);
    }
    .row :global(.readout) {
      margin: 0 4px 0 0;
      white-space: normal;
    }
    .chips :global(.words > span) {
      white-space: normal;
    }
    /* How long the take is stands beside play as well. */
    .row.recording {
      grid-template-columns: minmax(0, 1fr) auto auto;
      column-gap: 4px;
      padding: 0 6px;
    }
    .row.recording :global(.readout) {
      margin: 0;
    }
    .row.recording :global(.play) {
      width: 60px;
      height: 60px;
    }
    .stop :global(.stop) {
      padding: 0 8px;
    }
    .stop :global(.length) {
      display: none;
    }
  }
  /* The map keeps the room: the icon says loop, its colour which. */
  @media (max-height: 500px) and (min-width: 480px) and (max-width: 739px) {
    .row :global(.readout) {
      display: none;
    }
    .chips :global(.chip) {
      width: 96px;
    }
    .chips :global(.chip > .icon) {
      display: none;
    }
  }
  /* Much larger text lying down: the map on a row of its own. */
  @media (max-height: 500px) and (min-width: 480px) {
    @container (max-width: 34em) {
      .dock {
        flex-wrap: wrap;
      }
      .map {
        flex-basis: 100%;
        order: -2;
      }
      /* Under the buttons when the loop's name doesn't fit beside them. */
      .chips {
        flex: 1 0 auto;
        max-width: 100%;
      }
      .chips :global(:is(.chip, .speed)) {
        flex: 1 1 auto;
        width: auto;
      }
    }
  }
</style>
