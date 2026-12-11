<script lang="ts">
  import { onMount } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { HighwayRenderer } from '../views/highwayGl.ts';
  import type { NoteTrack } from '../views/noteTrack.ts';

  let { app }: { app: App } = $props();

  const trackIndex = $derived(app.mixer.find((m) => m.shown && !m.isPercussion)?.index ?? -1);
  const track = $derived.by<NoteTrack | null>(() => {
    void app.score;
    return trackIndex >= 0 ? (app.player?.noteTrack(trackIndex) ?? null) : null;
  });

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
    return { bg: v('--bg'), lane: v('--surface'), line: v('--border'), accent: v('--accent') };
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
      const ms = Math.max(0, app.clock.now() - (app.clock.isPlaying ? latency : 0));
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
  {:else if !track}
    <p class="empty">Show a guitar or bass track to see its highway.</p>
  {/if}
</div>

<style>
  .highway {
    position: absolute;
    inset: 0;
    background: var(--bg);
    z-index: 3;
  }
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    display: block;
  }
  .empty,
  .problem {
    position: absolute;
    top: 16px;
    left: 16px;
    right: 16px;
    margin: 0;
    padding: 12px 16px;
    border-radius: 8px;
    background: var(--surface);
    border: 1px solid var(--border);
    color: var(--text-dim);
  }
  .problem {
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: flex-start;
    color: var(--text);
    border-color: var(--danger);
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
