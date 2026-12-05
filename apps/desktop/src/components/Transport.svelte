<script lang="ts">
  import { onMount } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { sectionLabel, sectionRepeat } from '../player/timeline.ts';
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
  const bar = $derived(tl?.bars[app.bar]);
  const sectionIndex = $derived(bar?.sectionIndex ?? -1);
  // "Pass" means one loop playthrough; a section's written repeats are shown as a bare 2/4.
  const repeat = $derived(tl ? sectionRepeat(tl, app.bar) : null);
  const loopLabel = $derived.by(() => {
    const l = app.loop;
    if (!l || !tl) return 'Loop';
    const a = tl.bars[l.firstBar];
    const b = tl.bars[l.lastBar];
    const s = a && a.sectionIndex >= 0 ? tl.sections[a.sectionIndex] : undefined;
    if (s && s.firstBar === l.firstBar && s.firstBar + s.repeatBars - 1 === l.lastBar) return `Loop ${sectionLabel(tl, a!.sectionIndex)}`;
    return `Loop ${l.firstBar + 1}–${(b?.index ?? l.lastBar) + 1}`;
  });

  const trainerLabel = $derived.by(() => {
    const t = app.trainer;
    const cfg = app.trainerCfg;
    return t && cfg ? `Trainer → ${Math.round(cfg.target * 100)} %` : 'Trainer';
  });
  const trainerTip = $derived.by(() => {
    const t = app.trainer;
    const cfg = app.trainerCfg;
    if (!t || !cfg) return tip('Speed trainer: ramp the speed while looping', 'trainer');
    const to = passesToNext(t, cfg);
    const next = to === null ? 'at target' : `${to} ${cfg.advance === 'afterNGood' ? 'good ' : ''}pass${to === 1 ? '' : 'es'} to the next step`;
    return tip(`Speed trainer: ${Math.round(cfg.start * 100)} → ${Math.round(cfg.target * 100)} %, ${next}. Click to stop`, 'trainer');
  });

  function onSection(e: Event) {
    const v = Number((e.currentTarget as HTMLSelectElement).value);
    if (v >= 0) app.loopSection(v);
    (e.currentTarget as HTMLSelectElement).blur();
  }
</script>

<header class="transport" class:minimal={app.practiceMode}>
  <div class="group">
    <button class="play" onclick={() => app.playPause()} title={tip(app.playing ? 'Pause' : 'Play', 'playPause')} disabled={!app.score || !app.soundFontReady}>
      {#if app.playing}
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
      {:else}
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5v14l12-7z" /></svg>
      {/if}
      <span class="sr">{app.playing ? 'Pause' : 'Play'}</span>
    </button>
    <button onclick={() => app.stop()} title={tip('Stop and return', 'stop')} disabled={!app.score}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1" /></svg>
      <span class="sr">Stop</span>
    </button>
  </div>

  <div class="group">
    <button class:on={app.loop?.enabled} aria-pressed={!!app.loop?.enabled} onclick={() => app.toggleLoop()} title={tip('Toggle loop', 'loopToggle')} disabled={!app.score}>
      <span class="clip">{loopLabel}</span>
    </button>
    {#if app.loop}
      <button class="ghost" onclick={() => app.clearLoop()} title="Clear loop" aria-label="Clear loop">×</button>
    {/if}
    {#if tl && tl.sections.length}
      <select class="sections" value={-1} onchange={onSection} title="Loop a section" aria-label="Loop a section">
        <option value={-1} disabled>
          {sectionIndex >= 0 ? sectionLabel(tl, sectionIndex) : 'Sections'}{repeat ? ` · ${repeat.repeat}/${repeat.of}` : ''}
        </option>
        {#each tl.sections as s, i (i)}
          <option value={i}>{sectionLabel(tl, i)} · bar {s.firstBar + 1}</option>
        {/each}
      </select>
    {/if}
  </div>

  <div class="group speed" role="group" aria-label="Speed" title="Speed (↑/↓ ±5 %, Shift ±1 %)">
    <button class="ghost" onclick={() => app.setSpeed(app.speed - 0.05)} aria-label="Slower">−</button>
    <span class="value"><strong>{Math.round(app.speed * 100)} %</strong> <small>{app.effectiveBpm() || '–'} BPM</small></span>
    <button class="ghost" onclick={() => app.setSpeed(app.speed + 0.05)} aria-label="Faster">+</button>
  </div>

  <div class="group practice">
    {#if app.loop?.enabled && app.recordsStats}
      <!-- While a finished pass waits for its grade, the counter asks for it instead. -->
      <span class="value small pass" class:ask={app.settings.practice.grading && app.awaitingGrade} title="Loop passes this session"
        >{app.settings.practice.grading && app.awaitingGrade ? 'Grade?' : `Pass ${app.passCount}`}</span
      >
      <span class="sr" aria-live="polite">{app.settings.practice.grading && app.awaitingGrade ? `Pass ${app.passCount} done. Grade it good or bad.` : ''}</span>
      {#if app.settings.practice.grading}
        <button
          class="grade good"
          class:ask={app.awaitingGrade}
          class:still={app.settings.display.reducedMotion}
          class:on={app.lastGrade === 'good' && !app.awaitingGrade}
          onclick={() => app.grade('good')}
          disabled={!app.awaitingGrade}
          title={tip('Last pass was good', 'gradeGood')}
          aria-label="G: last pass good">G</button
        >
        <button
          class="grade bad"
          class:ask={app.awaitingGrade}
          class:still={app.settings.display.reducedMotion}
          class:on={app.lastGrade === 'bad' && !app.awaitingGrade}
          onclick={() => app.grade('bad')}
          disabled={!app.awaitingGrade}
          title={tip('Last pass was bad', 'gradeBad')}
          aria-label="B: last pass bad">B</button
        >
      {/if}
    {/if}
    <button class:on={!!app.trainer} aria-pressed={!!app.trainer} onclick={() => app.toggleTrainer()} title={trainerTip} disabled={!app.score}>
      {trainerLabel}
    </button>
    <button
      class="secondary icon"
      class:on={app.statsOpen}
      aria-pressed={app.statsOpen}
      onclick={() => (app.statsOpen = !app.statsOpen)}
      title={tip('Practice stats', 'stats')}
      aria-label="Practice stats"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h16v-2H4zM5 16h3V9H5zm5.5 0h3V4h-3zm5.5 0h3v-5h-3z" /></svg>
    </button>
  </div>

  <div class="group secondary">
    <!-- Icon toggles: the transport has to fit one line at 1280 px. Names live in aria-label and the tooltip. -->
    <button
      class="icon"
      class:on={app.settings.practice.countIn}
      aria-pressed={app.settings.practice.countIn}
      onclick={() => app.toggleCountIn()}
      title={tip('Count-in', 'countIn')}
      aria-label="Count-in"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true"
        ><circle cx="12" cy="13" r="8" fill="none" stroke="currentColor" stroke-width="2" /><path
          d="M11 2h2v3h-2zM11 8h2v5.5l3 2-1.1 1.6L11 14.5z"
        /></svg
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
        ><path d="M9.2 3h5.6l4.4 18H4.8zm1.5 2-3.4 14h9.4l-1-4.1-3.1-3.3 1.4-1.4 1.3 1.3-1.7-6.5z" /><path
          d="m12.3 13.3 6.3-8.9 1.6 1.2-6.3 8.9z"
        /></svg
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
        ><path
          d="M12 3a8 8 0 0 0-8 8v6a3 3 0 0 0 3 3h1v-8H6v-1a6 6 0 0 1 12 0v1h-2v8h1a3 3 0 0 0 3-3v-6a8 8 0 0 0-8-8z"
        /></svg
      >
    </button>
  </div>

  <div class="spacer"></div>

  <div class="group readout" aria-label="Position">
    <span>Bar {app.score ? app.bar + 1 : '–'}{tl ? ` / ${tl.bars.length}` : ''}</span>
    <span class="time">{time}</span>
  </div>

  <div class="group secondary">
    <button onclick={() => app.cycleView()} title={tip('Switch view', 'cycleView')}>{app.view === 'page' ? 'Page' : 'Horizontal'}</button>
    <button class="ghost" onclick={() => (app.helpOpen = true)} title={tip('Keyboard shortcuts', 'help')} aria-label="Keyboard shortcuts">?</button>
    <button class="ghost" onclick={() => (app.settingsOpen = true)} title="Settings" aria-label="Settings">
      <svg viewBox="0 0 24 24" aria-hidden="true"
        ><path
          d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Zm8.6 4.9-1.9-.3a6.9 6.9 0 0 1-.6 1.5l1.1 1.6-1.5 1.5-1.6-1.1c-.5.3-1 .5-1.5.6l-.3 1.9h-2.1l-.3-1.9a6.9 6.9 0 0 1-1.5-.6l-1.6 1.1-1.5-1.5 1.1-1.6a6.9 6.9 0 0 1-.6-1.5l-1.9-.3v-2.1l1.9-.3c.1-.5.3-1 .6-1.5L5.3 7.3l1.5-1.5 1.6 1.1c.5-.3 1-.5 1.5-.6l.3-1.9h2.1l.3 1.9c.5.1 1 .3 1.5.6l1.6-1.1 1.5 1.5-1.1 1.6c.3.5.5 1 .6 1.5l1.9.3v2.1Z"
        /></svg
      >
    </button>
  </div>

  {#if app.practiceMode}
    <button class="ghost" onclick={() => app.togglePracticeMode()} title={tip('Leave practice mode', 'practiceMode')}>
      Exit practice mode
    </button>
  {/if}
</header>

<style>
  .transport {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    flex-wrap: wrap;
  }
  .group {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .spacer {
    flex: 1;
  }
  .icon {
    width: 34px;
    height: 32px;
    padding: 0;
    display: grid;
    place-items: center;
  }
  /* Long section names must not push the bar onto a second line mid-practice. */
  .clip {
    display: block;
    max-width: 116px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sections {
    max-width: 136px;
  }
  .minimal .secondary {
    display: none;
  }
  .play {
    width: 40px;
    height: 36px;
    background: var(--accent);
    color: var(--accent-text);
    border-color: transparent;
  }
  .play:hover:not(:disabled) {
    filter: brightness(1.08);
    background: var(--accent);
  }
  svg {
    width: 18px;
    height: 18px;
    fill: currentColor;
    display: block;
  }
  .value {
    min-width: 84px;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  .value.small {
    min-width: 44px;
    color: var(--text-dim);
  }
  .value small {
    color: var(--text-dim);
  }
  .grade {
    min-width: 30px;
    font-weight: 600;
  }
  .grade.ask {
    border-color: var(--accent);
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
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 45%, transparent);
    }
  }
  .pass.ask {
    color: var(--accent);
    font-weight: 600;
  }
  .grade.good.on {
    background: var(--good);
    color: var(--bg);
  }
  .grade.bad.on {
    background: var(--danger);
    color: var(--bg);
  }
  .pass {
    min-width: 50px;
  }
  .readout {
    gap: 8px;
    color: var(--text-dim);
    font-variant-numeric: tabular-nums;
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
</style>
