<!--
  A song in a list: play it, its name, its shape, key and tempo, when it was last played, how hard it is, and its menu. A click
  anywhere on the row goes to the song. One row of the grid in SongList, which moves the keyboard through it (`data-col`).
-->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { playedLabel, type SongEntry } from '../../library/library.ts';
  import { menuButton } from '../../menus/contextMenu.svelte.ts';
  import type { MenuBuild } from '../../menus/menu.ts';
  import { contextMenu } from '../../menus/trigger.ts';
  import { nameField } from '../../platform/focus.ts';
  import { agoInWords } from '../../shared/activity.ts';
  import { bandName } from '../../shared/shared.svelte.ts';
  import DotsThree from '../../ui/icons/DotsThree.svelte';
  import Play from '../../ui/icons/Play.svelte';
  import MiniMap from '../../ui/MiniMap.svelte';
  import { keyText, shapeOf } from './shape.ts';

  let {
    app,
    entry: e,
    row,
    top,
    tab,
    menu,
    renaming,
    onrenamed,
    about,
    tall = false,
  }: {
    app: App;
    entry: SongEntry;
    /** Its place in the whole list, from 1 for the headings. */
    row: number;
    top: number;
    /** The control Tab goes to, when it is in this row. */
    tab: number | null;
    menu: (e: SongEntry) => MenuBuild;
    renaming: boolean;
    /** With the new name; null when it stays. `key`: ended with a key. */
    onrenamed: (title: string | null, key: boolean) => void;
    about?: string;
    /** The song's shape is under its name (SongList). */
    tall?: boolean;
  } = $props();

  const shape = $derived(app.summaries.of(e.id));
  const rec = $derived(e.source === 'shared' ? app.shared.byId(e.id) : undefined);
  const fresh = $derived(rec ? app.shared.isNew(rec) : app.isNew(e));
  const changed = $derived(!!rec && app.shared.isChanged(rec));
  const source = $derived(
    e.source === 'builtin'
      ? 'Demo'
      : rec
        ? bandName(rec)
        : e.author === 'claude'
          ? `${e.artist ? `${e.artist}, ` : ''}${e.edited ? 'Claude and you' : 'Claude'}`
          : (e.artist ?? (e.author === 'import' ? 'Imported' : 'You')),
  );
  const origin = $derived(
    e.source === 'builtin'
      ? 'A demo song: your progress is not kept'
      : rec
        ? (e.artist ?? '')
        : e.author === 'claude'
          ? e.edited
            ? 'Written by Claude, edited by you'
            : 'Written by Claude'
          : e.author === 'import'
            ? 'Imported file'
            : 'Written by you',
  );
  const played = $derived(app.lastPracticed[e.id]);
  let draft = $derived(renaming ? e.title : '');

  /** Made when the pointer comes: the first date formatted in a page takes about 15 ms. */
  function hoverTitle(text: () => string) {
    return (el: HTMLElement) => {
      const set = () => (el.title = text());
      el.addEventListener('pointerenter', set);
      return () => el.removeEventListener('pointerenter', set);
    };
  }
</script>

<div
  class="row"
  class:tall
  role="row"
  aria-rowindex={row}
  data-song={e.id}
  style:transform="translateY({top}px)"
  use:contextMenu={{ state: app.contextMenu, label: e.title, items: () => menu(e) }}
>
  <div role="gridcell" class="play-cell">
    <button class="play" data-col="0" tabindex={tab === 0 ? 0 : -1} aria-label="Play {e.title}" title="Play" onclick={() => void app.playSong(e)}><Play size={14} /></button>
  </div>
  <div role="gridcell" class="song">
    {#if renaming}
      <form
        onsubmit={(ev) => {
          ev.preventDefault();
          onrenamed(draft, true);
        }}
      >
        <input
          use:nameField
          bind:value={draft}
          maxlength="120"
          aria-label="New title for {e.title}"
          onkeydown={(ev) => {
            if (ev.key !== 'Escape') return;
            ev.stopPropagation();
            onrenamed(null, true);
          }}
          onblur={() => onrenamed(draft, false)}
        />
      </form>
    {:else}
      <button class="open" data-col="1" tabindex={tab === 1 ? 0 : -1} onclick={() => void app.openSong(e)}>
        <span class="line"
          >{#if fresh}<span class="badge" title={rec ? 'Added to the band, not opened here yet' : 'New from Claude, not opened yet'}>new</span
            >{:else if changed}<span class="changed-dot" role="img" aria-label="Changed" title="Changed since you last opened it"></span
            >{/if}{#if rec && app.drafts.get(e.id) && !app.smallScreen}<span class="badge" title="Claude’s draft waits for your review">draft</span>{/if}<span class="title"
            >{e.title}</span
          ></span
        >
        {#if !tall}<span class="meta" title={about || origin || undefined}
          >{#if about !== undefined}{about}{:else if changed && rec?.changedBy && rec.changedAt}{rec.changedBy} changed it {agoInWords(rec.changedAt)}{:else}{source}{/if}</span
        >{:else if shape}<MiniMap parts={shapeOf(shape)} />{/if}
      </button>
    {/if}
  </div>
  {#if !tall}<div role="gridcell" class="form">{#if shape}<MiniMap parts={shapeOf(shape)} />{/if}</div>
  <div role="gridcell" class="key" title={shape?.key && shape.key.length > 3 ? keyText(shape.key) : undefined}>{shape?.key ? keyText(shape.key) : ''}</div>
  <div role="gridcell" class="tempo">{shape ? `${Math.round(shape.tempo)} BPM` : ''}</div>
  {/if}<div role="gridcell" class="played">
    {#if played}<span {@attach hoverTitle(() => `Last played ${new Date(played).toLocaleString()}`)}>{playedLabel(played)}</span
      >{:else if app.playedKnown && !(e.source === 'builtin' && app.place === 'home')}not yet{/if}
  </div>
  {#if !tall}<div role="gridcell" class="level">
    {#if e.difficulty}<span class="dots" role="img" aria-label="{e.difficulty} of 5" title="Difficulty {e.difficulty} of 5"
        >{#each { length: 5 }, i (i)}<i class:full={i < e.difficulty}></i>{/each}</span
      >{/if}
  </div>
  <div role="gridcell" class="more-cell">
    <button class="ghost more" data-col="2" tabindex={tab === 2 ? 0 : -1} aria-label="More actions for {e.title}" title="More" {@attach menuButton(app.contextMenu, e.title, menu(e))}
      ><DotsThree size={18} /></button
    >
  </div>{/if}
</div>

<style>
  .row {
    position: absolute;
    top: 0;
    left: -10px;
    right: -10px;
    display: grid;
    grid-template-columns: var(--columns);
    align-items: center;
    gap: 12px;
    height: var(--row);
    padding: 0 10px;
    border-radius: 10px;
    /* Its buttons make `dim` ink under the pointer: here only the row is under it. */
    --second: var(--dim);
    color: var(--dim);
    font-size: 13px;
  }
  .row:hover,
  .row:focus-within {
    background: var(--key);
  }
  .row > div {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* Rings, and what lies over the row. */
  .row > :is(.play-cell, .song, .more-cell) {
    overflow: visible;
  }
  .open {
    display: flex;
    flex-direction: column;
    justify-content: center;
    width: 100%;
    height: var(--row);
    padding: 0;
    border: 0;
    border-radius: 0;
    background: none;
    font-weight: 500;
    text-align: left;
  }
  .open:hover:not(:disabled) {
    background: none;
  }
  /* The whole row is its button; play and ⋯ lie over it. */
  .open::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: 10px;
  }
  .open:focus-visible {
    outline: none;
  }
  .open:focus-visible::after {
    outline: 2.5px solid var(--ink);
    outline-offset: -2.5px;
  }
  .play-cell,
  .more-cell {
    position: relative;
    z-index: 1;
  }
  .line {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .title,
  .meta {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title {
    font-size: 15px;
    font-weight: 600;
    line-height: 1.25;
  }
  .meta {
    color: var(--second);
    font-size: 13px;
    line-height: 1.35;
  }
  .play {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    padding: 0;
    border-radius: 50%;
    color: var(--dim);
  }
  .row:hover .play,
  .row:focus-within .play {
    background: var(--ink);
    color: var(--on-ink);
  }
  .play:hover:not(:disabled) {
    background: var(--ink-hover);
    color: var(--on-ink);
  }
  .more {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    margin-left: -6px;
    padding: 0;
    opacity: 0;
  }
  .row:hover .more,
  .row:focus-within .more,
  .more:global([aria-expanded='true']) {
    opacity: 1;
  }
  .more:hover:not(:disabled) {
    background: var(--key2);
  }
  @media (hover: none) {
    .more {
      opacity: 1;
    }
  }
  /* On a phone's Home, on the frame. Play stays quiet: the song shown large has the main button. */
  .tall {
    font-size: 13.5px;
  }
  .tall .open {
    min-height: 44px;
  }
  .tall .song :global(.map) {
    width: 100%;
    height: 10px;
    margin-top: 7px;
  }
  .tall .played {
    line-height: 1.35;
    text-align: right;
    white-space: normal;
  }
  .tall .play {
    width: 44px;
    height: 44px;
  }
  .row.tall:is(:hover, :focus-within) .play {
    background: var(--key2);
    color: var(--ink);
  }
  @media (hover: none) {
    .row.tall:hover:not(:focus-within) {
      background: none;
    }
    .row.tall:hover:not(:focus-within) .play {
      background: var(--key);
      color: var(--dim);
    }
  }
  input {
    width: 100%;
    height: 36px;
    font-size: 15px;
    font-weight: 600;
  }
  .form {
    display: grid;
  }
  .dots {
    display: flex;
    gap: 5px;
  }
  .dots i {
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: color-mix(in oklab, var(--ink) 30%, transparent);
  }
  .dots .full {
    background: var(--dim);
  }
  .badge {
    flex: none;
    padding: 0 5px;
    border-radius: 6px;
    background: var(--ink);
    color: var(--on-ink);
    font-size: 12px;
    font-weight: 600;
    line-height: 16px;
  }
  .changed-dot {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--ink);
  }
</style>
