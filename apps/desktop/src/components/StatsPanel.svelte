<script lang="ts">
  import type { PracticeStats } from '@fretline/song-core';
  import type { App } from '../app.svelte.ts';
  import { WHOLE_SONG } from '../practice/range.ts';
  import { bindingLabel, DEFAULT_SHORTCUTS, type Action } from '../shortcuts/shortcuts.ts';
  import { focusAfterDialog } from '../platform/focus.ts';

  let { app }: { app: App } = $props();

  const key = (a: Action) => bindingLabel(app.settings.shortcuts[a] ?? DEFAULT_SHORTCUTS[a]);

  // Escape and × put the focus back on the button that opens the panel.
  function close() {
    app.statsOpen = false;
    document.querySelector<HTMLElement>('[data-stats-button]')?.focus();
    // Where that button isn't shown: the score.
    focusAfterDialog();
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.target instanceof HTMLInputElement) return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };

  let stats = $state<PracticeStats | null>(null);
  let loading = $state(true);

  // Re-read after each write, but at most every 300 ms.
  $effect(() => {
    void app.statsVersion;
    void app.current;
    const t = setTimeout(async () => {
      try {
        stats = await app.loadStats();
      } catch (e) {
        console.error('loading stats failed', e);
        stats = null;
      }
      loading = false;
    }, 300);
    return () => clearTimeout(t);
  });

  const bpm = (x: number | null) => (x === null ? '–' : `${x} BPM`);
  const pct = (x: number | null) => (x === null ? '–' : `${Math.round(x * 100)} %`);
  const sectionLabel = (s: string) => (s === WHOLE_SONG ? 'Whole song' : app.sectionName(s));
  const bars = (a: number, b: number) => (a === b ? `bar ${a}` : `bars ${a}–${b}`);
  // suggestedFocus names sections by id (it is written for Claude); show names here.
  const focusLabel = (f: string) => {
    const s = stats?.sections.find((x) => f.startsWith(`${x.section} `));
    return s ? `${sectionLabel(s.section)}${f.slice(s.section.length)}` : f;
  };
  const target = $derived(app.trainerCfg ? Math.round(app.trainerCfg.target * 100) : null);
  const goal = $derived(stats ? app.goalFor(stats) : null);
  let editingGoal = $state(false);
  const saveGoal = (e: Event & { currentTarget: HTMLInputElement }) => {
    const v = e.currentTarget.value.trim();
    app.setGoalBpm(v === '' ? null : Number(v));
    editingGoal = false;
  };
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions: Esc closes the panel without reaching the player's Esc (stop). -->
<aside class="stats" data-layer aria-label="Practice stats" onkeydown={onKey}>
  <header>
    <h2>Practice stats</h2>
    <button class="ghost" onclick={close} title="Close ({key('stats')})" aria-label="Close">×</button>
  </header>

  {#if !app.recordsStats}
    <p class="hint">Stats are kept for songs in your library. The built-in demo songs aren't tracked.</p>
  {:else if app.proFeaturesLocked}
    <p class="hint">
      Practice history and stats are part of Pro. Your practice is still saved on this computer, so it is all here when you get
      Pro.
    </p>
    <button class="primary" onclick={() => app.requirePro('stats')}>See Pro</button>
  {:else}
    <section class="now">
      <div><span class="label">This session</span><strong>{app.passCount}</strong> passes</div>
      {#if app.trainer}
        <div>
          <span class="label">Trainer</span><strong>{Math.round(app.trainer.speed * 100)} %</strong> of {target} %
        </div>
      {/if}
    </section>

    <section class="goal" aria-label="Goal">
      <div class="row">
        <span class="label">Goal</span>
        {#if editingGoal}
          <input
            type="number"
            min="20"
            max="400"
            placeholder={app.songTargetBpm ? `${app.songTargetBpm} (song)` : 'BPM'}
            value={app.goalBpm ?? ''}
            onchange={saveGoal}
            onblur={() => (editingGoal = false)}
            aria-label="Target BPM, empty for the song's own"
          />
        {:else}
          <button class="ghost link" onclick={() => (editingGoal = true)} title="Set a target BPM for this song">
            {goal ? `${goal.targetBpm} BPM${goal.source === 'song' ? ' (from the song)' : ''}` : 'Set a target BPM'}
          </button>
        {/if}
      </div>
      {#if goal}
        <div class="meter" title="Slowest clean section against the target">
          <div class="fill" style:width="{goal.progress * 100}%"></div>
        </div>
        <p class="hint small">
          {#if goal.cleanBpm === null}
            No clean run yet: 3 good passes in a row set one.
          {:else if goal.progress >= 1}
            Every practised section is clean at {goal.targetBpm} BPM.
          {:else}
            {Math.round(goal.progress * 100)} %: {sectionLabel(goal.sections[0]!.section)} is clean at {goal.cleanBpm} BPM.
          {/if}
        </p>
      {/if}
    </section>

    {#if loading && !stats}
      <p class="hint">Loading…</p>
    {:else if !stats || !stats.sections.length}
      <p class="hint">
        No passes yet. Loop a section ({key('loopToggle')}), play it, and grade each pass with {key('gradeGood')} (good) or {key('gradeBad')} (bad).
      </p>
    {:else}
      <section class="totals">
        <div><span class="label">Sessions</span><strong>{stats.totals.sessions}</strong></div>
        <div><span class="label">Minutes</span><strong>{stats.totals.playedMinutes}</strong></div>
        <div><span class="label">Last</span><strong>{stats.totals.lastPracticed ?? '–'}</strong></div>
      </section>

      <ul class="sections">
        {#each stats.sections as s (s.section)}
          <li>
            <div class="row">
              <strong class="name">{sectionLabel(s.section)}</strong>
              <span class="dim">{s.passes} passes</span>
            </div>
            <div
              class="meter"
              title="Good passes out of graded passes"
              role="meter"
              aria-label="Good passes"
              aria-valuemin="0"
              aria-valuemax="100"
              aria-valuenow={s.goodRate === null ? 0 : Math.round(s.goodRate * 100)}
            >
              <div class="fill" style:width={s.goodRate === null ? '0' : `${s.goodRate * 100}%`}></div>
            </div>
            <dl>
              <div><dt>Good</dt><dd>{pct(s.goodRate)}</dd></div>
              <div><dt>Clean</dt><dd>{bpm(s.maxCleanBpm)}</dd></div>
              <div><dt>Tried</dt><dd>{bpm(s.maxAttemptedBpm)}</dd></div>
              <div><dt>7 days</dt><dd>{s.trend7d ?? '–'}</dd></div>
            </dl>
            {#if s.badHotspots.length}
              <p class="hot">
                Trouble:
                {#each s.badHotspots as h, i (i)}{i ? ', ' : ''}{bars(h.fromBar, h.toBar)} ({pct(h.badRate)} bad){/each}
              </p>
            {/if}
          </li>
        {/each}
      </ul>

      {#if stats.suggestedFocus.length}
        <section>
          <h3>Suggested focus</h3>
          <ul class="focus">
            {#each stats.suggestedFocus as f (f)}
              <li>{focusLabel(f)}</li>
            {/each}
          </ul>
          <p class="hint">Ask Claude to “write an exercise from my practice stats” to get one targeting these.</p>
        </section>
      {/if}
      <p class="hint small">“Clean” is the highest BPM with 3 good passes in a row. Ungraded passes count as passes but not towards good rate.</p>
    {/if}
  {/if}
</aside>

<style>
  .primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-text);
    font-weight: 600;
  }
  .stats {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: 320px;
    max-width: 100%;
    z-index: 6;
    overflow-y: auto;
    padding: 12px 14px;
    background: var(--surface);
    border-left: 1px solid var(--border);
    box-shadow: -6px 0 16px rgb(0 0 0 / 0.18);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  h2 {
    margin: 0;
    font-size: 16px;
  }
  h3 {
    margin: 14px 0 6px;
    font-size: 13px;
  }
  .hint {
    color: var(--text-dim);
    font-size: 13px;
  }
  .small {
    font-size: 12px;
  }
  .label {
    display: block;
    color: var(--text-dim);
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .now,
  .totals {
    display: flex;
    gap: 18px;
    margin: 12px 0;
    font-variant-numeric: tabular-nums;
  }
  .goal .row {
    align-items: center;
  }
  .goal input {
    width: 110px;
  }
  .link {
    padding: 2px 4px;
    font-size: 13px;
  }
  .sections,
  .focus {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .sections li {
    padding: 10px;
    margin-bottom: 8px;
    border-radius: 8px;
    background: var(--surface2);
  }
  .row {
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dim {
    color: var(--text-dim);
    font-size: 12px;
    flex: none;
  }
  .meter {
    height: 6px;
    margin: 8px 0;
    border-radius: 3px;
    background: var(--border);
    overflow: hidden;
  }
  .fill {
    height: 100%;
    background: var(--good);
  }
  dl {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 4px;
    margin: 0;
    font-variant-numeric: tabular-nums;
  }
  dt {
    color: var(--text-dim);
    font-size: 11px;
  }
  dd {
    margin: 0;
    font-size: 13px;
  }
  .hot {
    margin: 8px 0 0;
    font-size: 12px;
    color: var(--danger);
  }
  .focus li {
    padding: 4px 0;
    border-bottom: 1px solid var(--border);
    font-size: 13px;
  }
</style>
