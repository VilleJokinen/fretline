<!-- The lanes beside their heads: a block for each take and audio clip, and on them, drawn, their waveforms and the notes. -->
<script lang="ts">
  import { untrack } from 'svelte';
  import type { Clip } from '../../backing/clips.ts';
  import { clipSpan } from '../../backing/clips.ts';
  import { nearestBeat } from '../../backing/scale.ts';
  import { contextMenu } from '../../menus/trigger.ts';
  import { barIndexAtMs } from '../../player/timeline.ts';
  import type { Take } from '../../recording/takes.ts';
  import { takeFacts, takeTitle } from '../../recording/takeText.ts';
  import type { MixerTrack } from '../../app.svelte.ts';
  import { blockIn, drawLanes, drawLive } from './draw.ts';
  import type { TracksView } from './tracks.svelte.ts';

  let { view }: { view: TracksView } = $props();
  const app = $derived(view.app);
  const backing = $derived(view.backing);

  let canvas = $state<HTMLCanvasElement>();
  $effect(() => {
    // Everything drawLanes() reads that changes the picture. The first: the colours and the typeface.
    void [app.theme, view.recBusy, view.tl, view.lanes, view.lanesH, view.pxPerMs, view.scrollLeft, view.viewW, view.dragging, view.tool, view.peaksRead];
    void [backing.version, backing.clips, app.renderVersion];
    for (const l of view.lanes) if (l.kind === 'track' && l.take) void app.rec?.samplesOf(l.take.id);
    const c = canvas;
    if (c) untrack(() => drawLanes(c, view));
  });
  // The take that is being recorded grows with every level the input gives.
  let liveCanvas = $state<HTMLCanvasElement>();
  const liveLane = $derived(view.recBusy ? view.lanes.findIndex((l) => l.kind === 'track' && l.track.index === app.rec?.armed) : -1);
  $effect(() => {
    const { rec } = app;
    void [app.theme, rec?.level, view.pxPerMs, view.scrollLeft, view.viewW];
    const c = liveCanvas;
    const h = view.lanes[liveLane]?.h;
    const live = rec?.live;
    if (c && h && live) untrack(() => drawLive(c, view, live, h));
  });
  // The waveforms of the takes that don't play, once nothing else needs the computer.
  $effect(() => {
    void [view.lanes, app.playing, view.recBusy];
    void untrack(() => view.readPeaks());
  });

  const px = (ms: number) => view.x(ms) + view.scrollLeft;

  /** What a take says of itself on its block. */
  function says(take: Take, track: MixerTrack, playing: boolean): string {
    const title = takeTitle(app, take);
    if (!playing) return title;
    return app.speed !== 1 ? `${title}, plays only at 100 % speed` : app.rec?.replaced.has(track.index) ? `${title}, plays now` : title;
  }
  /** Where an audio file lies, or why it isn't heard. */
  function saysClip(c: Clip): string {
    const more = c.partial ? ', partial' : '';
    if (app.speed !== 1) return 'Backing is silent below 100 % speed';
    if (c.id in backing.loading) return `Loading ${Math.round((backing.loading[c.id] ?? 0) * 100)} %`;
    if (!backing.peaksOf(c.id) && !backing.isLoaded(c.id)) return 'No waveform';
    if (c.mute) return `Backing, muted${more}`;
    const tl = view.tl;
    if (!tl) return `Backing${more}`;
    const beat = c.firstBeatMs === undefined ? null : c.offsetMs + c.firstBeatMs;
    if (beat !== null && Math.abs(beat - nearestBeat(tl, beat)) <= 10 && beat > -10) return `Backing, lined up with bar ${barIndexAtMs(tl, beat + 10) + 1}${more}`;
    const start = clipSpan(c, view.totalMs).startMs;
    return start < 0 ? `Backing, starts before bar 1${more}` : `Backing, starts in bar ${barIndexAtMs(tl, start) + 1}${more}`;
  }
</script>

{#snippet block(take: Take, track: MixerTrack, playing: boolean, top: number, laneH: number)}
  {@const at = take.startMs + take.offsetMs}
  {@const [y, h] = blockIn(laneH)}
  <button
    class="block take"
    class:playing
    style:left="{px(at)}px"
    style:width="{Math.max(6, take.durationMs * view.pxPerMs)}px"
    style:top="{top + y}px"
    style:height="{h}px"
    aria-pressed={view.selTake?.id === take.id}
    aria-label="{says(take, track, playing)}, {track.name}, {takeFacts(take)}"
    title={takeFacts(take)}
    use:contextMenu={view.takeMenu(track.index, take)}
    onclick={() => view.selectTake(track.index, take.id)}
  >
    <span class="says">{says(take, track, playing)}</span>
  </button>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
  class="scroller"
  role="region"
  aria-label="Timeline"
  tabindex="0"
  bind:this={view.scroller}
  bind:clientWidth={view.viewW}
  onscroll={(e) => (view.scrollLeft = e.currentTarget.scrollLeft)}
  onwheel={view.onWheel}
>
  <div class="content" style:width="{view.contentW}px" style:height="{view.lanesH}px">
    {#each view.lanes as lane, i (lane.key)}
      {#if lane.kind === 'track' && lane.take}
        {@render block(lane.take, lane.track, !view.isQuiet(lane.track.index), view.laneTop(i), lane.h)}
      {:else if lane.kind === 'take'}
        {@render block(lane.take, lane.track, false, view.laneTop(i), lane.h)}
      {:else if lane.kind === 'clip'}
        {@const c = lane.clip}
        {@const { startMs, endMs } = clipSpan(c, view.totalMs)}
        {@const [y, h] = blockIn(lane.h)}
        <button
          class="block clip"
          class:muted={c.mute}
          class:marking={view.tool === 'mark'}
          style:left="{px(startMs)}px"
          style:width="{Math.max(4, (endMs - startMs) * view.pxPerMs)}px"
          style:top="{view.laneTop(i) + y}px"
          style:height="{h}px"
          aria-pressed={backing.selected === c.id}
          aria-label="{c.name}, starts at {(c.offsetMs / 1000).toFixed(3)} s"
          onclick={() => view.onClipClick(c)}
          onpointerdown={(e) => view.onClipDown(e, c)}
          onpointermove={(e) => view.onClipMove(e, c)}
          onpointerup={view.onClipUp}
          onpointercancel={view.onClipUp}
        >
          <span class="says">{saysClip(c)}</span>
        </button>
      {/if}
    {/each}
    <canvas bind:this={canvas}></canvas>
    {#if liveLane >= 0}
      <div class="live" style:top="{view.laneTop(liveLane)}px" aria-hidden="true"><canvas bind:this={liveCanvas}></canvas></div>
    {/if}
  </div>
</div>

<style>
  .scroller {
    position: relative;
    min-width: 0;
    overflow-x: auto;
    overflow-y: hidden;
  }
  .scroller:focus-visible {
    outline-offset: -3px;
  }
  .content {
    position: relative;
  }
  /* Over the blocks: it draws on them, and the pointer goes through it. */
  canvas {
    position: sticky;
    top: 0;
    left: 0;
    display: block;
    pointer-events: none;
  }
  /* As wide as the song, so that its canvas stays in sight as the other one does. */
  .live {
    position: absolute;
    left: 0;
    right: 0;
    pointer-events: none;
  }
  .block {
    position: absolute;
    display: flex;
    align-items: flex-start;
    padding: 0;
    border-radius: 8px;
    background: var(--key);
    text-align: left;
    overflow: clip;
  }
  .block:hover:not(:disabled) {
    background: color-mix(in oklab, var(--key) 60%, var(--key2));
  }
  .playing,
  .playing:hover:not(:disabled) {
    background: var(--key2);
  }
  .block[aria-pressed='true'] {
    outline: 2.5px solid var(--ink);
  }
  .block:focus-visible {
    outline: 2.5px solid var(--ink);
    outline-offset: 2px;
  }
  .clip {
    cursor: grab;
    touch-action: pan-y;
  }
  .clip:active {
    cursor: grabbing;
  }
  .clip.marking {
    cursor: crosshair;
  }
  /* It stays in sight while its block scrolls by. */
  .says {
    position: sticky;
    left: 0;
    flex: 0 1 auto;
    padding: 5px 9px 0;
    color: var(--ink);
    font-size: 12.5px;
    font-weight: 600;
    line-height: 15px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
