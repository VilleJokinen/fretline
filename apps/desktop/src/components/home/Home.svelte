<!-- The start page: the last song, and the latest ones under it. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { menuButton } from '../../menus/contextMenu.svelte.ts';
  import { homeSortMenu } from '../../menus/library.ts';
  import { libraryMenuHost } from '../../menus/libraryHost.ts';
  import Button from '../../ui/Button.svelte';
  import SlidersHorizontal from '../../ui/icons/SlidersHorizontal.svelte';
  import Goal from './Goal.svelte';
  import Hero from './Hero.svelte';
  import SongList from './SongList.svelte';

  let { app }: { app: App } = $props();

  const SHOWN = 9;
  /** The user's most used tags, beside the bands: those on more than one song. */
  const TAGS = 3;

  type Filter = Parameters<App['homeSongs']>[0];
  const filters = $derived<{ key: string; label: string; filter: Filter }[]>([
    { key: 'recent', label: 'Recent', filter: 'recent' },
    ...app.shared.rooms.map((b) => ({ key: `band ${b.room}`, label: b.name, filter: { room: b.room } })),
    ...app.ownTags.filter((t) => t.count > 1).slice(0, TAGS).map((t) => ({ key: `tag ${t.tag.toLowerCase()}`, label: t.tag, filter: { tag: t.tag } })),
  ]);
  let key = $state('recent');
  /** The band or the tag may be gone. */
  const on = $derived(filters.find((f) => f.key === key) ?? filters[0]!);
  const songs = $derived(app.homeSongs(on.filter).slice(0, SHOWN));
  const sortItems = () => homeSortMenu(libraryMenuHost(app, () => {}, true));
</script>

<Hero {app} />
<div class="columns">
  <section aria-labelledby="home-songs">
    <div class="head">
      <h2 id="home-songs">Songs</h2>
      <div class="filters" role="group" aria-label="Which songs">
        {#each filters as f (f.key)}
          <button class="ghost" class:on={f.key === on.key} aria-pressed={f.key === on.key} onclick={() => (key = f.key)}>{f.label}</button>
        {/each}
        <button class="ghost" {@attach menuButton(app.contextMenu, 'Sort', sortItems)}><SlidersHorizontal size={15} /><span>Sort</span></button>
      </div>
    </div>
    <SongList {app} entries={songs} label="Songs, {on.label}" />
    {#if !songs.length && app.entries.length}
      <div class="empty">
        <p>Nothing here yet. Try a demo, or bring your own tabs: Guitar Pro, MusicXML or alphaTex.</p>
        <Button onclick={() => void app.openStarterDemo()}>Open a demo song</Button>
        <Button onclick={() => app.pickFile()}>Import a file</Button>
        {#if !app.settings.library.showExamples}
          <Button kind="plain" onclick={() => app.updateSettings((s) => (s.library.showExamples = true))}>Show the demo songs</Button>
        {/if}
      </div>
    {/if}
  </section>
  <aside>
    {#if app.daily}<Goal goal={app.daily} />{/if}
  </aside>
</div>

<style>
  .columns {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 316px;
    gap: 34px;
    margin-top: 26px;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 6px;
    margin-bottom: 8px;
  }
  h2 {
    flex: 1;
    margin: 0;
    font-size: 17px;
    font-weight: 700;
    line-height: 32px;
  }
  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .filters button {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    height: 32px;
    max-width: 180px;
    padding: 0 10px;
    border-radius: 8px;
    font-size: 13.5px;
    white-space: nowrap;
  }
  .filters .on {
    font-weight: 600;
  }
  .empty {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    padding: 8px 0;
  }
  .empty p {
    flex-basis: 100%;
    margin: 0;
    color: var(--dim);
  }
  /* Nothing to put beside the songs: they get the room. */
  @media (max-width: 1279px) {
    .columns {
      grid-template-columns: minmax(0, 1fr);
      gap: 20px;
    }
  }
</style>
