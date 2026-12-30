<!--
  The song's parts over the lanes, in their scale. It works like the map above the dock, which is not shown in Tracks:
  a click picks a part for the loop, a drag picks bars. Under it the bar numbers, where a click moves the playhead.
-->
<script lang="ts">
  import { contextMenu } from '../../menus/trigger.ts';
  import { numberedBars } from '../../backing/scale.ts';
  import { barIndexAtMs } from '../../player/timeline.ts';
  import { partVar } from '../../theme/partColor.ts';
  import { PartPick } from '../partPick.svelte.ts';
  import { HEAD_W, RULER_H, type TracksView } from './tracks.svelte.ts';

  let { view }: { view: TracksView } = $props();
  const app = $derived(view.app);

  const barAt = (clientX: number) => (view.tl ? barIndexAtMs(view.tl, Math.max(0, Math.min(view.totalMs - 1, view.msAt(clientX)))) : 0);
  // svelte-ignore state_referenced_locally
  const parts = new PartPick(view.app, barAt);
  const tl = $derived(parts.tl);
  const numbers = $derived(tl ? numberedBars(tl, view.scale) : []);
  const px = (ms: number) => ms * view.pxPerMs;

  /** Where played bars are. A part ends 3 px before the next one, and so does what is picked up to its end. */
  function place(first: number, last: number): { left: number; width: number } {
    const [a, b] = [tl!.bars[first]?.startMs ?? 0, tl!.bars[last]?.endMs ?? 0];
    const gap = parts.spans.some((s, i) => s.lastBar === last && i < parts.spans.length - 1) ? 3 : 0;
    return { left: px(a), width: Math.max(2, px(b - a) - gap) };
  }
  /** The bars that were pointed at with the right button: the same menu as on a bar of the tab. */
  const menu = $derived({
    state: app.contextMenu,
    label: 'Bar',
    items: ({ x }: { x: number }) => (tl ? (m: typeof import('../../menus/all.ts')) => m.barItems(app, barAt(x)) : null),
  });
</script>

<div class="ruler" style:height="{RULER_H}px" style:padding-left="{HEAD_W}px">
  <span class="bar" aria-hidden="true">Bar</span>
  <div class="clipped" style:width="{view.viewW}px">
    {#if tl && parts.spans.length}
      <!-- From bar 1, so that a part's place is its time. -->
      <!-- svelte-ignore a11y_no_static_element_interactions: dragging is a pointer shortcut; each part is a button for the keyboard. -->
      <div class="content" style:width="{px(view.totalMs)}px" style:transform="translateX({view.x(0)}px)" use:contextMenu={menu}>
        <div class="parts" role="group" aria-label="Parts: click one to pick it for the loop, or drag across bars" onpointerdown={parts.onDown}>
          {#each parts.spans as s, i (i)}
            {@const at = place(s.firstBar, s.lastBar)}
            <button
              class="part song-part"
              data-space-plays
              class:full={parts.isFull(s)}
              style:left="{at.left}px"
              style:width="{at.width}px"
              style:--paint="var({partVar(app.partColors[s.sectionIndex])})"
              onclick={() => parts.pick(s)}
              onfocus={() => view.reveal(tl.bars[s.firstBar]!.startMs, tl.bars[s.lastBar]!.endMs)}
              title={parts.tip(s)}
              aria-label={parts.said(s)}><span class="name" style:left="{Math.max(0, Math.min(at.width - 60, -view.x(0) - at.left))}px">{parts.written(s)}</span></button
            >
          {/each}
          {#if parts.loop}
            {@const at = place(parts.loop.firstBar, parts.loop.lastBar)}
            <div class="picked" class:off={!parts.loop.enabled} style:left="{at.left}px" style:width="{at.width}px" aria-hidden="true"></div>
          {/if}
          {#if parts.dragged}
            {@const at = place(...parts.dragged)}
            <div class="picked off" style:left="{at.left}px" style:width="{at.width}px" aria-hidden="true"></div>
          {/if}
        </div>
        {#each numbers as n (n.bar)}<span class="number" style:left="{px(n.ms) + 2}px" aria-hidden="true">{n.bar + 1}</span>{/each}
      </div>
      <!-- The transport has the keys that move the playhead. -->
      <button class="numbers" tabindex="-1" aria-label="Move the playhead" onclick={(e) => view.seek(e.clientX)} use:contextMenu={menu}></button>
    {/if}
  </div>
</div>

<style>
  .ruler {
    position: relative;
    flex: none;
  }
  .bar {
    position: absolute;
    top: 17px;
    left: 14px;
    color: var(--dim);
    font-weight: 600;
    line-height: 1.35;
  }
  /* Clipped, not scrolled: the browser would move it for a focused part, away from the lanes. */
  .clipped {
    position: relative;
    height: 100%;
    overflow: clip;
  }
  .content {
    position: absolute;
    top: 0;
    left: 0;
    height: 100%;
  }
  .parts {
    position: absolute;
    top: 8px;
    left: 0;
    right: 0;
    height: 24px;
    touch-action: none;
    user-select: none;
  }
  .part {
    position: absolute;
    top: 0;
    height: 24px;
    min-width: 0;
    padding: 0;
    border-radius: 6px;
    background: color-mix(in oklab, var(--paint) var(--map-quiet), var(--frame));
    color: var(--ink);
    font-size: 13px;
    font-weight: 700;
    line-height: 24px;
    text-align: left;
    overflow: clip;
  }
  .part:hover:not(:disabled) {
    background: color-mix(in oklab, var(--paint) calc(var(--map-quiet) + 8%), var(--frame));
  }
  .part.full,
  .part.full:hover:not(:disabled) {
    background: var(--paint);
    color: var(--on-paint);
  }
  .part:focus-visible {
    outline: 2.5px solid currentColor;
    outline-offset: -4.5px;
  }
  /* A long part keeps its name in sight. */
  .name {
    position: relative;
    display: inline-block;
    padding: 0 9px;
    white-space: nowrap;
  }
  .number {
    position: absolute;
    top: 35px;
    color: var(--faint);
    font-size: 12px;
    line-height: 16px;
    pointer-events: none;
  }
  .numbers {
    position: absolute;
    top: 33px;
    bottom: 0;
    left: 0;
    width: 100%;
    padding: 0;
    border-radius: 0;
    background: none;
    cursor: text;
  }
  .numbers:hover:not(:disabled) {
    background: none;
  }
  @media (pointer: coarse) {
    .bar {
      top: 27px;
    }
    .parts,
    .part {
      height: 44px;
      line-height: 44px;
    }
    .number {
      top: 55px;
    }
    .numbers {
      top: 53px;
      min-height: 0;
    }
  }
  .picked {
    position: absolute;
    top: -3px;
    bottom: -3px;
    margin: 0 -3px;
    border: 2.5px solid var(--ink);
    border-radius: 9px;
    box-sizing: content-box;
    pointer-events: none;
  }
  .picked.off {
    border-style: dashed;
  }
</style>
