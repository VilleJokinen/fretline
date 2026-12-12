<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { barIndexAtTick, msToTick, sectionLabel, sectionRepeat } from '../player/timeline.ts';
  import { beatInBar, countInAt, countInBeatMs, stageZoom } from '../practice/stage.ts';
  import { bindingLabel, DEFAULT_SHORTCUTS, type Action } from '../shortcuts/shortcuts.ts';

  // Practice mode read from about a metre away, hands on the guitar: where am I, how fast,
  // which beat, and the two grade switches. Like the display and footswitches of a pedal.
  let { app }: { app: App } = $props();

  const key = (a: Action) => bindingLabel(app.settings.shortcuts[a] ?? DEFAULT_SHORTCUTS[a]);

  const tl = $derived(app.score ? app.timeline : null);
  const bar = $derived(tl?.bars[app.bar] ?? null);
  const section = $derived.by(() => {
    if (!tl || !bar) return null;
    if (bar.sectionIndex < 0) return { name: app.current?.title ?? '', repeat: null };
    // "Riff ×4" names the repeat count; the pass under way goes on the line below.
    return { name: sectionLabel(tl, bar.sectionIndex).replace(/ ×\d+$/, ''), repeat: sectionRepeat(tl, app.bar) };
  });
  const looping = $derived(!!app.loop?.enabled && !!tl);
  const grading = $derived(looping && app.recordsStats && app.settings.practice.grading);
  const asking = $derived(grading && app.awaitingGrade);

  // ── Beat and count-in, from the playback clock ─────────────────────────
  // Plain copies for the frame loop; reactive state is written only when the beat changes.
  let latency = 0;
  $effect(() => {
    latency = app.autoLatencyMs + app.settings.audio.latencyOffsetMs;
  });

  /** The lit beat: 0-based, of `beats`; `count` while the count-in plays. Null when stopped. */
  let lit = $state<{ beat: number; beats: number; count: boolean } | null>(null);
  /** Beat length in ms, so the lamp's fade lasts one beat. */
  let beatMs = $state(500);
  const idleBeats = $derived(bar ? beatInBar(bar, bar.startTick).beats : 4);
  const beats = $derived(lit?.beats ?? idleBeats);

  onMount(() => {
    let raf = 0;
    let countFrom: number | null = null;
    let count = { beats: 4, ms: 500 };
    const show = (next: typeof lit) => {
      if (next?.beat === lit?.beat && next?.beats === lit?.beats && next?.count === lit?.count) return;
      lit = next;
    };
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const t = app.timeline;
      const p = app.player;
      if (!t || !p || !t.bars.length) return show(null);
      if (p.countingIn) {
        // The song clock stands still during a count-in: time it from when it began.
        if (countFrom === null) {
          countFrom = performance.now();
          const b = t.bars[barIndexAtTick(t, msToTick(t, app.clock.now()))]!;
          count = { beats: b.timeSignature[0], ms: countInBeatMs(b.tempo, b.timeSignature[1], app.clock.playbackSpeed) };
          beatMs = count.ms;
        }
        const c = countInAt(performance.now() - countFrom - latency, count.beats, count.ms);
        return show(c && { beat: c.beat, beats: c.beats, count: true });
      }
      countFrom = null;
      if (!app.clock.isPlaying) return show(null);
      const tick = msToTick(t, Math.max(0, app.clock.now() - latency));
      const b = t.bars[barIndexAtTick(t, tick)]!;
      const at = beatInBar(b, tick);
      beatMs = countInBeatMs(b.tempo, b.timeSignature[1], app.clock.playbackSpeed);
      show({ beat: at.beat, beats: at.beats, count: false });
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  });

  // ── Zoom fit ───────────────────────────────────────────────────────────
  let stageH = $state(0);
  let bandH = $state(0);
  let fitKey = '';
  $effect(() => {
    void app.renderVersion;
    const manual = app.stageZoomManual;
    const busy = app.rendering;
    const view = app.view;
    const free = stageH - bandH;
    const id = app.current?.id;
    untrack(() => {
      if (manual) fitKey = '';
      if (manual || busy || view === 'highway' || !app.score || free <= 0) return;
      const t = app.timeline;
      const b = t?.bars[app.bar] ?? t?.bars[0];
      const system = b && app.player?.barBounds(b.masterBarIndex)?.system;
      if (!system) return;
      const k = `${id}|${view}|${Math.round(free)}`;
      if (k !== fitKey) {
        fitKey = k;
        const z = stageZoom({ zoom: app.zoom, systemHeight: system.h, available: free });
        if (z !== app.zoom) app.setStageZoom(z);
      } else if (system.h > free && app.zoom > 0.5) {
        // Rendered taller than measured: one step down until it fits.
        app.setStageZoom(app.zoom - 0.1);
      }
    });
  });
</script>

<!-- The band: readouts and switches at the top, where the eye already is. -->
<section class="band" aria-label="Stage" bind:offsetHeight={bandH}>
  <div class="window where">
    <span class="name" title={section?.name}>{section?.name || '–'}</span>
    <span class="sub">
      {#if section?.repeat}<span>×{section.repeat.of} · {section.repeat.repeat}/{section.repeat.of}</span>{/if}
      {#if looping}<span class="loop">Looping{#if app.recordsStats && app.passCount} · {app.passCount} {app.passCount === 1 ? 'pass' : 'passes'}{/if}</span>{/if}
    </span>
  </div>

  <div class="window" aria-label="Position">
    <span class="lbl">Bar</span>
    <span class="num">{tl ? app.bar + 1 : '–'}</span>
    <span class="of">/ {tl?.bars.length ?? '–'}</span>
  </div>

  <div class="window" aria-label="Speed">
    <span class="num">{Math.round(app.speed * 100)}<span class="unit">%</span></span>
    <span class="stack">
      <span class="of">{app.effectiveBpm() || '–'} BPM</span>
      {#if app.trainer && app.trainerCfg}<span class="of trainer">→ {Math.round(app.trainerCfg.target * 100)} %</span>{/if}
    </span>
  </div>

  <div class="window lamps" class:still={app.reducedMotion} style:--beat-ms="{beatMs}ms" role="img" aria-label="Beat">
    {#each { length: beats } as _, i (i)}
      {#key lit?.beat === i ? `${lit.count}${lit.beat}${lit.beats}` : 'off'}
        <span class="lamp" class:down={i === 0} class:on={lit?.beat === i} class:counting={lit?.count}></span>
      {/key}
    {/each}
  </div>

  {#if grading}
    <div class="switches" role="group" aria-label="Grade the last pass">
      <button class="switch good" class:ask={asking} class:on={!asking && app.lastGrade === 'good'} disabled={!asking} onclick={() => app.grade('good')}>
        <span class="led" aria-hidden="true"></span>
        <span class="word">Good</span>
        <kbd>{key('gradeGood')}</kbd>
      </button>
      <button class="switch again" class:ask={asking} class:on={!asking && app.lastGrade === 'bad'} disabled={!asking} onclick={() => app.grade('bad')}>
        <span class="led" aria-hidden="true"></span>
        <span class="word">Again</span>
        <kbd>{key('gradeBad')}</kbd>
      </button>
    </div>
  {/if}

  {#if app.view !== 'highway'}
    <div class="zoom" role="group" aria-label="Zoom">
      <button class="ghost" onclick={() => app.setZoom(app.zoom - 0.1)} aria-label="Zoom out">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" /></svg>
      </button>
      {#if app.stageZoomManual}
        <button class="ghost fit" onclick={() => app.fitStageZoom()} title="Fit the score to the stage again">Fit</button>
      {:else}
        <span class="value" title="Fitted to the stage">{Math.round(app.zoom * 100)} %</span>
      {/if}
      <button class="ghost" onclick={() => app.setZoom(app.zoom + 0.1)} aria-label="Zoom in">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M12 5v14" /></svg>
      </button>
    </div>
  {/if}
</section>

<!-- Over the score: the count-in, too big to miss. -->
<div class="over" bind:clientHeight={stageH} aria-hidden="true">
  {#if lit?.count}
    <div class="count" class:still={app.reducedMotion}>
      {#key lit.beat}<span class="numeral">{lit.beat + 1}</span>{/key}
      <span class="ticks">
        {#each { length: lit.beats } as _, i (i)}<span class="tick" class:on={i <= lit.beat}></span>{/each}
      </span>
    </div>
  {/if}
</div>

<style>
  /* Numerals of a hardware display: a DIN-like face where the system has one. */
  .band,
  .count {
    --stage-num: 'Bahnschrift', 'DIN Alternate', 'DIN', 'Roboto Condensed', 'Arial Narrow', system-ui, sans-serif;
    --stage-big: clamp(34px, 3.9vw, 58px);
    --stage-mid: clamp(24px, 2.7vw, 40px);
    --stage-small: clamp(15px, 1.25vw, 19px);
  }
  .band {
    flex: none;
    display: flex;
    flex-wrap: wrap;
    align-items: stretch;
    gap: 10px;
    padding: 12px 14px;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    position: relative;
    z-index: 6;
  }
  /* Each readout sits in a recessed window, like the display of an amp or pedal. */
  .window {
    display: flex;
    align-items: baseline;
    gap: 10px;
    padding: 8px 18px 10px;
    border-radius: 10px;
    background: var(--bg);
    border: 1px solid var(--border);
    box-shadow: inset 0 2px 5px rgb(0 0 0 / 0.28);
    font-family: var(--stage-num);
    font-variant-numeric: tabular-nums;
    line-height: 1;
    min-width: 0;
  }
  .where {
    flex: 1 1 260px;
    flex-direction: column;
    justify-content: center;
    align-items: flex-start;
    gap: 6px;
  }
  .name {
    max-width: 100%;
    font-size: var(--stage-mid);
    font-weight: 700;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text);
  }
  .sub {
    display: flex;
    gap: 14px;
    font-size: var(--stage-small);
    color: var(--text-dim);
  }
  .sub:empty {
    display: none;
  }
  .loop {
    color: var(--text);
  }
  .loop::before {
    content: '';
    display: inline-block;
    width: 0.55em;
    height: 0.55em;
    margin-right: 0.4em;
    border-radius: 50%;
    background: var(--accent);
    vertical-align: 0.05em;
  }
  .lbl {
    font-size: var(--stage-small);
    font-weight: 600;
    color: var(--text-dim);
  }
  .num {
    font-size: var(--stage-big);
    font-weight: 700;
    letter-spacing: -0.01em;
    color: var(--text);
    align-self: center;
  }
  .unit {
    font-size: 0.55em;
    margin-left: 0.08em;
    color: var(--text-dim);
  }
  .of {
    font-size: var(--stage-small);
    font-weight: 600;
    color: var(--text-dim);
    white-space: nowrap;
  }
  .stack {
    display: flex;
    flex-direction: column;
    gap: 6px;
    align-self: center;
  }
  .trainer {
    color: var(--text);
  }

  /* Beat lamps: the downbeat larger, the lit one in the accent, fading over its beat. */
  .lamps {
    align-items: center;
    gap: clamp(8px, 0.9vw, 14px);
    padding-inline: 20px;
  }
  .lamp {
    width: clamp(16px, 1.5vw, 22px);
    aspect-ratio: 1;
    border-radius: 50%;
    background: var(--surface2);
    border: 1px solid var(--border);
    box-shadow: inset 0 -2px 3px rgb(0 0 0 / 0.25);
  }
  .lamp.down {
    width: clamp(22px, 2.1vw, 30px);
  }
  .lamp.on {
    background: var(--accent);
    border-color: var(--accent);
    box-shadow: inset 0 2px 3px rgb(255 255 255 / 0.35);
    animation: lamp var(--beat-ms) cubic-bezier(0.16, 1, 0.3, 1) forwards;
  }
  .lamp.on.counting {
    background: var(--text);
    border-color: var(--text);
  }
  @keyframes lamp {
    from {
      opacity: 1;
    }
    to {
      opacity: 0.55;
    }
  }

  /* Footswitches: always in their place while grading is on, lit when a pass waits for its grade. */
  .switches {
    display: flex;
    gap: 10px;
  }
  .switch {
    display: grid;
    grid-template-columns: auto auto;
    grid-template-rows: auto auto;
    align-items: center;
    column-gap: 12px;
    row-gap: 4px;
    min-width: clamp(120px, 10vw, 156px);
    padding: 10px 18px;
    border-radius: 12px;
    background: var(--surface2);
    border: 1px solid var(--control-border);
    box-shadow:
      0 3px 6px rgb(0 0 0 / 0.3),
      inset 0 1px 0 rgb(255 255 255 / 0.06);
    font-family: var(--stage-num);
    transition: transform 80ms ease-out;
  }
  .switch:active:not(:disabled) {
    transform: translateY(2px);
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.3);
  }
  /* Waiting switches stay legible: the label dims, no opacity on the text. */
  .switch:disabled {
    opacity: 1;
    border-color: var(--border);
    box-shadow: none;
    background: var(--surface);
  }
  .switch:disabled .word {
    color: var(--text-dim);
  }
  .led {
    grid-row: 1 / span 2;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--surface2);
    border: 1px solid var(--border);
  }
  .word {
    font-size: var(--stage-mid);
    font-weight: 700;
    line-height: 1;
    color: var(--text);
  }
  kbd {
    justify-self: start;
    font: 600 13px/1 var(--mono);
    padding: 3px 6px;
    border: 1px solid var(--border);
    border-radius: 4px;
    color: var(--text-dim);
  }
  .switch.ask {
    border-color: var(--accent);
  }
  .good.ask .led,
  .good.on .led {
    background: var(--good);
    border-color: var(--good);
  }
  .again.ask .led,
  .again.on .led {
    background: var(--danger);
    border-color: var(--danger);
  }

  .zoom {
    display: flex;
    align-items: center;
    gap: 2px;
    margin-left: auto;
    align-self: center;
  }
  .zoom button {
    min-width: 44px;
    height: 44px;
    display: grid;
    place-items: center;
    padding: 0 10px;
  }
  .zoom svg {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
  }
  .zoom .value {
    min-width: 64px;
    text-align: center;
    font-variant-numeric: tabular-nums;
    color: var(--text-dim);
  }
  .zoom .fit {
    min-width: 64px;
    font-weight: 600;
  }
  /* Portrait tablets: keep the band to one row; the zoom readout gives way first. */
  @media (max-width: 900px) {
    .where {
      flex-basis: 150px;
    }
    .window {
      padding-inline: 12px;
    }
    .zoom .value {
      display: none;
    }
  }

  /* Count-in: one numeral the size of a fist, centred on the score. */
  .over {
    position: absolute;
    inset: 0;
    pointer-events: none;
    z-index: 7;
    display: grid;
    place-items: center;
  }
  .count {
    display: grid;
    justify-items: center;
    gap: 18px;
    padding: 18px 48px 26px;
    border-radius: 20px;
    background: color-mix(in srgb, var(--bg) 92%, transparent);
    border: 1px solid var(--border);
    box-shadow: 0 12px 40px rgb(0 0 0 / 0.35);
  }
  .numeral {
    font-family: var(--stage-num);
    font-size: clamp(140px, 26vh, 260px);
    font-weight: 700;
    line-height: 0.9;
    font-variant-numeric: tabular-nums;
    color: var(--text);
    animation: numeral 260ms cubic-bezier(0.16, 1, 0.3, 1);
  }
  @keyframes numeral {
    from {
      transform: scale(1.14);
      opacity: 0.4;
    }
  }
  .ticks {
    display: flex;
    gap: 14px;
  }
  .tick {
    width: 40px;
    height: 8px;
    border-radius: 4px;
    background: var(--surface2);
  }
  .tick.on {
    background: var(--accent);
  }

  .still .numeral,
  .still .lamp.on {
    animation: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .numeral,
    .lamp.on {
      animation: none;
    }
    .switch {
      transition: none;
    }
  }
</style>
