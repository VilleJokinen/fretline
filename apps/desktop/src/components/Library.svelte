<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import type { SongEntry } from '../library/library.ts';

  let { app }: { app: App } = $props();

  // Built-in songs are test fixtures and demos shipped with the app, whatever their meta.author says.
  const authorMark = (e: SongEntry) => (e.source === 'builtin' ? 'D' : e.author === 'claude' ? 'C' : e.author === 'import' ? 'I' : 'U');
  const authorTitle = (e: SongEntry) =>
    e.source === 'builtin'
      ? 'Built-in demo (practice stats are not kept)'
      : e.author === 'claude'
        ? 'Written by Claude'
        : e.author === 'import'
          ? 'Imported file'
          : 'Written by you';
</script>

<aside class="library" aria-label="Library">
  <div class="head">
    <input type="search" placeholder="Search songs" bind:value={app.query} aria-label="Search songs" />
    <button onclick={() => app.pickFile()} title="Import a file (Ctrl+O)">Import</button>
  </div>
  {#if app.daily}
    {@const d = app.daily}
    <div class="goal" title="Daily goal: {d.goalMinutes} min (Settings → Practice)">
      <span>{d.todayMinutes} / {d.goalMinutes} min today</span>
      <span class="streak" class:met={d.metToday}>{d.streak ? `${d.streak}-day streak` : 'No streak yet'}</span>
      <div class="meter"><div class="fill" style:width="{Math.min(100, (d.todayMinutes / d.goalMinutes) * 100)}%"></div></div>
    </div>
  {/if}
  <ul>
    {#each app.filtered as e (e.id)}
      <li class:active={app.current?.id === e.id}>
        <button class="row" onclick={() => app.open(e)} aria-current={app.current?.id === e.id ? 'true' : undefined}>
          <span class="mark" title={authorTitle(e)} role="img" aria-label={authorTitle(e)}>{authorMark(e)}</span>
          <span class="text">
            <span class="title">{e.title}</span>
            <span class="meta">
              {e.source === 'builtin' ? 'Demo · ' : ''}{e.format.toUpperCase()}{e.artist ? ` · ${e.artist}` : ''}{e.tags.length ? ` · ${e.tags.slice(0, 3).join(', ')}` : ''}
            </span>
          </span>
          {#if e.difficulty}
            <span class="dots" title="Difficulty {e.difficulty}/5" role="img" aria-label="Difficulty {e.difficulty} of 5">{'●'.repeat(e.difficulty)}{'○'.repeat(5 - e.difficulty)}</span>
          {/if}
        </button>
        {#if e.source === 'imported'}
          <button class="remove ghost" title="Remove from library" aria-label="Remove {e.title} from library" onclick={() => app.removeSong(e)}>×</button>
        {/if}
      </li>
    {:else}
      <li class="empty">{app.query ? 'No matches.' : 'No songs yet. Import a file or drop one here.'}</li>
    {/each}
  </ul>
</aside>

<style>
  .library {
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--surface);
    border-right: 1px solid var(--border);
  }
  .head {
    display: flex;
    gap: 6px;
    padding: 10px;
    border-bottom: 1px solid var(--border);
  }
  .goal {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 4px 8px;
    padding: 8px 10px;
    border-bottom: 1px solid var(--border);
    font-size: 12px;
    color: var(--text-dim);
    font-variant-numeric: tabular-nums;
  }
  .streak.met {
    color: var(--text);
    font-weight: 600;
  }
  .goal .meter {
    flex-basis: 100%;
    height: 4px;
    border-radius: 2px;
    background: var(--border);
    overflow: hidden;
  }
  .goal .fill {
    height: 100%;
    background: var(--section);
  }
  input {
    flex: 1;
    min-width: 0;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 4px;
    overflow: auto;
    flex: 1;
  }
  li {
    position: relative;
    display: flex;
    border-radius: 6px;
    /* Large libraries: skip layout and paint of rows outside the viewport. */
    content-visibility: auto;
    contain-intrinsic-size: auto 52px;
  }
  li.active {
    background: var(--surface2);
  }
  .row {
    flex: 1;
    display: flex;
    gap: 10px;
    align-items: center;
    text-align: left;
    background: none;
    border: none;
    padding: 8px;
    min-width: 0;
  }
  .row:hover {
    background: var(--surface2);
  }
  .mark {
    flex: none;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    display: grid;
    place-items: center;
    font-size: 11px;
    font-weight: 700;
    background: var(--border);
    color: var(--text-dim);
  }
  .text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .title,
  .meta {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .meta {
    font-size: 12px;
    color: var(--text-dim);
  }
  .dots {
    margin-left: auto;
    font-size: 8px;
    letter-spacing: 1px;
    color: var(--text-dim);
  }
  .remove {
    position: absolute;
    right: 4px;
    top: 50%;
    transform: translateY(-50%);
    opacity: 0;
  }
  li:hover .remove,
  .remove:focus-visible {
    opacity: 1;
  }
  .empty {
    padding: 16px 8px;
    color: var(--text-dim);
  }
</style>
