<!--
  Focus: read from a few steps away, hands on the guitar (docs/design/img/focus.webp). A band in the colour of the part
  that plays says which one it is, the beat, the bar and the speed. Under the tab are a thin map and one row: play, the
  speed, the question about the last pass, the size, and the way out. It lies in the rows of the top bar and the dock.
  What else the dock has works by its key and from the search.
-->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { focusAfterDialog, focusIfLost, focusScore } from '../platform/focus.ts';
  import { barIndexAtTick, msToTick, sectionLabel, sectionRepeat } from '../player/timeline.ts';
  import { CountIn } from '../practice/countIn.ts';
  import { beatInBar } from '../practice/stage.ts';
  import { keyLabel } from '../shortcuts/shortcuts.ts';
  import { partVar } from '../theme/partColor.ts';
  import Tooltip from '../ui/Tooltip.svelte';
  import CornersIn from '../ui/icons/CornersIn.svelte';
  import Minus from '../ui/icons/Minus.svelte';
  import Plus from '../ui/icons/Plus.svelte';
  import { trackInText } from './dock/clock.ts';
  import PlayCluster from './dock/PlayCluster.svelte';
  import RecordButton from './dock/RecordButton.svelte';
  import SpeedChip from './dock/SpeedChip.svelte';
  import SectionBar from './SectionBar.svelte';

  let { app }: { app: App } = $props();

  const tl = $derived(app.score ? app.timeline : null);
  const bar = $derived(tl?.bars[app.bar] ?? null);
  const part = $derived(bar?.sectionIndex ?? -1);
  /** "Riff ×4" names the repeat count; the time under way goes on the line below. */
  const name = $derived((tl && part >= 0 && sectionLabel(tl, part).replace(/ ×\d+$/, '')) || app.current?.title || '');
  const repeat = $derived(tl && part >= 0 ? sectionRepeat(tl, app.bar) : null);
  /** The part after this one, in the order they play. */
  const next = $derived(tl?.sections[part + 1] ? { name: sectionLabel(tl, part + 1), color: partVar(app.partColors[part + 1]) } : null);

  const recording = $derived(!!app.rec && app.rec.status !== 'idle');
  const looping = $derived(!!app.loop?.enabled && !!tl);
  const waiting = $derived(looping && app.recordsStats && app.settings.practice.grading && app.awaitingGrade);
  const asking = $derived(waiting && !recording);

  // ── Beat and count-in, from the playback clock ─────────────────────────
  // Plain copies for the frame loop; reactive state is written only when the beat changes.
  let latency = 0;
  $effect(() => {
    latency = app.autoLatencyMs + app.settings.audio.latencyOffsetMs;
  });

  /** Where in the bar it is: beats from 0. `count`: the count-in, whose beat is null until it is heard. */
  let at = $state<{ beat: number | null; beats: number; count: boolean }>({ beat: null, beats: 4, count: false });

  onMount(() => {
    let raf = 0;
    const count = new CountIn();
    const show = (beat: number | null, beats: number, counting = false) => {
      if (beat !== at.beat || beats !== at.beats || counting !== at.count) at = { beat, beats, count: counting };
    };
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const t = app.timeline;
      if (!t?.bars.length || !app.player) return show(null, 4);
      const counted = count.at(app, latency);
      if (app.player.countingIn) return show(counted?.beat ?? null, count.beats, true);
      const now = msToTick(t, app.clock.heard(latency));
      const { beat, beats } = beatInBar(t.bars[barIndexAtTick(t, now)]!, now);
      show(beat, beats);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  });

  /** The keys that grade, on the buttons. A long binding is only in the tooltip. */
  const letter = (a: 'gradeGood' | 'gradeBad') => (keyLabel(app, a).length < 3 ? keyLabel(app, a) : '');

  // What stands in the middle changes. If the button with the focus was there, the keys go to the score.
  let middle = $state<HTMLElement>();
  let had = false;
  $effect.pre(() => {
    void [asking, recording];
    had = !!middle?.contains(document.activeElement);
  });
  $effect(() => {
    void [asking, recording];
    if (had) void tick().then(focusAfterDialog);
  });
  // The same for the size: Fit goes away when it is pressed, and all of it in the highway.
  let size = $state<HTMLElement>();
  let hadSize = false;
  $effect.pre(() => {
    void [app.zoomFits, app.view];
    hadSize = !!size?.contains(document.activeElement);
  });
  $effect(() => {
    void app.zoomFits;
    const gone = app.view === 'highway';
    if (!hadSize) return;
    if (gone) focusScore();
    else focusIfLost(() => size?.querySelector<HTMLElement>('[aria-label="Larger"]'));
  });
</script>

{#snippet answer(word: string, a: 'gradeGood' | 'gradeBad', g: 'good' | 'bad')}
  <Tooltip text={word} keys={keyLabel(app, a)}>
    <button class={['answer', { primary: g === 'good' }]} onclick={() => app.grade(g)}
      >{word}{#if letter(a)}<span class="letter" aria-hidden="true">{letter(a)}</span>{/if}</button
    >
  </Tooltip>
{/snippet}

<section class="band" aria-label="Focus" style:background="var({partVar(app.partColors[part])})">
  <div class="where">
    <h1 title={name}>{name || '–'}</h1>
    <p>
      {#if repeat}<span>Time {repeat.repeat} of {repeat.of}.</span>{/if}
      {#if recording}
        <span>Recording {trackInText(app.mixer[app.rec?.armed ?? -1]?.name ?? 'a take')}{looping ? '. The loop waits while recording.' : ''}</span>
      {:else}
        {#if looping}<span>Looping{app.recordsStats ? `, pass ${app.passCount + 1}` : ''}.</span>{/if}
        {#if next}<span class="then">Then <span class="next" style:background="var({next.color})">{next.name}</span></span>{/if}
      {/if}
    </p>
  </div>
  <div class="beats" class:many={at.beats > 8} role="img" aria-label="Beat">
    {#each { length: at.beats } as _, i (i)}<i class:on={at.beat !== null && i <= at.beat}></i>{/each}
  </div>
  <div class="fact bar" role="group" aria-label="Bar"><b>{tl ? app.bar + 1 : '–'}</b><small>of {tl?.bars.length ?? '–'} bars</small></div>
  <div class="fact speed" role="group" aria-label="Speed now">
    <b>{Math.round(app.speed * 100)} %</b><small
      >{app.effectiveBpm() || '–'} BPM {#if app.trainer && app.trainerCfg}<span class="goal">Going to {Math.round(app.trainerCfg.target * 100)} %</span>{/if}</small
    >
  </div>
</section>

<!-- Over the score, too big to miss. -->
{#if at.count && at.beat !== null}<div class="count float" aria-hidden="true">{at.beat + 1}</div>{/if}

<footer class="controls" aria-label="Transport">
  <SectionBar {app} thin />
  <div class="row">
    <div class="start">
      <PlayCluster {app} says={null} />
      <SpeedChip {app} />
    </div>
    <div class="middle" class:busy={asking || recording} bind:this={middle}>
      {#if recording && app.rec}
        <RecordButton {app} rec={app.rec} running />
      {:else if asking}
        <div class="ask" role="group" aria-label="How was pass {app.passCount}?">
          <span class="how" aria-hidden="true">How was that pass?</span>
          {@render answer('Again', 'gradeBad', 'bad')}
          {@render answer('Good', 'gradeGood', 'good')}
        </div>
      {/if}
    </div>
    <div class="end">
    <div class="size" class:none={app.view === 'highway'} role="group" aria-label="Size" bind:this={size}>
      <Tooltip text="Smaller" keys={keyLabel(app, 'zoomOut')}>
        <button class="ghost" onclick={() => app.setZoom(app.zoom - 0.1)} aria-label="Smaller"><Minus size={15} /></button>
      </Tooltip>
      <!-- Changed by hand, the word is the way back. -->
      {#if app.zoomFits}<span class="word">Size</span>{:else}<Tooltip text="As large as fits" keys={keyLabel(app, 'zoomReset')}
          ><button class="ghost word" onclick={() => app.resetZoom()}>Fit</button></Tooltip
        >{/if}
      <Tooltip text="Larger" keys={keyLabel(app, 'zoomIn')}>
        <button class="ghost" onclick={() => app.setZoom(app.zoom + 0.1)} aria-label="Larger"><Plus size={15} /></button>
      </Tooltip>
    </div>
    <button class="leave" onclick={() => app.togglePracticeMode()}
      ><CornersIn size={17} /><span>Leave<span class="long">{' focus'}</span></span><span class="key" aria-hidden="true">{keyLabel(app, 'practiceMode')}</span></button
    >
    </div>
  </div>
  <!-- The question once, for who can't see it. -->
  <span class="sr-only" aria-live="polite">{waiting ? `How was pass ${app.passCount}? Again or good?` : ''}</span>
</footer>

<style>
  .band {
    grid-area: top;
    display: flex;
    align-items: center;
    gap: 44px;
    height: 112px;
    padding: 0 28px;
    color: var(--on-paint);
  }
  .where {
    flex: 1;
    min-width: 0;
  }
  h1,
  p {
    margin: 0;
    white-space: nowrap;
  }
  h1 {
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: 52px;
    font-weight: 700;
    letter-spacing: -0.02em;
    /* Room for the tails of g and p. */
    line-height: 1.1;
  }
  /* Its height stays when there is nothing to say, so the name doesn't move. */
  p {
    display: flex;
    align-items: center;
    gap: 5px;
    height: 22px;
    margin-top: 3px;
    font-size: 15px;
    font-weight: 600;
    overflow: hidden;
  }
  .then {
    display: flex;
    gap: 5px;
    align-items: center;
    min-width: 0;
  }
  .next {
    overflow: hidden;
    text-overflow: ellipsis;
    padding: 0 8px;
    border-radius: 4px;
    font-weight: 700;
    line-height: 22px;
  }
  .beats {
    display: flex;
    justify-content: flex-end;
    gap: 9px;
    min-width: 0;
    max-width: 340px;
  }
  .beats.many {
    gap: 3px;
  }
  i {
    flex: 0 1 30px;
    aspect-ratio: 1;
    min-width: 3px;
    width: 30px;
    border-radius: 50%;
    background: color-mix(in oklab, var(--on-paint) 22%, transparent);
  }
  i.on {
    background: var(--on-paint);
  }
  .fact {
    position: relative;
    flex: none;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  b {
    display: block;
    font-size: 34px;
    font-weight: 700;
    letter-spacing: -0.02em;
    line-height: 1.1;
  }
  small {
    display: block;
    font-size: 15px;
    font-weight: 600;
    line-height: 20px;
  }
  /* Under the others' last line, which stay where they are. */
  .goal {
    position: absolute;
    top: 100%;
    right: 0;
  }

  .count {
    grid-area: main;
    place-self: center;
    z-index: 7;
    display: grid;
    place-items: center;
    min-width: 260px;
    height: 240px;
    padding: 0 40px;
    border-radius: 18px;
    font-size: 200px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    pointer-events: none;
  }

  .controls {
    grid-area: transport;
    background: var(--page);
    padding: 14px 18px 0;
  }
  .row {
    display: grid;
    grid-template-columns: 1fr auto auto;
    align-items: center;
    height: 92px;
  }
  .start,
  .end,
  .size {
    display: flex;
    align-items: center;
  }
  .end {
    justify-content: flex-end;
  }
  .start {
    gap: 20px;
  }
  .start :global(.readout) {
    display: none;
  }
  .start :global(.play) {
    width: 64px;
    height: 64px;
  }
  .middle {
    justify-self: center;
  }
  .ask {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .how {
    margin-right: 8px;
    color: var(--dim);
    font-size: 15px;
  }
  .answer {
    height: 60px;
    padding: 0 24px;
    border-radius: 12px;
    font-size: 17px;
    font-weight: 700;
  }
  .letter {
    margin-left: 12px;
    font-size: 13.5px;
    font-weight: 600;
    opacity: 0.75;
  }
  .size {
    margin-right: 14px;
  }
  .size.none {
    visibility: hidden;
  }
  .size button {
    height: 36px;
    min-width: 36px;
    padding: 0 8px;
  }
  .size .word {
    min-width: 44px;
    padding: 0;
    color: var(--dim);
    text-align: center;
  }
  .leave {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 40px;
    padding: 0 15px;
    border-radius: 10px;
    white-space: nowrap;
  }
  .key {
    color: var(--dim);
    font-weight: 500;
  }
  /* The question stands in the middle of the window, whatever is beside it. */
  @media (min-width: 1180px) {
    .row {
      grid-template-columns: 1fr auto 1fr;
    }
  }
  @media (max-width: 1179px) {
    .how {
      position: absolute;
      visibility: hidden;
    }
    .band {
      gap: 32px;
    }
    .answer {
      height: 52px;
    }
  }
  /* A low window: the tab gets the room. */
  @media (max-height: 720px) {
    .band {
      height: 88px;
    }
    p {
      margin-top: 0;
    }
    b {
      font-size: 26px;
    }
    small {
      font-size: 13.5px;
      line-height: 17px;
    }
    .controls {
      padding-top: 10px;
    }
    .row {
      height: 76px;
    }
    .start :global(.play) {
      width: 56px;
      height: 56px;
    }
    .count {
      height: 220px;
    }
  }
  @media (pointer: coarse) {
    .key,
    .letter {
      display: none;
    }
    .size button {
      min-width: 44px;
      height: 44px;
    }
    .leave {
      height: 44px;
    }
  }
  /* Two rows: play, the speed and the way out, then the size, where the question and Stop stand while they are needed. */
  @media (max-width: 899px) {
    .band {
      gap: 24px;
      padding: 0 20px;
    }
    h1 {
      font-size: 34px;
    }
    b {
      font-size: 26px;
    }
    .beats {
      max-width: 160px;
    }
    i {
      flex-basis: 22px;
      width: 22px;
    }
    .controls {
      padding: 10px 12px max(8px, env(safe-area-inset-bottom));
    }
    .row {
      grid-template-columns: 1fr auto;
      grid-template-rows: 60px 56px;
      row-gap: 6px;
      height: auto;
      padding-top: 6px;
    }
    .start {
      gap: 8px;
    }
    .start :global(.play) {
      width: 56px;
      height: 56px;
    }
    .end {
      display: contents;
    }
    .leave {
      grid-area: 1 / 2;
    }
    .middle,
    .size {
      grid-area: 2 / 1 / auto / span 2;
      justify-self: center;
      margin: 0;
    }
    .middle.busy + .end .size {
      display: none;
    }
  }
  /* A phone: the name and the speed, what comes next, and the beats and the bar. */
  @media (max-width: 599px) {
    .band {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 4px 12px;
      align-content: center;
      align-items: center;
      height: 124px;
      padding: 0 16px;
    }
    .where {
      display: contents;
    }
    h1 {
      font-size: 26px;
    }
    p {
      grid-area: 2 / 1 / auto / span 2;
      margin: 0;
    }
    .beats {
      grid-area: 3 / 1;
      justify-content: flex-start;
      align-items: center;
      max-width: 200px;
    }
    .fact {
      display: flex;
      grid-area: 1 / 2;
      gap: 8px;
      align-items: center;
      justify-content: flex-end;
    }
    .fact.bar {
      grid-area: 3 / 2;
      gap: 4px;
      align-items: baseline;
    }
    .bar b {
      font-size: 17px;
    }
    small {
      font-size: 13.5px;
      line-height: 17px;
    }
    .goal {
      position: static;
      display: block;
    }
    .long {
      position: absolute;
      clip-path: inset(50%);
    }
    .leave :global(.icon) {
      display: none;
    }
    .leave {
      padding: 0 12px;
    }
    .start :global(.speed) {
      height: 48px;
      padding: 0 2px;
    }
    .start :global(.value) {
      min-width: 52px;
      font-size: 15px;
    }
  }
  /* The narrowest phones: the way out keeps its word inside. */
  @media (max-width: 359px) {
    .controls {
      padding-inline: 8px;
    }
    .start {
      gap: 2px;
    }
    .leave {
      padding: 0 8px;
    }
  }
  /* A phone on its side: everything on one line, and the map beside it. */
  @media (max-height: 500px) and (max-width: 1023px) and (min-width: 600px) {
    .band {
      height: 52px;
      gap: 20px;
      padding: 0 16px;
    }
    .where,
    .fact {
      display: flex;
      align-items: baseline;
      gap: 10px;
    }
    h1,
    b {
      font-size: 21px;
    }
    /* The name is the last to give way. What has no room beside it goes on a second line, which isn't seen: first what comes next. */
    .where {
      flex: 1 1 auto;
    }
    h1 {
      flex: 0 1 auto;
    }
    p {
      flex: 1 1 0;
      flex-wrap: wrap;
      align-content: flex-start;
      row-gap: 10px;
      width: 0;
      min-width: 0;
      margin: 0;
    }
    .beats {
      flex: none;
    }
    .fact.speed {
      flex: 0 1000 auto;
      min-width: 118px;
    }
    .speed b {
      flex: none;
    }
    .speed small {
      display: flex;
      flex-wrap: wrap;
      gap: 10px 6px;
      height: 17px;
      min-width: 0;
      overflow: hidden;
    }
    .goal {
      position: static;
    }
    .controls {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 4px 10px;
    }
    .controls > :global(.sections) {
      flex: 1;
      min-width: 0;
    }
    .row {
      display: flex;
      gap: 6px;
      height: 56px;
      padding: 0;
    }
    .start :global(.play) {
      width: 48px;
      height: 48px;
    }
    .start :global(.speed) {
      height: 48px;
      padding: 0 2px;
    }
    .start :global(.value) {
      min-width: 52px;
      font-size: 15px;
    }
    .answer {
      height: 48px;
      padding: 0 14px;
    }
    .long {
      position: absolute;
      clip-path: inset(50%);
    }
    .leave :global(.icon) {
      display: none;
    }
    .leave {
      padding: 0 12px;
    }
    .count {
      height: 160px;
      min-width: 160px;
      font-size: 140px;
    }
  }
</style>
