<!--
  Tracks (docs/26, docs/27): every track of the song with its takes, and imported audio, on one timeline under a ruler
  of the song's parts. Its state is in tracks.svelte.ts, its tools in Toolbar.svelte, over the card.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import type { App } from '../../app.svelte.ts';
  import type { BackingSession } from '../../backing/session.svelte.ts';
  import { isProblem } from '../../recording/messages.ts';
  import { partVar } from '../../theme/partColor.ts';
  import { sectionSpans } from '../../player/timeline.ts';
  import { CountIn } from '../../practice/countIn.ts';
  import Button from '../../ui/Button.svelte';
  import FileAudio from '../../ui/icons/FileAudio.svelte';
  import Plus from '../../ui/icons/Plus.svelte';
  import RecordDot from '../../ui/icons/Record.svelte';
  import { trackInText } from '../dock/clock.ts';
  import TapAlong from '../TapAlong.svelte';
  import AddAudio from './AddAudio.svelte';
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
    if (!app.audioAsked) return;
    app.audioAsked = false;
    view.adding = true;
  });

  const sel = $derived(view.clipSel);
  const spans = $derived(view.tl ? sectionSpans(view.tl).filter((s) => s.sectionIndex >= 0) : []);

  /** Nothing was recorded or brought in yet. Until its takes are read, and in a demo, which can't have any, nothing says so. */
  const empty = $derived(
    !!view.tl && !!app.rec?.available && app.rec.songId === app.current?.id && !view.recBusy && !backing.list.length && view.lanes.every((l) => l.kind === 'track' && !l.take),
  );
  const add = () => (view.adding = true);

  /** The beat that is counted before the first bar, 0-based, and where on the ruler the counting stands. */
  let count = $state<{ beat: number; beats: number; x: number } | null>(null);

  // The playhead is moved straight on the element, every frame. While it plays the view follows, a page at a time.
  let playhead = $state<HTMLElement>();
  onMount(() => {
    let raf = 0;
    let at = '';
    const counting = new CountIn();
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (!playhead) return;
      // What is heard now: the clock is ahead of the speakers by the output's latency.
      const late = app.autoLatencyMs + app.settings.audio.latencyOffsetMs;
      const ms = Math.max(0, app.clock.now() - (app.playing ? late : 0));
      const x = view.x(ms);
      const c = counting.at(app, late);
      if (c?.beat !== count?.beat) count = c && { beat: c.beat, beats: c.beats, x };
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
      {#if empty && app.rec}
        <div class="after empty">
          <h2>Record yourself over the song</h2>
          <!-- When it can't start, the dock says why. -->
          <Button size="large" icon={RecordDot} record disabled={!!app.rec.hindrance && app.rec.hindrance.what !== 'busy'} onclick={() => void app.toggleRecording()}
            >Record {trackInText(app.mixer[app.rec.armed]?.name ?? 'a take')}</Button
          >
          <p>or bring in a backing track</p>
          <!-- A window says what can be added. -->
          <Button icon={FileAudio} disabled={!backing.available} onclick={add}>Import</Button>
        </div>
      {:else}
        <div class="after">
          <Button kind="plain" icon={Plus} disabled={!backing.available} onclick={() => (backing.list.length ? view.chooseFile() : add())}>Add audio</Button>
        </div>
      {/if}
    </div>
    <div class="run" aria-hidden="true"><div class="playhead" bind:this={playhead}></div></div>
    {#if count}
      <div class="count" aria-hidden="true">
        <div style:left="clamp(0px, {count.x.toFixed(0)}px, max(0px, 100% - {count.beats * 44 + 20}px))">
          {#each { length: count.beats }, i}<span class:now={i === count.beat}>{i + 1}</span>{/each}
        </div>
      </div>
    {/if}
  </div>

  {#if view.tapOpen && sel}
    <TapAlong {app} {backing} clip={sel} onClose={() => (view.tapOpen = false)} />
  {/if}

  <AddAudio {view} />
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
    justify-self: start;
    padding: 10px;
  }
  .after.empty {
    display: grid;
    grid-column: 2;
    justify-items: center;
    justify-self: stretch;
    gap: 10px;
    padding: 36px 16px;
    text-align: center;
  }
  .empty h2 {
    margin: 0 0 4px;
    font-size: 18px;
    font-weight: 700;
  }
  .empty p {
    margin: 8px 0 0;
    color: var(--dim);
  }
  /* The panel lies over the lanes in a narrow window: beside it. */
  :global(.app.over) .after.empty {
    padding-right: 324px;
    padding-left: 8px;
  }
  /* Little height: one row of buttons, so that both are in sight. */
  @media (max-height: 720px) {
    .after.empty {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 8px;
      padding-block: 12px;
    }
    .empty h2 {
      flex-basis: 100%;
      margin: 0;
    }
    .empty p {
      margin: 0;
    }
  }
  /* The parts' colours lie behind them. */
  .empty :global(button:not(:hover)) {
    background: var(--key2);
  }
  .count {
    position: absolute;
    top: 0;
    left: var(--heads);
    right: 0;
    height: var(--ruler);
    overflow: clip;
    pointer-events: none;
  }
  .count > div {
    position: absolute;
    top: 0;
    display: flex;
    align-items: center;
    height: 100%;
    padding: 0 10px;
    /* What is left of it in a contrast theme. */
    border: 2px solid transparent;
    border-radius: 10px;
    background: var(--ink);
    color: var(--on-ink);
  }
  .count span {
    width: 44px;
    font-size: 40px;
    font-weight: 800;
    line-height: 1;
    text-align: center;
    opacity: 0.3;
  }
  .count .now {
    opacity: 1;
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
</style>
