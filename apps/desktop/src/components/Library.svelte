<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { parseQuery, practicedLabel, type SongEntry } from '../library/library.ts';
  import { LIBRARY_SORTS, type LibrarySort } from '../settings/settings.ts';

  let { app }: { app: App } = $props();

  const SORT_LABELS: Record<LibrarySort, string> = {
    newest: 'Newest',
    practiced: 'Last practiced',
    title: 'Title',
    difficulty: 'Difficulty',
  };

  /** Song being renamed inline, and the draft title. */
  let editing = $state<string | null>(null);
  let draft = $state('');

  function startRename(e: SongEntry) {
    editing = e.id;
    draft = e.title;
  }
  function finishRename(e: SongEntry, save: boolean) {
    if (editing !== e.id) return;
    editing = null;
    if (save) void app.renameSong(e, draft);
  }
  const focusSelect = (el: HTMLInputElement) => {
    el.focus();
    el.select();
  };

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
  <div class="tools">
    <label>
      Sort
      <select
        value={app.settings.library.sort}
        onchange={(ev) => app.setLibrarySort(ev.currentTarget.value as LibrarySort)}
        title={app.query && parseQuery(app.query).text ? 'Search results are ordered by match' : undefined}
      >
        {#each LIBRARY_SORTS as s (s)}
          <option value={s}>{SORT_LABELS[s]}</option>
        {/each}
      </select>
    </label>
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
        {#if editing === e.id}
          <form class="rename" onsubmit={(ev) => (ev.preventDefault(), finishRename(e, true))}>
            <input
              use:focusSelect
              bind:value={draft}
              maxlength="120"
              aria-label="New title for {e.title}"
              onkeydown={(ev) => ev.key === 'Escape' && (ev.stopPropagation(), finishRename(e, false))}
              onblur={() => finishRename(e, true)}
            />
          </form>
        {:else}
        <button class="row" ondblclick={() => e.source === 'imported' && startRename(e)} onclick={() => app.open(e)} aria-current={app.current?.id === e.id ? 'true' : undefined}>
          <span class="mark" title={authorTitle(e)} role="img" aria-label={authorTitle(e)}>{authorMark(e)}</span>
          <span class="text">
            <span class="title"
              >{#if app.isNew(e)}<span class="new" title="New from Claude, not opened yet">new</span>{/if}{e.title}</span
            >
            <span class="meta">
              {e.source === 'builtin' ? 'Demo · ' : ''}{e.format.toUpperCase()}{e.artist ? ` · ${e.artist}` : ''}{e.tags.length ? ` · ${e.tags.slice(0, 3).join(', ')}` : ''}
            </span>
          </span>
          {#if e.difficulty || app.lastPracticed[e.id]}
            <span class="side">
              {#if e.difficulty}
                <span class="dots" title="Difficulty {e.difficulty}/5" role="img" aria-label="Difficulty {e.difficulty} of 5"
                  >{'●'.repeat(e.difficulty)}{'○'.repeat(5 - e.difficulty)}</span
                >
              {/if}
              {#if app.lastPracticed[e.id]}
                {@const at = app.lastPracticed[e.id]!}
                <span class="practiced" title="Last practiced {new Date(at).toLocaleString()}">{practicedLabel(at)}</span>
              {/if}
            </span>
          {/if}
        </button>
        {#if e.source === 'imported'}
          <span class="actions">
            <button class="ghost" title="Rename (or double-click the song)" aria-label="Rename {e.title}" onclick={() => startRename(e)}>✎</button>
            <button class="ghost" title="Remove from library" aria-label="Remove {e.title} from library" onclick={() => app.removeSong(e)}>×</button>
          </span>
        {/if}
        {/if}
      </li>
    {:else}
      <li class="empty">
        {app.query ? 'No matches.' : 'No songs yet. Import a file or drop one here.'}
        {#if !app.settings.library.showExamples && !app.query}
          <button class="link" onclick={() => app.updateSettings((s) => (s.library.showExamples = true))}>Show the example songs</button>
        {/if}
      </li>
    {/each}
  </ul>
  {#if app.tags.length}
    {@const active = parseQuery(app.query).tags}
    <div class="tags" role="group" aria-label="Filter by tag">
      {#each app.tags as t (t.tag.toLowerCase())}
        {@const on = active.includes(t.tag.toLowerCase())}
        <button class="tag" class:on aria-pressed={on} title="{t.count} {t.count === 1 ? 'song' : 'songs'}" onclick={() => app.toggleTag(t.tag)}
          >#{t.tag}</button
        >
      {/each}
    </div>
  {/if}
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
  .side {
    margin-left: auto;
    flex: none;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 2px;
  }
  .practiced {
    font-size: 11px;
    color: var(--text-dim);
    white-space: nowrap;
  }
  .dots {
    font-size: 8px;
    letter-spacing: 1px;
    color: var(--text-dim);
  }
  .actions {
    position: absolute;
    right: 4px;
    top: 50%;
    transform: translateY(-50%);
    display: flex;
    gap: 2px;
    opacity: 0;
    background: var(--surface2);
    border-radius: 6px;
  }
  li:hover .actions,
  .actions:focus-within {
    opacity: 1;
  }
  .rename {
    flex: 1;
    display: flex;
    padding: 6px;
  }
  .rename input {
    flex: 1;
    min-width: 0;
  }
  .tools {
    display: flex;
    justify-content: flex-end;
    padding: 6px 10px;
    border-bottom: 1px solid var(--border);
    font-size: 12px;
    color: var(--text-dim);
  }
  .tools label {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .link {
    display: block;
    margin-top: 6px;
    padding: 0;
    background: none;
    border: none;
    color: var(--text);
    text-decoration: underline;
  }
  .empty {
    padding: 16px 8px;
    color: var(--text-dim);
  }
</style>
