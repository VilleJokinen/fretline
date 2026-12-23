<script lang="ts">
  import { onMount } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { barIndexAtMs, sectionLabel, sectionRepeat, sectionSpans, type Timeline } from '../player/timeline.ts';

  let { app }: { app: App } = $props();

  const tl = $derived(app.score ? app.timeline : null);
  const spans = $derived(tl ? sectionSpans(tl) : []);
  const current = $derived(tl?.bars[app.bar]?.sectionIndex ?? -1);
  const repeat = $derived(tl ? sectionRepeat(tl, app.bar) : null);

  const pct = (x: number) => `${(x * 100).toFixed(3)}%`;
  const barsText = (a: number, b: number) => (a === b ? `bar ${a + 1}` : `bars ${a + 1}–${b + 1}`);
  function frac(t: Timeline, first: number, last: number): [number, number] {
    const total = t.totalMs || 1;
    return [(t.bars[first]?.startMs ?? 0) / total, (t.bars[last]?.endMs ?? 0) / total];
  }

  const loopBox = $derived.by(() => {
    const l = app.loop;
    if (!tl || !l) return null;
    return frac(tl, l.firstBar, l.lastBar);
  });

  // The playhead moves a few times a second, not per frame, like the time readout.
  let head = $state(0);
  onMount(() => {
    const id = setInterval(() => {
      const total = app.timeline?.totalMs ?? 0;
      head = total > 0 ? Math.min(1, app.clock.now() / total) : 0;
    }, 100);
    return () => clearInterval(id);
  });

  // Click a section to pick it as the loop; drag across the bar to pick any range. The Loop button turns looping on.
  let track = $state<HTMLElement>();
  let drag = $state<{ from: number; to: number; x: number; moved: boolean } | null>(null);
  let suppressClick = false;

  function barAt(clientX: number): number {
    if (!tl || !track) return 0;
    const r = track.getBoundingClientRect();
    const f = Math.max(0, Math.min(0.9999, (clientX - r.left) / r.width));
    return barIndexAtMs(tl, f * tl.totalMs);
  }
  function onDown(e: PointerEvent) {
    if (e.button !== 0 || !tl) return;
    const b = barAt(e.clientX);
    drag = { from: b, to: b, x: e.clientX, moved: false };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
  }
  function onMove(e: PointerEvent) {
    if (!drag) return;
    const moved = drag.moved || Math.abs(e.clientX - drag.x) > 4;
    drag = { ...drag, to: barAt(e.clientX), moved };
  }
  function onUp() {
    window.removeEventListener('pointermove', onMove);
    const d = drag;
    drag = null;
    if (d?.moved) {
      suppressClick = true;
      app.setLoop(d.from, d.to, !!app.loop?.enabled);
      setTimeout(() => (suppressClick = false));
    }
  }
  function pick(i: number) {
    if (suppressClick || !tl) return;
    const s = spans[i];
    if (!s) return;
    if (s.sectionIndex >= 0) app.loopSection(s.sectionIndex);
    else {
      app.setLoop(s.firstBar, s.lastBar, !!app.loop?.enabled);
      app.seekBar(s.firstBar);
    }
  }
  const dragBox = $derived(drag?.moved && tl ? frac(tl, Math.min(drag.from, drag.to), Math.max(drag.from, drag.to)) : null);
  const looping = $derived(!!app.loop?.enabled);
  const label = (i: number) => {
    const s = spans[i]!;
    return s.sectionIndex >= 0 ? sectionLabel(tl!, s.sectionIndex) : '';
  };
</script>

{#if tl && spans.length}
  <!-- svelte-ignore a11y_no_static_element_interactions: dragging is a pointer shortcut; each section is a button for the keyboard. -->
  <div class="sections" role="group" aria-label="Sections: click one to pick it for the loop, or drag across bars" bind:this={track} onpointerdown={onDown}>
    {#each spans as s, i (i)}
      {@const name = label(i)}
      <button
        class="span"
        data-space-plays
        class:lead={s.sectionIndex < 0}
        class:current={s.sectionIndex === current}
        style:left={pct(s.start)}
        style:width={pct(s.end - s.start)}
        onclick={() => pick(i)}
        title="{looping ? 'Loop' : 'Go to'} {name || 'the bars before the first section'} ({barsText(s.firstBar, s.lastBar)}){looping ? '' : ', then press Loop to repeat it'}"
        aria-label="{looping ? 'Loop' : 'Pick'} {name || 'lead-in'}, {barsText(s.firstBar, s.lastBar)}"
      >
        <span class="name">{name}{s.sectionIndex === current && repeat ? ` · ${repeat.repeat}/${repeat.of}` : ''}</span>
      </button>
    {/each}
    {#if loopBox}
      <div class="loop" class:off={!app.loop?.enabled} style:left={pct(loopBox[0])} style:width={pct(loopBox[1] - loopBox[0])} aria-hidden="true"></div>
    {/if}
    {#if dragBox}
      <div class="loop drag" style:left={pct(dragBox[0])} style:width={pct(dragBox[1] - dragBox[0])} aria-hidden="true"></div>
    {/if}
    <div class="head" style:left={pct(head)} aria-hidden="true"></div>
  </div>
{/if}

<style>
  .sections {
    position: relative;
    height: 26px;
    touch-action: none;
    user-select: none;
  }
  .span {
    position: absolute;
    top: 0;
    bottom: 0;
    padding: 0 8px;
    border: 0;
    border-left: 2px solid var(--surface);
    border-radius: 4px;
    background: color-mix(in srgb, var(--section) 14%, var(--surface));
    color: color-mix(in srgb, var(--section) 55%, var(--text));
    font-size: 12px;
    text-align: left;
    overflow: hidden;
  }
  .span:hover:not(:disabled) {
    background: color-mix(in srgb, var(--section) 24%, var(--surface));
  }
  .span.lead {
    background: var(--surface2);
  }
  .span.current {
    color: var(--text);
    font-weight: 600;
  }
  .name {
    display: block;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .loop {
    position: absolute;
    top: 0;
    bottom: 0;
    border: 2px solid var(--accent);
    border-radius: 5px;
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    pointer-events: none;
  }
  .loop.off {
    border-style: dashed;
    background: none;
    opacity: 0.6;
  }
  .loop.drag {
    border-style: dashed;
  }
  @media (pointer: coarse) {
    .sections {
      height: 44px;
    }
    /* Chips are sized to the song's timing, so the global 44 px minimum width can't apply. */
    .span {
      min-width: 0;
    }
  }
  .head {
    position: absolute;
    top: -3px;
    bottom: -3px;
    width: 2px;
    margin-left: -1px;
    border-radius: 1px;
    background: var(--accent);
    pointer-events: none;
  }
</style>
