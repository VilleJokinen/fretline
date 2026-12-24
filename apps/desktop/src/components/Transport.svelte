<script lang="ts">
  import { onMount } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { loopName } from '../player/timeline.ts';
  import { partVar } from '../theme/partColor.ts';
  import SectionBar from './SectionBar.svelte';
  import Tracks from './Tracks.svelte';
  import { passesToNext } from '../practice/speedTrainer.ts';
  import { bindingLabel, DEFAULT_SHORTCUTS, type Action } from '../shortcuts/shortcuts.ts';
  import ChartBar from '../ui/icons/ChartBar.svelte';
  import Headphones from '../ui/icons/Headphones.svelte';
  import Metronome from '../ui/icons/Metronome.svelte';
  import Minus from '../ui/icons/Minus.svelte';
  import Pause from '../ui/icons/Pause.svelte';
  import Play from '../ui/icons/Play.svelte';
  import Plus from '../ui/icons/Plus.svelte';
  import Record from '../ui/icons/Record.svelte';
  import Repeat from '../ui/icons/Repeat.svelte';
  import Stop from '../ui/icons/Stop.svelte';
  import Timer from '../ui/icons/Timer.svelte';

  let { app }: { app: App } = $props();

  const key = (a: Action) => bindingLabel(app.settings.shortcuts[a] ?? DEFAULT_SHORTCUTS[a]);
  const tip = (label: string, a: Action) => `${label} (${key(a)})`;

  // Time readout refreshes a few times a second, not per frame.
  let time = $state('0:00');
  const fmt = (ms: number) => {
    const s = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  onMount(() => {
    const id = setInterval(() => {
      const total = app.timeline?.totalMs ?? 0;
      time = `${fmt(app.clock.now())} / ${fmt(total)}`;
    }, 250);
    return () => clearInterval(id);
  });

  const tl = $derived(app.score ? app.timeline : null);
  // The loop button names what it loops, in the part's colour; in ink when that is more than one part, or none. Off, it
  // says "Loop" first: what a press does.
  const picked = $derived(app.loop && tl ? loopName(tl, app.loop.firstBar, app.loop.lastBar) : null);
  const looping = $derived(!!app.loop?.enabled);
  const paint = $derived(looping && picked ? app.partColors[picked.sectionIndex] : null);

  const trainerLabel = $derived.by(() => {
    const t = app.trainer;
    const cfg = app.trainerCfg;
    return t && cfg ? `→ ${Math.round(cfg.target * 100)} %` : '';
  });
  const trainerTip = $derived.by(() => {
    const t = app.trainer;
    const cfg = app.trainerCfg;
    if (!t || !cfg) return tip('Speed trainer: ramp the speed while looping', 'trainer');
    const to = passesToNext(t, cfg);
    const next = to === null ? 'at target' : `${to} ${cfg.advance === 'afterNGood' ? 'good ' : ''}pass${to === 1 ? '' : 'es'} to the next step`;
    return tip(`Speed trainer: ${Math.round(cfg.start * 100)} → ${Math.round(cfg.target * 100)} %, ${next}. Click to stop`, 'trainer');
  });
</script>
<!-- The dock: sections to scale on top, then one row of controls. One line at the desktop's 1024 px minimum; narrower screens wrap. -->
<footer class="transport" class:minimal={app.practiceMode} aria-label="Transport">
  <SectionBar {app} />
  <div class="row">
    <div class="cluster c-play">
    <span class="cap">Play</span>
    <div class="group">
      <button class="play" onclick={() => app.playPause()} title={tip(app.playing ? 'Pause' : 'Play', 'playPause')} disabled={!app.score || !app.soundFontReady}>
        {#if app.playing}
          <Pause size={16} />
        {:else}
          <Play size={16} />
        {/if}
        <span class="sr">{app.playing ? 'Pause' : 'Play'}</span>
      </button>
      <button class="icon tall" onclick={() => app.stop()} title={tip('Stop and return', 'stop')} disabled={!app.score}>
        <Stop size={15} />
        <span class="sr">Stop</span>
      </button>
    </div>
    </div>
    <div class="sep"></div>

    <!-- On a phone only play, stop, loop and speed stay; `.extra` is in the overflow menu (PhoneMenu). -->
    <div class="c-loop">
    <button
      class="loop"
      class:on={looping}
      class:ink={looping && !paint}
      style:--paint={paint && `var(${partVar(paint)})`}
      aria-pressed={looping}
      onclick={() => app.toggleLoop()}
      title={tip('Toggle loop', 'loopToggle')}
      disabled={!app.score}
    >
      <Repeat size={21} />
      <span class="words">
        {#if looping && picked}
          <span class="clip name">{picked.name}</span>
          <span class="clip sub">{#if picked.bars}<span class="long">{'Looping '}</span>{picked.bars}{:else}Looping{/if}</span>
        {:else}
          <span class="name">Loop</span>
          <span class="clip sub" class:hint={!picked}>{picked ? (picked.whole ? picked.name : (picked.bars ?? picked.name)) : 'Click a section'}{#if !picked}<span class="long">{' above'}</span>{/if}</span>
        {/if}
      </span>
    </button>

    <div class="cluster">
    <span class="cap">Speed</span>
    <div class="group inner">
    <div class="group speed" role="group" aria-label="Speed" title="Speed (↑/↓ ±5 %, Shift ±1 %)">
      <button class="ghost" onclick={() => app.setSpeed(app.speed - 0.05)} aria-label="Slower"><Minus size={14} /></button>
      <span class="value"><strong>{Math.round(app.speed * 100)} %</strong> <small>{app.effectiveBpm() || '–'} BPM</small></span>
      <button class="ghost" onclick={() => app.setSpeed(app.speed + 0.05)} aria-label="Faster"><Plus size={14} /></button>
    </div>

    <button class="extra" class:on={!!app.trainer} aria-pressed={!!app.trainer} onclick={() => app.toggleTrainer()} title={trainerTip} disabled={!app.score}>
      Trainer{#if trainerLabel}<span class="long">{` ${trainerLabel}`}</span>{/if}
    </button>
    </div>
    </div>
    </div>

    {#if app.loop?.enabled && app.recordsStats}
      <div class="sep"></div>
      <div class="group extra">
        <!-- While a finished pass waits for its grade, the counter asks for it instead. -->
        <span class="value small pass" class:ask={app.settings.practice.grading && app.awaitingGrade} title="Loop passes this session"
          >{app.settings.practice.grading && app.awaitingGrade ? 'Grade?' : `Pass ${app.passCount}`}</span
        >
        <span class="sr" aria-live="polite">{app.settings.practice.grading && app.awaitingGrade ? `Pass ${app.passCount} done. Grade it good or bad.` : ''}</span>
        {#if app.settings.practice.grading}
          <button
            class="grade good"
            class:ask={app.awaitingGrade}
            class:still={app.reducedMotion}
            class:on={app.lastGrade === 'good' && !app.awaitingGrade}
            onclick={() => app.grade('good')}
            disabled={!app.awaitingGrade}
            title={tip('Last pass was good', 'gradeGood')}
            aria-label="G: last pass good">G</button
          >
          <button
            class="grade bad"
            class:ask={app.awaitingGrade}
            class:still={app.reducedMotion}
            class:on={app.lastGrade === 'bad' && !app.awaitingGrade}
            onclick={() => app.grade('bad')}
            disabled={!app.awaitingGrade}
            title={tip('Last pass was bad', 'gradeBad')}
            aria-label="B: last pass bad">B</button
          >
        {/if}
      </div>
    {/if}

    <div class="spacer"></div>

    <div class="cluster extra">
    <span class="cap">Practice aids</span>
    <div class="group">
      <!-- Icon toggles: names live in aria-label and the tooltip. -->
      <button
        class="icon"
        class:on={app.settings.practice.countIn}
        aria-pressed={app.settings.practice.countIn}
        onclick={() => app.toggleCountIn()}
        title={tip('Count-in', 'countIn')}
        aria-label="Count-in"
      >
        <Timer size={18} on={app.settings.practice.countIn} />
      </button>
      <button
        class="icon"
        class:on={app.settings.practice.metronome}
        aria-pressed={app.settings.practice.metronome}
        onclick={() => app.toggleMetronome()}
        title={tip('Metronome', 'metronome')}
        aria-label="Metronome"
      >
        <Metronome size={18} on={app.settings.practice.metronome} />
      </button>
      <button
        class="icon"
        class:on={app.myPartMuted}
        aria-pressed={app.myPartMuted}
        onclick={() => app.toggleMyPart()}
        title={tip('Play along: mute my part', 'myPart')}
        aria-label="Play along (mute my part)"
      >
        <Headphones size={18} on={app.myPartMuted} />
      </button>
    </div>
    </div>
    <div class="sep extra"></div>

    <div class="cluster secondary">
    <span class="cap">Panels</span>
    <div class="group">
      <Tracks {app} />
      <button
        class="icon"
        class:on={app.statsOpen}
        aria-pressed={app.statsOpen}
        onclick={() => (app.statsOpen = !app.statsOpen)}
        data-stats-button
        onkeydown={(e) => {
          if (e.key !== 'Escape' || !app.statsOpen) return;
          e.preventDefault();
          e.stopPropagation();
          app.statsOpen = false;
        }}
        title={tip('Practice stats', 'stats')}
        aria-label="Practice stats"
      >
        <ChartBar size={18} on={app.statsOpen} />
      </button>
      {#if app.rec}
        <button
          class="icon"
          class:on={app.rec.status === 'recording'}
          class:live={app.rec.status === 'recording' && app.mode !== 'tracks'}
          disabled={app.rec.status === 'saving' || app.rec.status === 'starting'}
          onclick={() => void app.toggleRecording()}
          title={tip(app.rec.status === 'recording' ? 'Stop recording' : `Record ${app.mixer[app.rec.armed]?.name ?? 'a take'}`, 'record')}
          aria-label={app.rec.status === 'recording' ? 'Stop recording' : 'Record'}
        >
          <Record size={18} />
        </button>
      {/if}
    </div>
    </div>
    <div class="sep"></div>

    <div class="readout" aria-label="Position">
      <span class="long">Bar {app.score ? app.bar + 1 : '–'}{tl ? ` / ${tl.bars.length}` : ''} ·</span>
      <!-- Equal-width digits would put a gap on both sides of the colon. -->
      <span class="time">{#each time.split(':') as part, i (i)}{#if i}<span class="colon">:</span>{/if}{part}{/each}</span>
    </div>

    {#if app.practiceMode}
      <button class="ghost" onclick={() => app.togglePracticeMode()} title={tip('Leave Focus', 'practiceMode')}>
        Exit <kbd>{key('practiceMode')}</kbd>
      </button>
    {/if}
  </div>
</footer>

<style>
  /* Tracks has a Stop button of its own, and only that is red. */
  .live {
    color: var(--record);
  }
  /* The map has 10 px around it, for the playhead, the frame and bandmates that stand out of it. */
  .transport {
    padding: 10px 10px 0;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 86px;
  }
  .group {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .group.inner {
    gap: 8px;
  }
  /* A cluster is one kind of control under a small caption, so the dock reads as a few labelled areas. */
  .cluster {
    display: flex;
    flex-direction: column;
    gap: 3px;
    flex: none;
  }
  .cap {
    padding-left: 2px;
    font-size: 12px;
    line-height: 1;
    color: var(--dim);
    white-space: nowrap;
  }
  .spacer {
    flex: 1;
  }
  /* Room between the clusters, no line. */
  .sep {
    width: 1px;
    height: 24px;
  }
  .icon {
    width: 34px;
    height: 32px;
    padding: 0;
    display: grid;
    place-items: center;
  }
  .tall {
    height: 36px;
  }
  .c-loop {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: none;
  }
  /* A fixed width, so selecting a part (the label grows from "Loop" to its name) doesn't shift the
     controls after it. */
  .loop {
    display: flex;
    align-items: center;
    gap: 11px;
    width: 200px;
    height: 52px;
    padding: 0 13px;
    border-radius: 12px;
    text-align: left;
  }
  .loop.on,
  .loop.on:hover:not(:disabled) {
    background: var(--paint);
    color: var(--on-paint);
  }
  .loop.ink,
  .loop.ink:hover:not(:disabled) {
    background: var(--ink);
    color: var(--on-ink);
  }
  .words {
    display: grid;
    min-width: 0;
    line-height: 1.2;
  }
  .loop .name {
    font-size: 15px;
    font-weight: 700;
  }
  .sub {
    color: var(--dim);
    font-size: 12.5px;
    font-weight: 600;
  }
  .on .sub {
    color: inherit;
  }
  /* "Bars 3–6" where there is no room for "Looping bars 3–6". */
  .sub::first-letter {
    text-transform: uppercase;
  }
  /* Long section names must not push the dock onto a second line mid-practice. */
  .clip {
    display: block;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .minimal .secondary {
    display: none;
  }
  .play {
    display: grid;
    place-items: center;
    width: 44px;
    height: 36px;
    background: var(--ink);
    color: var(--on-ink);
    border-color: transparent;
  }
  .play:hover:not(:disabled) {
    background: var(--ink-hover);
  }
  .speed .ghost {
    padding: 5px 8px;
  }
  .value {
    min-width: 96px;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  .value.small {
    min-width: 44px;
    color: var(--dim);
  }
  .value small {
    color: var(--dim);
  }
  .grade {
    min-width: 32px;
    font-weight: 600;
  }
  .grade.ask {
    border-color: var(--ink);
    animation: ask 0.6s ease-out 2;
  }
  .grade.ask.still {
    animation: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .grade.ask {
      animation: none;
    }
  }
  @keyframes ask {
    50% {
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--ink) 45%, transparent);
    }
  }
  .pass.ask {
    color: var(--ink);
    font-weight: 600;
  }
  .grade.on,
  .grade.on:hover:not(:disabled) {
    background: var(--ink);
    color: var(--on-ink);
  }
  .pass {
    min-width: 50px;
  }
  .readout {
    display: flex;
    gap: 4px;
    color: var(--dim);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .colon {
    font-variant-numeric: normal;
  }
  .time {
    min-width: 78px;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
  /* Narrow screens get a second row instead of overflowing. */
  @media (max-width: 1179px) {
    .transport {
      padding-top: 8px;
    }
    .row {
      min-height: 74px;
    }
  }
  @media (max-width: 1099px) {
    .row {
      flex-wrap: wrap;
      padding: 8px 0;
    }
    .sep {
      display: none;
    }
  }
  @media (pointer: coarse) {
    .grade {
      min-width: 44px;
    }
    .play {
      width: 56px;
      height: 48px;
    }
    kbd {
      display: none;
    }
  }
  :global(.app.phone) .transport {
    padding: 10px 8px max(8px, env(safe-area-inset-bottom));
  }
  :global(.app.phone) .row {
    justify-content: space-between;
    gap: 6px;
    min-height: 0;
    margin-top: 6px;
    padding: 0;
  }
  :global(.app.phone) .extra,
  :global(.app.phone) .sep,
  :global(.app.phone) .spacer,
  :global(.app.phone) .readout,
  :global(.app.phone) .secondary .icon,
  :global(.app.phone) .cap {
    display: none;
  }
  /* The Tracks button is in the menu; its sheet still lives here. */
  :global(.app.phone) .secondary,
  :global(.app.phone) .secondary .group,
  :global(.app.phone) .c-play,
  :global(.app.phone) .c-loop,
  :global(.app.phone) .c-loop .cluster {
    display: contents;
  }
  :global(.app.phone) .c-loop .group.inner {
    display: flex;
    flex: none;
    min-width: 0;
    gap: 6px;
  }
  :global(.app.phone) .c-play .group {
    display: flex;
    gap: 4px;
  }
  :global(.app.phone) .loop {
    flex: 1 1 44px;
    justify-content: center;
    width: auto;
    height: 48px;
    min-width: 44px;
    padding: 0 10px;
    gap: 8px;
  }
  :global(.app.phone) .loop .hint,
  :global(.app.phone) .loop .long {
    display: none;
  }
  :global(.app.phone) .clip {
    max-width: 100%;
    min-width: 0;
  }
  :global(.app.phone) .value {
    min-width: 52px;
    line-height: 1.2;
  }
  :global(.app.phone) .value small {
    display: block;
    font-size: 12.5px;
  }
  /* The part's colour and name say it; there is no room for the icon too. */
  @media (min-width: 360px) and (max-width: 479px) {
    :global(.app.phone) .loop.on > :global(svg) {
      display: none;
    }
  }
  @media (max-width: 359px) {
    :global(.app.phone) .words {
      display: none;
    }
    :global(.app.phone) .row {
      gap: 4px;
    }
    :global(.app.phone) .play {
      width: 48px;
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
      flex-wrap: nowrap;
      margin-top: 0;
    }
    :global(.app.phone) .loop {
      max-width: 120px;
    }
  }
  /* Down to the 1024 px window minimum: drop the long labels, keep every control. */
  @media (max-width: 1180px) {
    .long {
      display: none;
    }
    .loop {
      width: 160px;
    }
  }
</style>
