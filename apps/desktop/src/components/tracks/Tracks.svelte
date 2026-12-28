<!--
  Tracks (docs/26, docs/27): every track of the song with its takes, and imported audio, on one timeline under a ruler
  of the song's parts. Its state is in tracks.svelte.ts, its tools in Toolbar.svelte, over the card.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import type { App } from '../../app.svelte.ts';
  import type { BackingSession } from '../../backing/session.svelte.ts';
  import { NARROW_WIDTH } from '../../platform/screen.ts';
  import { isProblem } from '../../recording/messages.ts';
  import { partVar } from '../../theme/partColor.ts';
  import { sectionSpans } from '../../player/timeline.ts';
  import Button from '../../ui/Button.svelte';
  import Plus from '../../ui/icons/Plus.svelte';
  import BackingImport from '../BackingImport.svelte';
  import RecordInput from '../RecordInput.svelte';
  import TakeInspector from '../TakeInspector.svelte';
  import TapAlong from '../TapAlong.svelte';
  import ClipInspector from './ClipInspector.svelte';
  import LaneHead from './LaneHead.svelte';
  import Lanes from './Lanes.svelte';
  import Ruler from './Ruler.svelte';
  import { HEAD_W, RULER_H, TracksView } from './tracks.svelte.ts';

  let { app, backing }: { app: App; backing: BackingSession } = $props();
  // svelte-ignore state_referenced_locally
  const view = new TracksView(app, backing);
  onMount(() => {
    app.tracks = view;
    return () => (app.tracks = null);
  });
  view.watch();
  $effect(() => {
    if (app.panel && window.innerWidth < NARROW_WIDTH) view.inputOpen = false;
  });

  const sel = $derived(view.clipSel);
  const spans = $derived(view.tl ? sectionSpans(view.tl).filter((s) => s.sectionIndex >= 0) : []);

  // The playhead is moved straight on the element, every frame. While it plays the view follows, a page at a time.
  let playhead = $state<HTMLElement>();
  onMount(() => {
    let raf = 0;
    let at = '';
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (!playhead) return;
      // What is heard now: the clock is ahead of the speakers by the output's latency.
      const ms = Math.max(0, app.clock.now() - (app.playing ? app.autoLatencyMs + app.settings.audio.latencyOffsetMs : 0));
      const x = view.x(ms);
      if (app.playing && view.scroller && (x > view.viewW - 40 || x < -1)) view.scroller.scrollLeft = Math.max(0, x + view.scrollLeft - 60);
      const to = `translateX(${x.toFixed(1)}px)`;
      if (to !== at) playhead.style.transform = at = to;
    };
    tick();
    return () => cancelAnimationFrame(raf);
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="bt" aria-label="Backing tracks" style:--heads="{HEAD_W}px" style:--ruler="{RULER_H}px" onkeydown={view.onKey}>
  {#if view.inputOpen && app.rec}<RecordInput {app} rec={app.rec} onClose={() => (view.inputOpen = false)} />{/if}
  {#if backing.message}<p class="msg" role="status">{backing.message}</p>{/if}
  {#if app.rec?.message}
    {@const exported = app.rec.message.startsWith('Exported')}
    <p class="msg" class:ok={exported || !isProblem(app.rec.message)} role="status">
      {app.rec.message}
      {#if exported && app.rec.exportedTo && app.rec.canReveal}<button class="ghost" onclick={() => app.rec?.showExport()}>Show folder</button>{/if}
    </p>
  {/if}

  <div class="lanes">
    <Ruler {view} />
    <div class="washes" aria-hidden="true">
      {#each spans as s, i (i)}
        {@const [a, b] = [view.tl!.bars[s.firstBar]!.startMs, view.tl!.bars[s.lastBar]!.endMs]}
        <span style:left="{view.x(a)}px" style:width="{Math.max(0, (b - a) * view.pxPerMs - 3)}px" style:background="var({partVar(app.partColors[s.sectionIndex])})"></span>
      {/each}
    </div>
    <div class="body">
      <div class="heads">
        {#each view.lanes as lane (lane.key)}<LaneHead {view} {lane} />{/each}
      </div>
      <Lanes {view} />
      <div class="after">
        {#if backing.list.length}
          <Button kind="plain" icon={Plus} disabled={!backing.available} onclick={view.chooseFile}>Add audio</Button>
        {:else}
          <BackingImport {app} {backing} onChoose={view.chooseFile} />
        {/if}
      </div>
    </div>
    <div class="run" aria-hidden="true"><div class="playhead" bind:this={playhead}></div></div>
  </div>

  {#if view.tapOpen && sel}
    <TapAlong {app} {backing} clip={sel} onClose={() => (view.tapOpen = false)} />
  {/if}

  {#if backing.importing && backing.list.length}
    <div class="overlay"><BackingImport {app} {backing} onChoose={view.chooseFile} /></div>
  {/if}

  <div class="inspector">
    {#if sel}
      <ClipInspector {view} clip={sel} />
    {:else if view.takeSel && view.selTake && app.rec}
      <TakeInspector
        {app}
        rec={app.rec}
        index={view.selTake.index}
        take={view.takeSel}
        canUndo={view.canUndoTake}
        onUndo={view.undoTake}
        onChange={(key) => view.remember(view.selTake!.index, view.takeSel!.id, key)}
        onChoose={(id) => view.chooseTake(view.selTake!.index, id)}
      />
    {/if}
  </div>
</section>

<style>
  .bt {
    position: absolute;
    inset: 0;
    z-index: 8;
    /* A column, not grid rows: the messages over the ruler come and go. */
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--page);
  }
  .msg {
    margin: 0;
    padding: 6px 14px;
    border-bottom: 1px solid var(--line);
    color: var(--danger);
  }
  .msg.ok {
    color: var(--ink);
  }
  .lanes {
    position: relative;
    display: flex;
    flex: 1 1 0;
    flex-direction: column;
    min-height: 0;
  }
  /* Its scrollbar takes no width, or the ruler's end would not be the lanes' end. */
  .body {
    position: relative;
    display: grid;
    flex: 1 1 0;
    grid-template-columns: var(--heads) minmax(0, 1fr);
    align-content: start;
    min-height: 0;
    overflow: hidden auto;
    scrollbar-width: none;
  }
  .after {
    grid-column: 1 / -1;
    padding: 10px;
    border-top: 1px solid var(--line);
  }
  .after:not(:has(> :global(.card))) {
    justify-self: start;
    border-top: 0;
  }
  .after:has(> :global(.card)) {
    display: grid;
    justify-items: center;
    padding: 16px 10px;
  }
  .washes,
  .run {
    position: absolute;
    left: var(--heads);
    right: 0;
    bottom: 0;
    overflow: clip;
    pointer-events: none;
  }
  .washes {
    top: var(--ruler);
    opacity: 0.055;
  }
  .washes span {
    position: absolute;
    top: 0;
    bottom: 0;
  }
  .run {
    top: calc(var(--ruler) - 18px);
  }
  .playhead {
    position: absolute;
    top: 0;
    bottom: 0;
    left: -1px;
    width: 3px;
    background: var(--ink);
    outline: 2px solid var(--page);
  }
  .overlay {
    position: absolute;
    inset: 0;
    z-index: 6;
    display: grid;
    place-items: center;
    background: var(--scrim);
  }
  .inspector {
    min-height: 0;
    border-top: 1px solid var(--line);
    background: var(--frame);
  }
  .inspector:not(:has(*)) {
    display: none;
  }
</style>
