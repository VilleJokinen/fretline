<!--
  The section map on a phone (docs/38-design.md#layout-of-the-player): a row to swipe, in which no block is narrower than its
  name needs. It follows the song, but not while a finger moves it, nor for a while after.
-->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import SectionBar, { type MapLayout } from '../SectionBar.svelte';

  let { app }: { app: App } = $props();

  /** The narrowest block, with the 3 px after it: 68, and more when the text is larger. */
  let least = $state(0);
  const REST = 3000;
  /** The width that shows. */
  let room = $state(0);
  let row = $state.raw<MapLayout | null>(null);

  const swipe = {
    label: 'Sections: tap one to pick it for the loop',
    /** As the song's time has them, but none too narrow. */
    lay: (spans: { start: number; end: number }[]) => {
      if (!room || !least) return null;
      let left = 0;
      const blocks = spans.map(({ start, end }) => {
        const width = Math.max(least, (end - start) * room);
        left += width;
        return { start, end, left: left - width, width };
      });
      const along = (x: number) => {
        const b = blocks.find((q) => x < q.end) ?? blocks.at(-1);
        return b ? (b.left + ((x - b.start) / (b.end - b.start || 1)) * b.width) / left : x;
      };
      return { blocks, width: left, along };
    },
    moved,
  };

  let scroller: HTMLElement;
  let held = -Infinity;
  let part = -1;
  const hold = () => (held = Infinity);
  const letGo = () => (held = performance.now() + REST);
  /** How far it is scrolled. Read here only, as asking for it lays the page out. */
  let at = 0;
  const onscroll = () => {
    at = scroller.scrollLeft;
    // It glides on after the finger is gone.
    if (held > performance.now() && held < Infinity) letGo();
  };

  function moved(x: number, layout: MapLayout, went: boolean) {
    row = layout;
    // Someone went there while it stood still: that is worth showing at once.
    if (went && held < Infinity) held = -Infinity;
    if (held > performance.now()) return;
    const { blocks } = layout;
    const i = blocks.findIndex((b) => x < b.left + b.width);
    const block = blocks[i < 0 ? blocks.length - 1 : i]!;
    const seen = (from: number, to: number) => from >= at && to <= at + room;
    // On to the next part when it isn't all there, and along with the playhead through one that is wider than the row.
    if (seen(x - 16, x + 16) && (i === part || seen(block.left, block.left + block.width))) return void (part = i);
    const first = part < 0;
    part = i;
    const mid = block.width > room ? x : block.left + block.width / 2;
    scroller.scrollTo({ left: Math.max(0, mid - room / 2), behavior: first || app.reducedMotion ? 'instant' : 'smooth' });
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions: only a finger holds it; the keyboard moves it by the focus. -->
<div
  class="map-row"
  class:still={!row || row.width <= room}
  bind:this={scroller}
  {onscroll}
  onwheel={letGo}
  ontouchstart={hold}
  ontouchend={letGo}
  ontouchcancel={letGo}
>
  <i class="least" bind:clientWidth={least} aria-hidden="true"></i>
  <!-- The scrolled box has room around the map, for the frame and the playhead; this one is what fits in it. -->
  <div bind:clientWidth={room}><SectionBar {app} {swipe} /></div>
</div>

<style>
  /* It never moves the page or the browser's history. */
  .map-row {
    position: relative;
    overflow: auto hidden;
    overscroll-behavior: contain;
    scrollbar-width: none;
    touch-action: pan-x;
    /* Room for a bandmate's initial above it. */
    margin-top: -6px;
    padding: 6px var(--map-edge, 10px) 0;
  }
  .least {
    position: absolute;
    width: 5.44em;
    font-size: 12.5px;
    visibility: hidden;
  }
  .map-row.still {
    touch-action: none;
  }
</style>
