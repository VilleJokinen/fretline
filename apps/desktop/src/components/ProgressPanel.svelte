<!-- How far you are with the song: your clean speed, all of it and part by part, and what to practise next. -->
<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { goalProgress } from '@fretline/song-core';
  import type { App } from '../app.svelte.ts';
  import { playedLabel } from '../library/library.ts';
  import { atStart, furthest, partInText } from '../practice/furthest.ts';
  import { WHOLE_SONG } from '../practice/range.ts';
  import { hoursAndMinutes } from '../practice/week.ts';
  import { focusIfLost, sidePanel } from '../platform/focus.ts';
  import { positionOf } from '../runtime/runtime.ts';
  import { tempoAtTick } from '../player/timeline.ts';
  import { GOAL_BPM_RANGE } from '../settings/settings.ts';
  import { partVar } from '../theme/partColor.ts';
  import Button from '../ui/Button.svelte';
  import NumberField from '../ui/NumberField.svelte';
  import Repeat from '../ui/icons/Repeat.svelte';
  import Tag from '../ui/Tag.svelte';
  import Tooltip from '../ui/Tooltip.svelte';

  let { app }: { app: App } = $props();

  // In Tracks the main button is Record.
  const main = $derived(app.mode === 'tracks' ? 'quiet' : 'main');

  type Stats = NonNullable<Awaited<ReturnType<App['loadStats']>>>;
  let read = $state.raw<{ id: string; stats: Stats | null } | null>(null);
  const songId = $derived(app.current?.id);
  // Again after each write, but at most every 300 ms.
  $effect(() => {
    void app.statsVersion;
    const id = songId;
    if (!id) return;
    const t = setTimeout(
      async () => {
        const stats = await app.loadStats().catch((e) => {
          console.error('loading stats failed', e);
          return null;
        });
        if (app.current?.id === id) read = { id, stats };
      },
      untrack(() => read?.id) === id ? 300 : 0,
    );
    return () => clearTimeout(t);
  });
  const known = $derived(read && read.id === app.current?.id ? read : null);
  const stats = $derived(known?.stats?.sections.length ? known.stats : null);

  const tl = $derived(app.timeline?.bars.length ? app.timeline : null);
  const tempo = $derived(tl ? Math.round(tempoAtTick(tl, 0)) : 0);
  const goal = $derived(stats && tl ? (app.goalFor(stats) ?? goalProgress(stats, { songBpm: tempo })) : null);
  const cleanSpeeds = $derived(new Map(stats?.sections.flatMap((s) => (s.maxCleanBpm ? [[s.section, s.maxCleanBpm] as const] : []))));
  const through = $derived(!!tl && (tl.sections.length ? tl.sections.every((_, i) => app.cleanShare(cleanSpeeds, i) !== null) : cleanSpeeds.has(WHOLE_SONG)));

  /** One row for each part as the log names it, in the order of the song. Then what was practised across parts, or in parts that are gone. */
  const rows = $derived.by(() => {
    if (!tl || !stats) return [];
    const out = new Map<string, { part: string; name: string; color: string; share: number }>();
    tl.sections.forEach((s, i) => {
      const part = positionOf(tl, app.songSections, s.firstBar)?.section;
      if (part && !out.has(part)) out.set(part, { part, name: app.sectionName(part), color: partVar(app.partColors[i]), share: app.cleanShare(cleanSpeeds, i) ?? 0 });
    });
    for (const { section: part, maxCleanBpm } of stats.sections)
      if (!out.has(part))
        out.set(part, { part, name: part === WHOLE_SONG ? 'Whole song' : app.sectionName(part), color: partVar(null), share: (maxCleanBpm ?? 0) / tempo });
    return [...out.values()].map((r) => ({ ...r, stats: stats.sections.find((s) => s.section === r.part) }));
  });
  type Row = (typeof rows)[number];
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const percent = (x: number) => `${Math.round(x * 100)} %`;
  const passes = ({ stats: s }: Row) => (s ? `${plural(s.passes, 'pass', 'passes')}${s.goodRate === null ? '' : `, ${percent(s.goodRate)} good`}` : 'Not practised yet');
  const bars = ([a, b]: readonly [number, number]) => (a === b ? `bar ${a + 1}` : `bars ${a + 1}–${b + 1}`);
  /** What went wrong most, in bars of the song: "19–20 (67 % again)". */
  const weak = ({ part, stats: s }: Row) =>
    (s?.badHotspots ?? []).flatMap((h) => {
      const at = app.partBars(part, [h.fromBar, h.toBar]);
      return at ? [`${bars(at).replace(/^bars? /, '')} (${percent(h.badRate)} again)`] : [];
    });
  let openRow = $state<string | null>(null);

  /** The one advice: where, why, and the bars its button loops. */
  const advice = $derived.by(() => {
    if (!stats || !tl) return null;
    const { off, done } = furthest(stats, app.goalFor(stats), tempo);
    const range = off && app.partBars(off.part, off.bars);
    if (!off || !range) return done ? { title: 'Every part you have practised is there.', why: 'Try the whole song, or set a faster goal.', range: null, speed: null, does: '' } : null;
    const name = off.part === WHOLE_SONG ? 'the song' : partInText(app.sectionName(off.part));
    const full = tempoAtTick(tl, tl.bars[range[0]]!.startTick);
    const speed = off.cleanBpm !== null && off.cleanBpm < full ? off.cleanBpm / full : null;
    const { lately } = stats;
    const why = !off.bars
      ? `It is furthest off: clean at ${off.cleanBpm} of ${off.targetBpm} BPM.`
      : lately?.bad
        ? `${lately.bad} of your last ${plural(lately.of, 'pass', 'passes')} stumbled here.`
        : 'This is where you have stumbled most.';
    return {
      title: `Next: ${name}${off.bars ? `, ${bars(range)}` : ''}`,
      why: `${why} ${speed === null ? 'Slow it down until three passes in a row are good.' : `Start at ${off.cleanBpm} BPM and let the trainer raise it.`}`,
      range,
      speed,
      does: off.bars ? `Loop ${bars(range)}` : `Loop ${name}`,
    };
  });
  function practise() {
    if (!advice?.range) return;
    if (app.mode !== 'play') app.setMode('play');
    app.practise(advice.range[0], advice.range[1], advice.speed);
    // There the panel lies over the tab.
    if (app.smallScreen) app.closePanel();
  }

  /** The song whose goal is being set. A field left open when another song opens goes away, and what was typed in it isn't that song's goal. */
  let settingGoal = $state<string | null>(null);
  const goalWords = $derived(
    app.goalBpm ? `${app.goalBpm} BPM` : app.songTargetBpm && app.songTargetBpm !== tempo ? `${app.songTargetBpm} BPM, from the song` : 'full speed',
  );
  $effect(() => {
    void songId;
    return () => (settingGoal = null);
  });
  let goalRow = $state<HTMLElement>();
  async function startGoal() {
    settingGoal = songId ?? null;
    await tick();
    goalRow?.querySelector('input')?.focus();
  }
  function setGoal(bpm: number | null) {
    if (settingGoal && settingGoal === app.current?.id) app.setGoalBpm(bpm);
  }
  function endGoal() {
    settingGoal = null;
    setTimeout(() => goalRow?.querySelector('button')?.focus());
  }

  const today = $derived.by(() => {
    const said = app.passCount ? [`${plural(app.passCount, 'pass', 'passes')} this session.`] : [];
    if (app.trainer && app.trainerCfg) said.push(`The trainer is at ${percent(app.trainer.speed)} of ${percent(app.trainerCfg.target)}.`);
    return said.join(' ');
  });
  /** "48 min", "3 h 20". */
  const played = (minutes: number) => hoursAndMinutes(minutes).replace(/(h \d+) min$/, '$1');
  const last = $derived.by(() => {
    const at = (app.current && app.lastPracticed[app.current.id]) ?? Date.parse(stats?.totals.lastPracticed ?? '');
    return Number.isFinite(at) ? atStart(playedLabel(at)) : '–';
  });

  let copying = $state(false);
  async function copy() {
    copying = true;
    await app.copyExampleToKeep();
    copying = false;
    // The button went with the demo.
    focusIfLost(sidePanel);
  }
</script>

{#snippet goalLine()}
  <div class="goal" bind:this={goalRow}>
    {#if settingGoal && settingGoal === songId}
      <!-- svelte-ignore a11y_no_static_element_interactions: Esc leaves the goal as it is, not the panel. -->
      <div class="set" onkeydown={(e) => e.key === 'Escape' && (e.preventDefault(), e.stopPropagation(), endGoal())}>
        <NumberField label="Goal" value={app.goalBpm ?? app.songTargetBpm ?? tempo} unit="BPM" min={GOAL_BPM_RANGE[0]} max={GOAL_BPM_RANGE[1]} width={92} onchange={setGoal} />
        <Button kind="plain" size="small" onclick={() => (setGoal(null), endGoal())}>{app.songTargetBpm && app.songTargetBpm !== tempo ? 'The song’s own' : 'Full speed'}</Button>
        <Button size="small" onclick={endGoal}>Done</Button>
      </div>
    {:else}
      <span>Goal: {goalWords}</span>
      <Button kind="plain" size="small" aria-label="Change the goal" onclick={() => void startGoal()}>Change</Button>
    {/if}
  </div>
{/snippet}

{#if app.current?.source === 'builtin'}
  <p class="first">Your progress is kept for songs of your own. Make a copy of this demo, and it starts there.</p>
  <Button kind={main} busy={copying} busyWord="Copying" disabled={!app.songData} onclick={() => void copy()}>Make it my song</Button>
{:else if !app.recordsStats}
  <p class="first">Open a song to see your progress in it.</p>
{:else if app.proFeaturesLocked}
  <p class="first">Progress is part of Pro. Your practice is still saved on this computer, so it is all here when you get Pro.</p>
  <Button kind={main} onclick={() => app.requirePro('stats')}>See Pro</Button>
{:else if known && !stats}
  <p class="first">Loop a part and answer Again or Good after each pass. Your clean speed grows here.</p>
  {@render goalLine()}
  <p class="foot">{#if today}{today}<br />{/if}Clean means three good passes in a row.</p>
{:else if stats && goal}
  {#if goal.cleanBpm === null}
    <p class="first">No clean run yet: three good passes in a row make one.</p>
  {:else}
    <p class="clean"><strong>{goal.cleanBpm}</strong><span>of {goal.targetBpm} BPM, clean {through ? 'all the way through' : 'in what you have practised'}</span></p>
  {/if}
  {@render goalLine()}

  <h3 class="by">Clean speed by section</h3>
  <ul class="sections">
    {#each rows as r, i (r.part)}
      {@const open = openRow === r.part}
      {@const trouble = weak(r)}
      <li>
        <Tooltip text={passes(r)}>
          <button class="ghost row" aria-expanded={open} aria-controls="part-{i}" onclick={() => (openRow = open ? null : r.part)}>
            <span class="name" title={r.name}><Tag color="var({r.color})">{r.name}</Tag></span>
            <span class="bar"><span style:width="{Math.min(1, r.share) * 100}%" style:background="var({r.color})"></span></span>
            <span class="bpm">{r.stats?.maxCleanBpm ? `${r.stats.maxCleanBpm} BPM` : '–'}</span>
          </button>
        </Tooltip>
        {#if open}
          <p class="details" id="part-{i}">
            {passes(r)}.
            {#if r.stats?.maxAttemptedBpm}Tried at {r.stats.maxAttemptedBpm} BPM.{/if}
            {#if r.stats?.trend7d}{r.stats.trend7d.replace('bpm', 'BPM')} in 7 days.{/if}
            {#if trouble.length}<br />Weak bars: {trouble.join(', ')}{/if}
          </p>
        {/if}
      </li>
    {/each}
  </ul>

  {#if advice}
    <section class="next" aria-label="What to practise next">
      <h3>{advice.title}</h3>
      <p>{advice.why}</p>
      {#if advice.range}<Button kind={main} icon={Repeat} onclick={practise}>{advice.does}</Button>{/if}
    </section>
  {/if}

  <dl class="totals">
    <div><dd>{stats.totals.sessions}</dd><dt>{stats.totals.sessions === 1 ? 'session' : 'sessions'}</dt></div>
    <div><dd>{played(stats.totals.playedMinutes)}</dd><dt>played</dt></div>
    <div><dd>{last}</dd><dt>last time</dt></div>
  </dl>
  <p class="foot">{#if today}{today}<br />{/if}Clean means three good passes in a row.</p>
{/if}

<style>
  p,
  h3,
  ul,
  dl,
  dd {
    margin: 0;
    padding: 0;
  }
  .first {
    margin: 4px 0 14px;
  }
  .clean {
    display: flex;
    align-items: flex-end;
    gap: 10px;
    margin-top: 4px;
    color: var(--dim);
  }
  .clean strong {
    color: var(--ink);
    font-size: 34px;
    letter-spacing: -0.015em;
    line-height: 1;
  }
  .goal {
    display: flex;
    align-items: center;
    min-height: 30px;
    margin-top: 12px;
    color: var(--dim);
    font-size: 13px;
  }
  .goal > span {
    flex: 1;
  }
  .set {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 6px;
    justify-content: space-between;
  }
  .by {
    margin: 16px 0 4px;
    font-size: 14px;
  }
  .sections {
    container-type: inline-size;
    list-style: none;
  }
  .row {
    display: grid;
    grid-template-columns: 82px 1fr 4.8em;
    gap: 10px;
    align-items: center;
    width: calc(100% + 16px);
    height: 38px;
    margin: 0 -8px;
    padding: 0 7px;
  }
  /* Much larger text: the bar goes under the name and its number. */
  @container (max-width: 16em) {
    .row {
      grid-template-columns: minmax(0, 1fr) auto;
      height: auto;
      padding-block: 6px;
    }
    .row .bar {
      grid-area: 2 / 1 / 3 / 3;
    }
  }
  .name {
    display: flex;
    min-width: 0;
  }
  .name > :global(.tag) {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .bar {
    height: 8px;
    overflow: hidden;
    border-radius: 4px;
    background: var(--trough);
  }
  .bar span {
    display: block;
    height: 100%;
    border-radius: 4px;
  }
  .bpm {
    color: var(--dim);
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    text-align: right;
    white-space: nowrap;
  }
  .details {
    padding: 2px 0 10px;
    color: var(--dim);
    font-size: 13px;
  }
  .next {
    margin-top: 16px;
    padding: 14px;
    border-radius: 12px;
    background: var(--key);
  }
  .next h3 {
    margin-bottom: 3px;
    font-size: 15px;
  }
  .next p {
    color: var(--dim);
    font-size: 13.5px;
  }
  .next > :global(button) {
    margin-top: 12px;
  }
  .totals {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 5.6em), 1fr));
    gap: 8px;
    margin-top: 18px;
  }
  dd {
    font-size: 17px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  dt {
    color: var(--dim);
    font-size: 13px;
  }
  .foot {
    margin-top: 16px;
    color: var(--dim);
    font-size: 13px;
  }
</style>
