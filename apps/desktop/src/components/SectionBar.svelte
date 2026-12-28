<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { barIndexAtMs, sectionLabel, sectionRepeat, sectionSpans, type SectionSpan, type Timeline } from '../player/timeline.ts';
  import { partLineVar, partVar } from '../theme/partColor.ts';
  import Avatar from '../ui/Avatar.svelte';

  let { app }: { app: App } = $props();

  const tl = $derived(app.score ? app.timeline : null);
  const spans = $derived(tl ? sectionSpans(tl) : []);
  const current = $derived(tl?.bars[app.bar]?.sectionIndex ?? -1);
  const repeat = $derived(tl ? sectionRepeat(tl, app.bar) : null);

  /** Shares of the song as shares of the map's width. */
  const pct = (x: number) => `${(x * 100).toFixed(3)}%`;
  const barsText = (a: number, b: number) => (a === b ? `bar ${a + 1}` : `bars ${a + 1}–${b + 1}`);
  function frac(t: Timeline, first: number, last: number): [number, number] {
    const total = t.totalMs || 1;
    return [(t.bars[first]?.startMs ?? 0) / total, (t.bars[last]?.endMs ?? 0) / total];
  }

  /** Where a frame around played bars goes, 4 px outside them. Blocks end 3 px before the next one starts. */
  function frame(first: number, last: number): { left: string; width: string } {
    const [a, b] = frac(tl!, first, last);
    const gap = spans.some((s, i) => s.lastBar === last && i < spans.length - 1) ? 3 : 0;
    return { left: `calc(${pct(a)} - 4px)`, width: `calc(${pct(b - a)} + ${8 - gap}px)` };
  }
  const loop = $derived(app.loop && tl ? app.loop : null);
  const looping = $derived(!!loop?.enabled);
  /** Full colour: what is looped; without a loop, the part being played. */
  const isFull = (s: SectionSpan) =>
    s.sectionIndex >= 0 && (loop?.enabled ? s.firstBar <= loop.lastBar && s.lastBar >= loop.firstBar : s.sectionIndex === current);

  // The playhead is moved straight on the element, a few times a second: it is one pixel or less at a time.
  let head = $state<HTMLElement>();
  onMount(() => {
    let at = -1;
    let el: HTMLElement | undefined;
    const id = setInterval(() => {
      const total = app.timeline?.totalMs ?? 0;
      const now = total > 0 ? Math.min(1, app.clock.now() / total) : 0;
      if (!head || (now === at && el === head)) return;
      at = now;
      el = head;
      // Its box is as wide as the map, so this is a share of the map.
      head.style.transform = `translateX(${pct(now)})`;
    }, 100);
    return () => clearInterval(id);
  });

  // How close each part is to full speed: read once when the song opens and again after a graded pass.
  let clean = $state.raw<ReadonlyMap<string, number>>(new Map());
  // While you write, the map says only what is where.
  const cleanFor = $derived(tl && !app.editing && app.recordsStats && !app.proFeaturesLocked ? (app.current?.id ?? null) : null);
  let cleanSong: string | null = null;
  $effect(() => {
    void app.gradedVersion;
    const id = cleanFor;
    if (id !== cleanSong) clean = new Map();
    cleanSong = id;
    if (!id) return;
    let gone = false;
    untrack(() => app.loadCleanSpeeds())
      .then((c) => {
        if (!gone) clean = c;
      })
      .catch((e) => console.error('reading clean speeds failed', e));
    return () => (gone = true);
  });
  const cleanOf = (s: SectionSpan) => (cleanFor ? app.cleanShare(clean, s.sectionIndex) : null);

  // Bandmates in a shared song: where each one's caret is.
  const mates = $derived.by(() => {
    const song = app.songData;
    if (!tl || !song || app.current?.source !== 'shared') return [];
    return app.shared.bandCarets(song).flatMap(({ member, caret }) => {
      const b = tl.bars.find((x) => x.masterBarIndex === caret.bar);
      return b ? [{ member, at: (b.startMs + b.endMs) / 2 / (tl.totalMs || 1) }] : [];
    });
  });

  // A song without parts is one block with a number every four bars; fewer when they would run into each other.
  let width = $state(0);
  const numbers = $derived.by(() => {
    if (!tl || tl.sections.length) return [];
    let step = 4;
    while (width && (tl.bars.length / step) * 32 > width) step *= 2;
    const all = tl.bars.filter((_, i) => i % step === 0).map((b) => ({ bar: b.index + 1, at: b.startMs / (tl.totalMs || 1) }));
    // The last one can start too close to the end to fit.
    return all.filter((n) => !width || n.bar === 1 || n.at * width + 34 <= width);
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
  const dragged = $derived(drag?.moved && tl ? [Math.min(drag.from, drag.to), Math.max(drag.from, drag.to)] : null);
  const label = (s: SectionSpan) => (s.sectionIndex >= 0 ? sectionLabel(tl!, s.sectionIndex) : '');
  const spoken = (s: SectionSpan) => label(s) || (tl!.sections.length ? 'lead-in' : 'the whole song');
</script>

{#if tl && spans.length}
  <!-- svelte-ignore a11y_no_static_element_interactions: dragging is a pointer shortcut; each section is a button for the keyboard. -->
  <div
    class="sections"
    role="group"
    aria-label="Sections: click one to pick it for the loop, or drag across bars"
    bind:this={track}
    bind:clientWidth={width}
    onpointerdown={onDown}
  >
    {#each spans as s, i (i)}
      {@const name = label(s)}
      {@const speed = cleanOf(s)}
      {@const percent = speed ? Math.round(speed * 100) : 0}
      <button
        class="span"
        data-space-plays
        class:full={isFull(s)}
        class:last={i === spans.length - 1}
        style:left={pct(s.start)}
        style:--share={pct(s.end - s.start)}
        style:--paint="var({partVar(app.partColors[s.sectionIndex])})"
        style:--paint-line="var({partLineVar(app.partColors[s.sectionIndex])})"
        onclick={() => pick(i)}
        title="{looping ? 'Loop' : 'Go to'} {name || (tl.sections.length ? 'the bars before the first section' : 'the whole song')} ({barsText(s.firstBar, s.lastBar)}){speed ? `, clean at ${percent} %` : ''}{looping ? '' : ', then press Loop to repeat it'}"
        aria-label="{looping ? 'Loop' : 'Pick'} {spoken(s)}, {barsText(s.firstBar, s.lastBar)}{speed ? `, clean at ${percent} %` : ''}"
      >
        <span class="top">
          <span class="name">{name}{s.sectionIndex === current && repeat ? ` · ${repeat.repeat}/${repeat.of}` : ''}</span>
          {#if speed}<small>{percent} %</small>{/if}
        </span>
        {#if speed}<span class="clean"><span style:width="{Math.min(100, percent)}%"></span></span>{/if}
      </button>
    {/each}
    {#each numbers as n (n.bar)}<span class="number" style:left={pct(n.at)} aria-hidden="true">{n.bar}</span>{/each}
    {#if loop}
      {@const f = frame(loop.firstBar, loop.lastBar)}
      <div class="loop" class:off={!loop.enabled} style:left={f.left} style:width={f.width} aria-hidden="true"></div>
    {/if}
    {#if dragged}
      {@const f = frame(dragged[0]!, dragged[1]!)}
      <div class="loop off" style:left={f.left} style:width={f.width} aria-hidden="true"></div>
    {/if}
    <div class="run" bind:this={head} aria-hidden="true"><div class="head"></div></div>
    {#each mates as { member, at } (member.id)}
      <span class="mate" style:left={pct(at)} aria-hidden="true"><Avatar name={member.name || 'Bandmate'} color={member.color} size={22} said /></span>
    {/each}
  </div>
{/if}

<style>
  .sections {
    position: relative;
    height: 48px;
    touch-action: none;
    user-select: none;
  }
  .span {
    position: absolute;
    top: 0;
    bottom: 0;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 6px;
    width: max(2px, var(--share) - 3px);
    min-width: 0;
    padding: 0;
    border: 0;
    border-radius: 7px;
    background: color-mix(in oklab, var(--paint) var(--map-quiet), var(--frame));
    color: var(--ink);
    font-size: 14px;
    font-weight: 700;
    line-height: 1.3;
    text-align: left;
    overflow: hidden;
    container-type: inline-size;
  }
  .span.last {
    width: max(2px, var(--share));
  }
  .span:hover:not(:disabled) {
    background: color-mix(in oklab, var(--paint) calc(var(--map-quiet) + 8%), var(--frame));
  }
  .span.full,
  .span.full:hover:not(:disabled) {
    background: var(--paint);
    color: var(--on-paint);
  }
  .top,
  .clean {
    margin: 0 10px;
  }
  /* Inside the block: outside it, the frame of the loop would hide the ring or look like it. */
  .span:focus-visible {
    outline: 2.5px solid currentColor;
    outline-offset: -5.5px;
  }
  .top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 6px;
  }
  .name {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .top small {
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
    opacity: 0.8;
  }
  .clean {
    height: 4px;
    border-radius: 2px;
    background: color-mix(in oklab, var(--ink) 15%, transparent);
    overflow: hidden;
  }
  .clean > span {
    display: block;
    height: 100%;
    border-radius: 2px;
    background: color-mix(in oklab, var(--paint-line) 92%, var(--ink));
  }
  .full .clean {
    background: color-mix(in oklab, var(--on-paint) 20%, transparent);
  }
  .full .clean > span {
    background: color-mix(in oklab, var(--on-paint) 78%, transparent);
  }
  /* A narrow block keeps as much of its name as there is room for; the bar under it still shows how far it is. */
  @container (max-width: 90px) {
    .top small {
      display: none;
    }
  }
  @container (max-width: 64px) {
    .top,
    .clean {
      margin: 0 5px;
    }
    .name {
      font-size: 12.5px;
      text-overflow: clip;
    }
  }
  @media (max-width: 1179px) {
    :global(.app:not(.phone)) .top small {
      display: none;
    }
  }
  /* Lower in a small window. Fingers keep their 48. */
  @media (max-width: 1179px) and (pointer: fine) {
    :global(.app:not(.phone)) .sections {
      height: 42px;
    }
    :global(.app:not(.phone)) .span {
      gap: 4px;
      font-size: 13px;
    }
  }
  .number {
    position: absolute;
    top: 0;
    bottom: 0;
    display: grid;
    align-items: center;
    padding-left: 8px;
    color: var(--ink);
    font-size: 12px;
    font-weight: 600;
    pointer-events: none;
  }
  .loop {
    position: absolute;
    top: -4px;
    bottom: -4px;
    border: 3px solid var(--ink);
    border-radius: 10px;
    pointer-events: none;
  }
  .loop.off {
    border-style: dashed;
  }
  .run {
    position: absolute;
    inset: 0;
    pointer-events: none;
    will-change: transform;
  }
  .head {
    position: absolute;
    top: -8px;
    bottom: -4px;
    left: -1px;
    width: 3px;
    border-radius: 2px;
    background: var(--ink);
    box-shadow: 0 0 0 2px var(--frame);
  }
  .mate {
    position: absolute;
    top: -13px;
    margin-left: -11px;
    border-radius: 50%;
    box-shadow: 0 0 0 2px var(--frame);
    line-height: 0;
    pointer-events: none;
  }
</style>
