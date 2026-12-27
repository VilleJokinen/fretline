<!-- Every song: filters, headings that sort, and the search in the page's head (`search` below, shown by Pages). -->
<script lang="ts" module>
  export { search };
</script>

<script lang="ts">
  import { tick } from 'svelte';
  import type { App, SongFilter } from '../../app.svelte.ts';
  import { parseQuery } from '../../library/library.ts';
  import { menuButton } from '../../menus/contextMenu.svelte.ts';
  import { libraryBackgroundMenu } from '../../menus/library.ts';
  import { libraryMenuHost } from '../../menus/libraryHost.ts';
  import type { LibrarySort } from '../../settings/settings.ts';
  import Button from '../../ui/Button.svelte';
  import DotsThree from '../../ui/icons/DotsThree.svelte';
  import MagnifyingGlass from '../../ui/icons/MagnifyingGlass.svelte';
  import X from '../../ui/icons/X.svelte';
  import SongList from './SongList.svelte';
  import TagsFilter from './TagsFilter.svelte';

  let { app }: { app: App } = $props();

  const filters = $derived<{ key: string; label: string; filter: SongFilter }[]>([
    { key: 'all', label: 'Everything', filter: 'all' },
    { key: 'yours', label: 'Yours', filter: 'yours' },
    ...app.shared.rooms.map((b) => ({ key: b.room, label: b.name, filter: { room: b.room } })),
    ...(app.settings.library.showExamples ? [{ key: 'demos', label: 'Demo songs', filter: 'demos' as const }] : []),
  ]);
  const key = $derived(typeof app.songFilter === 'object' ? app.songFilter.room : app.songFilter);
  // A band that was left, or the demos when they are hidden: everything again.
  $effect(() => {
    if (!filters.some((f) => f.key === key)) app.songFilter = 'all';
  });

  const typed = $derived(parseQuery(app.query));
  /** The best match comes first while something is searched for, until a heading is pressed. */
  let sortedFor = $state('');
  const byMatch = $derived(!!typed.text && sortedFor !== typed.text);
  const songs = $derived.by(() => {
    if (!typed.text || byMatch) return app.filtered;
    const found = new Set(app.filtered);
    return app.inFilter.filter((e) => found.has(e));
  });
  const { sort, reverse } = $derived(app.settings.library);
  /** The latest and the newest are at the top by themselves: that is downwards. */
  const sorted = $derived(byMatch ? null : { by: sort, up: (sort === 'practiced' || sort === 'newest') === reverse });
  function sortBy(s: LibrarySort) {
    app.setLibrarySort(s, !byMatch);
    sortedFor = typed.text;
  }
  const activeTags = $derived(app.tags.filter((t) => typed.tags.includes(t.tag.toLowerCase())));
  const menuItems = () => libraryBackgroundMenu(libraryMenuHost(app, () => {}));

  /** Back where it was after a visit to a song; at the top when what is listed changes. */
  function place(node: HTMLElement) {
    const scroller = node.closest<HTMLElement>('[data-scrolls]')!;
    const save = () => (app.songsScroll = scroller.scrollTop);
    void tick().then(() => {
      scroller.scrollTop = app.songsScroll;
      scroller.addEventListener('scroll', save, { passive: true });
    });
    return () => scroller.removeEventListener('scroll', save);
  }
</script>

{#snippet search(app: App)}
  <label class="search">
    <MagnifyingGlass size={17} />
    <input type="search" placeholder="Find a song or #tag" aria-label="Find a song" bind:value={app.query} />
  </label>
{/snippet}

<div class="filters" {@attach place}>
  <div class="group" role="group" aria-label="Which songs">
    {#each filters as f (f.key)}
      <button class="ghost" class:on={f.key === key} aria-pressed={f.key === key} onclick={() => (app.songFilter = f.filter)}>{f.label}</button>
    {/each}
  </div>
  {#if app.tags.length}
    <span class="split" aria-hidden="true"></span>
    <TagsFilter {app} />
  {/if}
  {#each activeTags as t (t.tag.toLowerCase())}
    <button class="active" aria-label="Remove tag filter {t.tag}" onclick={() => app.toggleTag(t.tag)}>#{t.tag} <X size={11} /></button>
  {/each}
  <span class="count" role="status">{songs.length === 1 ? '1 song' : `${songs.length} songs`}</span>
  <button class="ghost menu" aria-label="More for all songs" title="More" {@attach menuButton(app.contextMenu, 'Songs', menuItems)}><DotsThree size={18} /></button>
</div>
<SongList {app} entries={songs} label="All songs" {sorted} onsort={sortBy} />
{#if !songs.length && app.entries.length}
  <div class="empty">
    {#if app.query}
      <p>No matches.</p>
      <Button onclick={() => (app.query = '')}>Show all of them</Button>
    {:else}
      <p>Nothing here yet. Bring your own tabs: Guitar Pro, MusicXML or alphaTex.</p>
      <Button onclick={() => app.pickFile()}>Import a file</Button>
      {#if !app.settings.library.showExamples}
        <Button kind="plain" onclick={() => app.updateSettings((s) => (s.library.showExamples = true))}>Show the demo songs</Button>
      {/if}
    {/if}
  </div>
{/if}

<style>
  .search {
    position: relative;
    display: block;
  }
  .search > :global(.icon) {
    position: absolute;
    top: 50%;
    left: 12px;
    translate: 0 -50%;
    color: var(--dim);
    pointer-events: none;
  }
  .search input {
    width: 100%;
    height: 40px;
    padding: 0 10px 0 37px;
    border-radius: 10px;
  }
  .filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-bottom: 14px;
  }
  .group {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .group button,
  .active {
    height: 32px;
    padding: 0 10px;
    border-radius: 8px;
    font-size: 13.5px;
    white-space: nowrap;
  }
  .group .on {
    font-weight: 600;
  }
  .active {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 500;
  }
  .split {
    width: 1px;
    height: 18px;
    margin: 0 6px;
    background: var(--line);
  }
  @media (max-width: 599px) {
    .split {
      display: none;
    }
  }
  .count {
    margin-left: auto;
    color: var(--dim);
    font-size: 13.5px;
  }
  .menu {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border-radius: 8px;
  }
  .empty {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    padding: 16px 0;
  }
  .empty p {
    flex-basis: 100%;
    margin: 0;
    color: var(--dim);
  }
</style>
