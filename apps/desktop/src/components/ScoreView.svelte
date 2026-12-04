<script lang="ts">
  import { onMount } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { barIndexAtTick, msToTick } from '../player/timeline.ts';

  let { app }: { app: App } = $props();

  let scroller: HTMLDivElement;
  let host: HTMLDivElement;
  let cursorEl: HTMLDivElement;
  let barEl: HTMLDivElement;
  let nextEl: HTMLDivElement;
  let loopLayer: HTMLDivElement;

  // Plain copies of reactive values the frame loop needs; no proxy reads per frame.
  let latency = 0;
  let horizontal = false;
  let reducedMotion = false;
  let forceRemeasure = true;

  $effect(() => {
    latency = app.autoLatencyMs + app.settings.audio.latencyOffsetMs;
    reducedMotion = app.settings.display.reducedMotion;
  });
  $effect(() => {
    horizontal = app.view === 'horizontal';
  });

  function place(el: HTMLElement, r: { x: number; y: number; w: number; h: number } | null) {
    if (!r) {
      el.style.display = 'none';
      return;
    }
    el.style.display = 'block';
    el.style.transform = `translate(${r.x}px, ${r.y}px)`;
    el.style.width = `${r.w}px`;
    el.style.height = `${r.h}px`;
  }

  // Loop range tint: one rectangle per written bar in the range.
  $effect(() => {
    const loop = app.loop;
    void app.renderVersion;
    const tl = app.timeline;
    const p = app.player;
    loopLayer.replaceChildren();
    if (!loop || !tl || !p) return;
    const seen = new Set<number>();
    for (let i = loop.firstBar; i <= loop.lastBar; i++) {
      const mb = tl.bars[i]?.masterBarIndex;
      if (mb === undefined || seen.has(mb)) continue;
      seen.add(mb);
      const b = p.barBounds(mb);
      if (!b) continue;
      const el = document.createElement('div');
      el.className = loop.enabled ? 'loop' : 'loop off';
      place(el, { x: b.bar.x, y: b.system.y, w: b.bar.w, h: b.system.h });
      loopLayer.append(el);
    }
  });

  $effect(() => {
    void app.renderVersion;
    forceRemeasure = true;
  });

  function ensureVisible(sys: { y: number; h: number }) {
    const top = scroller.scrollTop;
    const view = scroller.clientHeight;
    const margin = Math.min(80, view * 0.1);
    if (sys.y < top + margin || sys.y + sys.h > top + view - margin) {
      scroller.scrollTo({ top: Math.max(0, sys.y - view * 0.2), behavior: reducedMotion ? 'auto' : 'smooth' });
    }
  }

  onMount(() => {
    app.attach(host);
    void app.start();

    let raf = 0;
    let lastBar = -1;
    let lastSystemY = -1;

    const frame = () => {
      raf = requestAnimationFrame(frame);
      const tl = app.timeline;
      const p = app.player;
      if (!tl || !p || !tl.bars.length) {
        cursorEl.style.display = 'none';
        return;
      }
      const ms = Math.max(0, app.clock.now() - (app.clock.isPlaying ? latency : 0));
      const tick = msToTick(tl, ms);
      const c = p.cursorAt(tick);
      if (!c) {
        cursorEl.style.display = 'none';
        return;
      }
      cursorEl.style.display = 'block';
      cursorEl.style.transform = `translate(${c.x}px, ${c.y}px)`;
      cursorEl.style.height = `${c.h}px`;

      const bi = barIndexAtTick(tl, tick);
      if (bi !== lastBar || forceRemeasure) {
        forceRemeasure = false;
        lastBar = bi;
        if (app.bar !== bi) app.bar = bi;
        const cur = p.barBounds(tl.bars[bi]!.masterBarIndex);
        const nextBar = tl.bars[bi + 1];
        const nxt = nextBar ? p.barBounds(nextBar.masterBarIndex) : null;
        place(barEl, cur && { x: cur.bar.x, y: cur.system.y, w: cur.bar.w, h: cur.system.h });
        place(nextEl, nxt && { x: nxt.bar.x, y: nxt.system.y, w: nxt.bar.w, h: nxt.system.h });
        if (cur && !horizontal && cur.system.y !== lastSystemY) {
          lastSystemY = cur.system.y;
          ensureVisible(cur.system);
        }
      }
      if (horizontal) {
        const target = c.x - scroller.clientWidth * 0.3;
        if (app.clock.isPlaying || Math.abs(scroller.scrollLeft - target) > scroller.clientWidth * 0.6) {
          scroller.scrollLeft = target;
        }
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      app.player?.destroy();
    };
  });
</script>

<div class="scroller" class:horizontal={app.view === 'horizontal'} bind:this={scroller}>
  <div class="stage">
    <div class="layer" bind:this={loopLayer}></div>
    <div class="tint next" bind:this={nextEl}></div>
    <div class="tint current" bind:this={barEl}></div>
    <div class="host" bind:this={host}></div>
    <div class="cursor" bind:this={cursorEl}></div>
  </div>
</div>

<style>
  .scroller {
    position: relative;
    overflow: auto;
    height: 100%;
    contain: strict;
  }
  .stage {
    position: relative;
    min-height: 100%;
  }
  .host {
    position: relative;
  }
  .layer,
  .tint,
  .cursor {
    position: absolute;
    top: 0;
    left: 0;
    pointer-events: none;
    will-change: transform;
  }
  .layer {
    inset: 0;
  }
  .tint {
    display: none;
    border-radius: 3px;
  }
  .tint.current {
    background: var(--bar-tint);
  }
  .tint.next {
    background: var(--next-bar-tint);
  }
  .layer :global(.loop) {
    position: absolute;
    top: 0;
    left: 0;
    background: var(--loop-tint);
    border-top: 2px solid var(--accent);
  }
  .layer :global(.loop.off) {
    background: none;
    border-top-style: dashed;
    opacity: 0.6;
  }
  .cursor {
    display: none;
    width: 3px;
    margin-left: -1px;
    background: var(--cursor);
    border-radius: 2px;
    z-index: 2;
  }
  /* alphaTab's own cursor and highlight are replaced by the latency-compensated overlay. */
  .host :global(.at-cursor-bar),
  .host :global(.at-cursor-beat) {
    display: none !important;
  }
  .host :global(.at-selection div) {
    background: var(--loop-tint) !important;
  }
</style>
