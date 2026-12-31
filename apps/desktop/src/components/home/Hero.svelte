<!--
  The last song, large: its name, its shape as a map to press, how close each part is to full speed, and one main button that
  does what the line under the map says. The song loads behind the page; what isn't known until then takes no room from
  what is there.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import type { App } from '../../app.svelte.ts';
  import { atStart, furthest, partInText, type Furthest } from '../../practice/furthest.ts';
  import { WHOLE_SONG } from '../../practice/range.ts';
  import { sectionSpans, tempoAtTick } from '../../player/timeline.ts';
  import Button from '../../ui/Button.svelte';
  import Play from '../../ui/icons/Play.svelte';
  import { keyWords, shapeOf, shapeOfTimeline } from './shape.ts';

  /** `first`: someone new, to whom a demo song shows how it works. `phone`: the button is under the map, and the name opens the song. */
  let { app, first = false, phone = false }: { app: App; first?: boolean; phone?: boolean } = $props();

  const entry = $derived(app.startEntry);
  /** The song itself is there, not only its place in the list. */
  const loaded = $derived(!!app.score && !!app.timeline && app.current?.id === entry?.id);
  const summary = $derived(entry ? app.summaries.of(entry.id) : null);
  const parts = $derived(summary ? shapeOf(summary) : loaded ? shapeOfTimeline(app.timeline!) : null);

  const INSTRUMENTS = { guitar: 'guitar', bass: 'bass', drums: 'drums', keys: 'keys' } as const;
  /** What the user plays: "guitar", "guitar and bass". */
  const plays = $derived.by(() => {
    if (!loaded) return '';
    const words = app.mixer.flatMap((t): string[] => {
      if (!t.mine) return [];
      const kind = app.songData?.tracks[t.index]?.kind;
      if (kind && kind in INSTRUMENTS) return [INSTRUMENTS[kind as keyof typeof INSTRUMENTS]];
      if (t.isPercussion) return ['drums'];
      // General MIDI: pianos and organs, guitars, basses.
      return t.program < 24 ? ['keys'] : t.program < 32 ? ['guitar'] : t.program < 40 ? ['bass'] : [];
    });
    return [...new Set(words)].join(' and ');
  });
  const about = $derived.by(() => {
    if (!entry) return '';
    if (first) return 'A demo song. Every part of a song has its own colour, here and on the tab.';
    const whose = entry.source === 'builtin' ? 'A demo song' : entry.artist;
    const music = [summary?.key && keyWords(summary.key), summary && `${Math.round(summary.tempo)} BPM`];
    const sentence = (parts: unknown[]) => parts.filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase());
    if (phone) return [[whose, plays && `you play ${plays}`], music].map(sentence).filter(Boolean).map((s) => `${s}.`).join(' ');
    const facts = [whose, ...music].filter(Boolean);
    return `${facts.join(', ')}${facts.length ? '.' : ''}${plays ? ` You play ${plays}.` : ''}`;
  });

  // How far each part is, once the song is there. Not for demos, and not where practice history isn't in the plan.
  const keeps = $derived(!!entry && entry.source !== 'builtin' && !app.proFeaturesLocked && !app.loadError);
  let history = $state.raw<{ id: string; clean: (number | null)[]; off: Furthest | null; done: boolean } | null>(null);
  $effect(() => {
    void app.gradedVersion;
    void app.goalBpm;
    const id = entry?.id;
    if (!keeps || !loaded || !id) return;
    let gone = false;
    untrack(async () => {
      const tl = app.timeline!;
      const stats = await app.loadStats().catch((e) => void console.error('reading the practice history failed', e));
      if (gone) return;
      const speeds = new Map(stats?.sections.flatMap((s) => (s.maxCleanBpm ? [[s.section, s.maxCleanBpm] as const] : [])));
      history = {
        id,
        clean: sectionSpans(tl).map((s) => (s.sectionIndex >= 0 ? app.cleanShare(speeds, s.sectionIndex) : null)),
        ...(stats ? furthest(stats, app.goalFor(stats), tempoAtTick(tl, 0)) : { off: null, done: false }),
      };
    });
    return () => (gone = true);
  });
  const known = $derived(keeps && history && history.id === entry?.id ? history : null);
  const clean = $derived(known && known.clean.length === parts?.length && known.clean.some((c) => c !== null) ? known.clean : null);
  const off = $derived(known?.off && app.partBars(known.off.part, known.off.bars) ? known.off : null);
  /** The part that is off, by the name the map has for it. */
  const offName = $derived.by(() => {
    if (!off || !parts || !app.timeline) return '';
    if (off.part === WHOLE_SONG) return 'the song';
    const bar = app.partBars(off.part, null)![0];
    const i = sectionSpans(app.timeline).findIndex((s) => s.firstBar === bar);
    // "Verse 2" when a part of that name comes more than once.
    return partInText((parts[i]?.name || app.sectionName(off.part)).replace(/ ×\d+$/, ''));
  });
  /** Its file is damaged, or gone. */
  const broken = $derived(!!app.loadError && !!entry && app.current?.id === entry.id);
  const line = $derived.by(() => {
    if (broken) return 'This song can’t be opened. Open it to see what is wrong.';
    if (keeps && !known) return '';
    if (phone && off) return `Furthest from full speed: ${offName}, ${off.cleanBpm === null ? 'no clean run yet' : `${off.cleanBpm} of ${off.targetBpm} BPM`}.`;
    const bars = clean && !phone ? 'The bars show how close each part is to full speed. ' : '';
    if (off)
      return `${bars}${atStart(offName)} ${off.cleanBpm === null ? 'has no clean run yet.' : `is furthest off: clean at ${off.cleanBpm} of ${off.targetBpm} BPM.`}`;
    if (known?.done) return `${bars}Every part you have practised is there.`;
    return parts && parts.length > 1 ? `${app.smallScreen ? 'Tap' : 'Click'} a part to loop it, then slow it down until your hands have it.` : '';
  });

  function practise() {
    if (!entry || !off) return void (entry && app.playSong(entry));
    const { part, bars, cleanBpm } = off;
    void app.playSong(entry, () => {
      const range = app.partBars(part, bars);
      const tl = app.timeline;
      if (range && tl) app.practise(range[0], range[1], cleanBpm === null ? null : cleanBpm / tempoAtTick(tl, tl.bars[range[0]]!.startTick));
    });
  }
  /** A part of the map: go to the song, loop the part and play it. */
  function loop(i: number) {
    if (!entry) return;
    void app.playSong(entry, () => {
      const s = app.timeline && sectionSpans(app.timeline)[i];
      if (!s || (s.sectionIndex < 0 && !app.timeline?.sections.length)) return;
      if (s.sectionIndex >= 0) app.loopSection(s.sectionIndex, true);
      else app.practise(s.firstBar, s.lastBar);
    });
  }
  const percent = (i: number) => (clean?.[i] ? Math.round(clean[i] * 100) : 0);
</script>

{#snippet main()}
  <Button kind="main" size="large" icon={Play} disabled={!entry || broken} onclick={practise}>{first ? 'Play it' : off ? `Practise ${offName}` : 'Play'}</Button>
{/snippet}

<section class="hero" class:phone aria-label={first ? 'A song to begin with' : 'The last song'}>
  <div class="top">
    <div class="name">
      <h2>
        {#if phone && entry && !first}<button class="ghost open" aria-label="Open {entry.title}" onclick={() => void app.openSong(entry)}>{entry.title}</button>{:else}{entry?.title ??
            ' '}{/if}
      </h2>
      <p>{about || ' '}</p>
    </div>
    {#if !phone}
      <div class="buttons">
        {#if entry && !first}<Button size="large" onclick={() => void app.openSong(entry)}>Open</Button>{/if}
        {@render main()}
      </div>
    {/if}
  </div>
  <div class="map" role="group" aria-label="The parts of the song">
    {#each parts ?? [] as p, i (i)}
      <button
        class="part"
        style:flex-grow={p.bars}
        style:background={p.color}
        aria-label="{parts!.length > 1 ? `Loop ${p.name || 'the start'}` : 'Play the whole song'}{percent(i) ? `, clean at ${percent(i)} %` : ''}"
        title={p.name || undefined}
        onclick={() => loop(i)}
      >
        <span class="line"><span class="strut"></span><span class="part-name">{p.name}</span>{#if percent(i)}<small>{percent(i)} %</small>{/if}</span>
        {#if percent(i)}<span class="clean"><span style:width="{Math.min(100, percent(i))}%"></span></span>{/if}
      </button>
    {:else}
      <span class="part empty"></span>
    {/each}
  </div>
  <p class="foot">{line || ' '}</p>
  {#if phone}{@render main()}{/if}
</section>

<style>
  .hero {
    padding: 22px 24px 24px;
    border-radius: 14px;
    background: var(--frame);
    container: hero / inline-size;
  }
  .top {
    display: flex;
    align-items: flex-start;
    gap: 10px 24px;
    margin-bottom: 18px;
  }
  .name {
    flex: 1;
    min-width: 0;
  }
  h2 {
    /* Room for what hangs under the line. */
    margin: 0 0 -5px;
    padding-bottom: 5px;
    overflow: hidden;
    font-size: 34px;
    font-weight: 700;
    letter-spacing: -0.018em;
    line-height: 1.05;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  p {
    min-height: 1.35em;
    margin: 0;
    color: var(--dim);
    line-height: 1.35;
  }
  .name p {
    margin-top: 7px;
  }
  .buttons {
    display: flex;
    flex: none;
    gap: 10px;
  }
  .map {
    display: flex;
    gap: 4px;
    height: 84px;
  }
  .part {
    display: flex;
    flex: 1 1 0;
    flex-direction: column;
    justify-content: space-between;
    min-width: 0;
    /* The room at the sides is inside, so that a short part can be as short as it is. */
    padding: 9px 0 11px;
    border: 0;
    border-radius: 9px;
    color: var(--on-paint);
    text-align: left;
    overflow: hidden;
    container: part / inline-size;
  }
  .part.empty {
    background: var(--key);
  }
  .part:hover:not(.empty) {
    filter: brightness(1.06);
  }
  .part:focus-visible {
    outline: 2.5px solid var(--on-paint);
    outline-offset: -5.5px;
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    height: 1.4em;
    overflow: hidden;
    font-size: 15px;
    font-weight: 700;
    line-height: 1.4;
  }
  /* What doesn't fit whole after this goes to a second line, which isn't seen: no name rather than a part of one. */
  .strut {
    align-self: flex-start;
    width: 0;
    height: 1.4em;
  }
  .part-name {
    white-space: nowrap;
  }
  .line,
  .clean {
    margin: 0 12px;
  }
  small {
    margin-left: auto;
    padding-left: 6px;
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
  }
  .clean {
    height: 6px;
    border-radius: 3px;
    background: color-mix(in oklab, var(--on-paint) 18%, transparent);
  }
  .clean > span {
    display: block;
    height: 100%;
    border-radius: 3px;
    background: color-mix(in oklab, var(--on-paint) 80%, transparent);
  }
  @container part (max-width: 125px) {
    small {
      display: none;
    }
  }
  .foot {
    margin-top: 16px;
  }
  .phone {
    padding: 16px;
    background: var(--page);
  }
  .phone .top {
    margin-bottom: 14px;
  }
  .phone h2 {
    margin: 0;
    padding: 0;
    overflow: visible;
    font-size: 26px;
    line-height: 1.15;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .phone .name {
    position: relative;
  }
  .phone .name p {
    margin-top: 3px;
  }
  .open {
    height: auto;
    margin: -8px 0;
    padding: 8px 0;
    border: 0;
    color: var(--ink);
    font: inherit;
    text-align: left;
  }
  .open:hover:not(:disabled) {
    background: none;
  }
  /* The name and what is under it are the button. */
  .open::after {
    content: '';
    position: absolute;
    inset: -6px;
    border-radius: 9px;
  }
  .open:focus-visible {
    outline: none;
  }
  .open:focus-visible::after {
    outline: 2.5px solid var(--ink);
  }
  .phone .foot {
    margin-top: 12px;
    font-size: 13.5px;
  }
  .phone > :global(.primary) {
    width: 100%;
    height: auto;
    min-height: 50px;
    margin-top: 14px;
    font-size: 15px;
    white-space: normal;
  }
  @container hero (max-width: 599px) {
    .top {
      flex-direction: column;
      gap: 16px;
    }
    .name,
    .buttons {
      width: 100%;
    }
    h2 {
      font-size: 26px;
    }
    .buttons > :global(.primary) {
      flex: 1;
    }
    .map {
      gap: 2px;
      height: 64px;
    }
    .part {
      padding: 7px 0 8px;
      border-radius: 7px;
    }
    .line,
    .clean {
      margin: 0 6px;
    }
    .line {
      font-size: 12.5px;
    }
  }
  /* Also on one that lies down. */
  .phone .map {
    gap: 3px;
    height: 52px;
  }
  .phone .part {
    padding: 6px 0 7px;
    border-radius: 7px;
  }
  .phone :is(.line, .clean) {
    margin: 0 6px;
  }
  .phone .line {
    font-size: 12.5px;
  }
  .phone .clean {
    height: 4px;
    border-radius: 2px;
  }
</style>
