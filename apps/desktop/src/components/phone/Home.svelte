<!-- Home on a phone (docs/design/img/phone.webp): the last song with one big button, the latest ones, and the band's news and this week under them. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { menuButton } from '../../menus/contextMenu.svelte.ts';
  import type { MenuBuild } from '../../menus/menu.ts';
  import Button from '../../ui/Button.svelte';
  import IconButton from '../../ui/IconButton.svelte';
  import MagnifyingGlass from '../../ui/icons/MagnifyingGlass.svelte';
  import SlidersHorizontal from '../../ui/icons/SlidersHorizontal.svelte';
  import BandNews from '../home/BandNews.svelte';
  import FirstRun from '../home/FirstRun.svelte';
  import Hero from '../home/Hero.svelte';
  import NoSongs from '../home/NoSongs.svelte';
  import SongList from '../home/SongList.svelte';
  import Week from '../home/Week.svelte';
  import Lazy from '../Lazy.svelte';
  import { notices } from '../onDemand.ts';
  import AddButton from './AddButton.svelte';
  import PageTop from './PageTop.svelte';

  let { app }: { app: App } = $props();

  const SHOWN = 5;
  const songs = $derived(app.homeSongs('recent').slice(0, SHOWN));
  const sortItems: MenuBuild = (m) => m.homeSortMenu(m.libraryMenuHost(app, () => {}, true));
</script>

<PageTop title="Home">
  <IconButton icon={MagnifyingGlass} label="Search" onclick={() => (app.paletteOpen = true)} />
  <AddButton {app} />
</PageTop>
<Lazy when later load={notices} props={{ app }} />
<div class="last"><Hero {app} first={app.firstRun} phone /></div>
<!-- Neither until the songs are known, so that one doesn't take the other's place. -->
{#if app.firstRun}
  <FirstRun {app} />
{:else if app.entries.length}
  <div class="songs-box"><SongList {app} entries={songs} label="Latest songs" tall /></div>
  {#if !songs.length}<NoSongs {app} says="Your other songs go here." />{/if}
  <div class="more">
    <Button kind="plain" onclick={() => app.showSongs()}>All songs</Button>
    <Button kind="plain" icon={SlidersHorizontal} {@attach menuButton(app.contextMenu, 'Sort', sortItems)}>Sort</Button>
  </div>
  <div class="rest">
    <BandNews {app} />
    <Week {app} />
  </div>
{/if}

<style>
  /* The card reaches further out than the text under it. */
  .last {
    margin: 0 -6px;
  }
  .songs-box {
    margin-top: 14px;
  }
  .more {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    margin: 0 -12px;
  }
  .rest {
    display: grid;
    gap: 22px;
    margin-top: 18px;
  }
</style>
