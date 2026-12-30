<script lang="ts">
  import { onMount } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { sectionLabel } from '../player/timeline.ts';
  import { partVar } from '../theme/partColor.ts';
  import { STRIKE_AT } from '../views/highwayGeometry.ts';
  import { HighwayRenderer } from '../views/highwayGl.ts';
  import type { NoteTrack } from '../views/noteTrack.ts';

  let { app }: { app: App } = $props();

  const trackIndex = $derived(app.mixer.find((m) => m.shown && !m.isPercussion)?.index ?? -1);
  const track = $derived.by<NoteTrack | null>(() => {
    void app.score;
    return trackIndex >= 0 ? (app.player?.noteTrack(trackIndex) ?? null) : null;
  });

  /** The part that plays: its name lies at the strike line, on its colour. */
  const part = $derived(app.timeline?.bars[app.bar]?.sectionIndex ?? -1);

  let canvas = $state<HTMLCanvasElement>();
  let wrap = $state<HTMLDivElement>();
  let renderer: HighwayRenderer | null = null;
  let failed = $state('');
  let raf = 0;
  let latency = 0;
  let uploaded: NoteTrack | null | undefined;
  let themeKey = '';

  $effect(() => {
    latency = app.autoLatencyMs + app.settings.audio.latencyOffsetMs;
  });

  function colors() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n: string) => cs.getPropertyValue(n).trim();
    return { bg: v('--page'), lane: v('--frame'), line: v('--line'), ink: v('--ink') };
  }

  function frame() {
    const r = renderer;
    if (r && wrap) {
      const rect = wrap.getBoundingClientRect();
      r.resize(rect.width, rect.height, devicePixelRatio);
      if (uploaded !== track) {
        uploaded = track;
        r.setSong(track, app.timeline);
      }
      const theme = document.documentElement.dataset.theme ?? '';
      if (theme !== themeKey) {
        themeKey = theme;
        r.setColors(colors());
      }
      const ms = app.clock.heard(latency);
      r.draw(ms, app.speed);
    }
    raf = requestAnimationFrame(frame);
  }

  onMount(() => {
    if (!canvas) return;
    try {
      renderer = new HighwayRenderer(canvas);
      (window as unknown as { highway?: HighwayRenderer }).highway = renderer;
    } catch (e) {
      failed = e instanceof Error ? e.message : String(e);
      return;
    }
    const lost = (e: Event) => {
      e.preventDefault();
      failed = 'The graphics context was lost.';
      cancelAnimationFrame(raf);
    };
    canvas.addEventListener('webglcontextlost', lost);
    raf = requestAnimationFrame(frame);
    return () => {
      canvas?.removeEventListener('webglcontextlost', lost);
      cancelAnimationFrame(raf);
      renderer?.dispose();
      renderer = null;
    };
  });
</script>

<div class="highway" bind:this={wrap}>
  <canvas bind:this={canvas} aria-hidden="true"></canvas>
  <p class="sr-only" role="status">
    {track ? `Highway view: ${track.beats.length} chords and notes. Use the Page view to read the tab.` : ''}
  </p>
  {#if failed}
    <div class="problem" role="alert">
      <strong>The highway view needs WebGL 2.</strong>
      <span>{failed}</span>
      <button onclick={() => app.setView('page')}>Back to Page view</button>
    </div>
  {:else if track && app.timeline && part >= 0}
    <div class="flag" aria-hidden="true" style:top="{STRIKE_AT * 100}%" style:background="var({partVar(app.partColors[part])})">{sectionLabel(app.timeline, part)}</div>
  {:else if !track}
    <p class="empty">Show a guitar or bass track to see its highway.</p>
  {/if}
</div>

<style>
  .highway {
    position: absolute;
    inset: 0;
    background: var(--page);
    z-index: 3;
  }
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    display: block;
  }
  .flag {
    position: absolute;
    left: 18px;
    max-width: calc(100% - 36px);
    overflow: hidden;
    margin-top: 14px;
    padding: 0 12px;
    border-radius: 7px;
    color: var(--on-paint);
    font-size: 17px;
    font-weight: 700;
    line-height: 32px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* Under the notes, which reach the left edge there. */
  @media (max-width: 599px) {
    .flag {
      margin-top: 46px;
    }
  }
  .empty,
  .problem {
    position: absolute;
    top: 16px;
    left: 16px;
    right: 16px;
    margin: 0;
    padding: 12px 16px;
    background: var(--frame);
    color: var(--dim);
    border-radius: 14px;
  }
  .problem {
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: flex-start;
    color: var(--ink);
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    margin: 0;
  }
</style>
