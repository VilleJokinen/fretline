<script lang="ts">
  import { onMount } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { sectionLabel } from '../player/timeline.ts';
  import SectionBar from './SectionBar.svelte';
  import Tracks from './Tracks.svelte';
  import { passesToNext } from '../practice/speedTrainer.ts';
  import { bindingLabel, DEFAULT_SHORTCUTS, type Action } from '../shortcuts/shortcuts.ts';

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
  // The loop button names what it loops: a section, or a bar range. Off, it says "Loop" first: what a press does.
  const loopName = $derived.by(() => {
    const l = app.loop;
    if (!l || !tl) return null;
    const a = tl.bars[l.firstBar];
    const s = a && a.sectionIndex >= 0 ? tl.sections[a.sectionIndex] : undefined;
    const bars = l.firstBar === l.lastBar ? `bar ${l.firstBar + 1}` : `bars ${l.firstBar + 1}–${l.lastBar + 1}`;
    if (s && s.firstBar === l.firstBar && s.firstBar + s.repeatBars - 1 === l.lastBar) return { name: sectionLabel(tl, a!.sectionIndex), bars };
    return { name: bars.replace(/^b/, 'B'), bars: null };
  });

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
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
        {:else}
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5v14l12-7z" /></svg>
        {/if}
        <span class="sr">{app.playing ? 'Pause' : 'Play'}</span>
      </button>
      <button class="icon tall" onclick={() => app.stop()} title={tip('Stop and return', 'stop')} disabled={!app.score}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1" /></svg>
        <span class="sr">Stop</span>
      </button>
    </div>
    </div>
    <div class="sep"></div>

    <!-- On a phone only play, stop, loop and speed stay; `.extra` is in the overflow menu (PhoneMenu). -->
    <div class="cluster c-loop">
    <span class="cap">Loop &amp; speed</span>
    <div class="group inner">
    <button class="loop" class:on={app.loop?.enabled} aria-pressed={!!app.loop?.enabled} onclick={() => app.toggleLoop()} title={tip('Toggle loop', 'loopToggle')} disabled={!app.score}>
      <svg class="line" viewBox="0 0 24 24" aria-hidden="true"><path d="M17 2l4 4-4 4" /><path d="M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4" /><path d="M21 13v1a4 4 0 0 1-4 4H3" /></svg>
      <span class="clip name">{#if loopName && app.loop?.enabled}{loopName.name}{#if loopName.bars}<span class="long">{` · ${loopName.bars}`}</span>{/if}{:else}Loop{#if loopName}<span class="picked">{` ${loopName.name.replace(/^Bar/, 'bar')}`}</span>{/if}{/if}</span>
    </button>

    <div class="group speed" role="group" aria-label="Speed" title="Speed (↑/↓ ±5 %, Shift ±1 %)">
      <button class="ghost" onclick={() => app.setSpeed(app.speed - 0.05)} aria-label="Slower">−</button>
      <span class="value"><strong>{Math.round(app.speed * 100)} %</strong> <small>{app.effectiveBpm() || '–'} BPM</small></span>
      <button class="ghost" onclick={() => app.setSpeed(app.speed + 0.05)} aria-label="Faster">+</button>
    </div>

    <button class="extra" class:on={!!app.trainer} aria-pressed={!!app.trainer} onclick={() => app.toggleTrainer()} title={trainerTip} disabled={!app.score}>
      Trainer{#if trainerLabel}<span class="long">{` ${trainerLabel}`}</span>{/if}
    </button>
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
        <svg viewBox="0 0 24 24" aria-hidden="true"
          ><circle cx="12" cy="13" r="8" fill="none" stroke="currentColor" stroke-width="2" /><path d="M11 2h2v3h-2zM11 8h2v5.5l3 2-1.1 1.6L11 14.5z" /></svg
        >
      </button>
      <button
        class="icon"
        class:on={app.settings.practice.metronome}
        aria-pressed={app.settings.practice.metronome}
        onclick={() => app.toggleMetronome()}
        title={tip('Metronome', 'metronome')}
        aria-label="Metronome"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"
          ><path d="M9.2 3h5.6l4.4 18H4.8zm1.5 2-3.4 14h9.4l-1-4.1-3.1-3.3 1.4-1.4 1.3 1.3-1.7-6.5z" /><path d="m12.3 13.3 6.3-8.9 1.6 1.2-6.3 8.9z" /></svg
        >
      </button>
      <button
        class="icon"
        class:on={app.myPartMuted}
        aria-pressed={app.myPartMuted}
        onclick={() => app.toggleMyPart()}
        title={tip('Play along: mute my part', 'myPart')}
        aria-label="Play along (mute my part)"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"
          ><path d="M12 3a8 8 0 0 0-8 8v6a3 3 0 0 0 3 3h1v-8H6v-1a6 6 0 0 1 12 0v1h-2v8h1a3 3 0 0 0 3-3v-6a8 8 0 0 0-8-8z" /></svg
        >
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
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h16v-2H4zM5 16h3V9H5zm5.5 0h3V4h-3zm5.5 0h3v-5h-3z" /></svg>
      </button>
      {#if app.rec}
        <button
          class="icon"
          class:live={app.rec.status === 'recording'}
          disabled={app.rec.status === 'saving' || app.rec.status === 'starting'}
          onclick={() => void app.toggleRecording()}
          title={tip(app.rec.status === 'recording' ? 'Stop recording' : `Record ${app.mixer[app.rec.armed]?.name ?? 'a take'}`, 'record')}
          aria-label={app.rec.status === 'recording' ? 'Stop recording' : 'Record'}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6" /></svg>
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
      <button class="ghost" onclick={() => app.togglePracticeMode()} title={tip('Leave practice mode', 'practiceMode')}>
        Exit <kbd>{key('practiceMode')}</kbd>
      </button>
    {/if}
  </div>
</footer>

<style>
  .live svg {
    color: var(--record);
  }
  .transport {
    padding: 8px 12px 10px;
    background: var(--frame);
    border-top: 1px solid var(--line);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 8px;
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
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--dim);
    white-space: nowrap;
  }
  .spacer {
    flex: 1;
  }
  .sep {
    width: 1px;
    height: 24px;
    background: var(--key2);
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
  /* A fixed width, so selecting a part (the label grows from "Loop" to its name) doesn't shift the
     controls after it. */
  .loop {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    width: 200px;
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
  svg {
    width: 18px;
    height: 18px;
    fill: currentColor;
    display: block;
  }
  svg.line {
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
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
  kbd {
    font: inherit;
    font-size: 12.5px;
    padding: 0 5px;
    border: 1px solid var(--line);
    border-radius: 4px;
    color: var(--dim);
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
  /* Narrow screens get a second row instead of overflowing. */
  @media (max-width: 1099px) {
    .row {
      flex-wrap: wrap;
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
    padding: 6px 8px max(8px, env(safe-area-inset-bottom));
  }
  :global(.app.phone) .row {
    justify-content: space-between;
    gap: 6px;
    margin-top: 6px;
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
  :global(.app.phone) .c-loop {
    display: contents;
  }
  :global(.app.phone) .c-loop .group.inner {
    display: flex;
    flex: 1 1 auto;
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
    min-width: 44px;
  }
  :global(.app.phone) .picked {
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
  @media (max-width: 359px) {
    :global(.app.phone) .name {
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
      width: 140px;
    }
  }
</style>
