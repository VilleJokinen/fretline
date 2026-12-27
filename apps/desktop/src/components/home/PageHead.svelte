<!-- The top of a page: its name, the way to find a song, Import and New song. On a phone also the way to the other places. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { App } from '../../app.svelte.ts';
  import { keyLabel, keyTip } from '../../shortcuts/shortcuts.ts';
  import Button from '../../ui/Button.svelte';
  import DownloadSimple from '../../ui/icons/DownloadSimple.svelte';
  import List from '../../ui/icons/List.svelte';
  import MagnifyingGlass from '../../ui/icons/MagnifyingGlass.svelte';
  import Plus from '../../ui/icons/Plus.svelte';

  let {
    app,
    title,
    phone,
    onmenu,
    find,
    buttons,
  }: {
    app: App;
    title: string;
    phone: boolean;
    onmenu: () => void;
    /** Instead of the way to the search window: a field that narrows this page's list. */
    find?: Snippet;
    /** Instead of all that is here on Home and All songs: what a page of its own has to offer. */
    buttons?: Snippet;
  } = $props();
</script>

<header class:phone>
  {#if phone}<Button kind="plain" class="go" icon={List} aria-haspopup="dialog" onclick={onmenu}>Menu</Button>{/if}
  <h1 id="page-name">{title}</h1>
  {#if buttons}
    {@render buttons()}
  {:else}
    <div class="find">
      {#if find}{@render find()}{:else}
        <button class="search" aria-keyshortcuts="Control+K" onclick={() => (app.paletteOpen = true)}
          ><MagnifyingGlass size={17} /><span class="words">Find a song or command</span>{#if !phone}<span class="keys" aria-hidden="true"
              >{keyLabel(app, 'palette').replace('+', ' ')}</span
            >{/if}</button
        >
      {/if}
    </div>
    <Button size="large" icon={DownloadSimple} title={keyTip(app, 'Import a file', 'importFile')} onclick={() => app.pickFile()}>Import</Button>
    {#if app.settings.display.tabEditor && !phone}
      <Button size="large" icon={Plus} title={keyTip(app, 'New song', 'newSong')} onclick={() => app.run('newSong')}>New song</Button>
    {/if}
  {/if}
</header>

<style>
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    margin-bottom: 22px;
  }
  h1 {
    flex: 1;
    min-width: 0;
    margin: 0;
    overflow: hidden;
    font-size: 26px;
    font-weight: 700;
    letter-spacing: -0.012em;
    /* 40 px. */
    line-height: 1.5385;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .find {
    flex: 0 1 270px;
    min-width: 170px;
  }
  .search {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    height: 40px;
    padding: 0 12px;
    border-radius: 10px;
    color: var(--dim);
    font-weight: 500;
    text-align: left;
  }
  .words {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .keys {
    font-size: 12.5px;
    white-space: nowrap;
  }
  /* No room for all of it: the search gets a line of its own, on a phone with Import beside it. */
  @media (max-width: 899px) {
    .find {
      order: 1;
      flex: 1 0 100%;
    }
  }
  .phone {
    gap: 8px;
    margin-bottom: 16px;
  }
  .phone h1 {
    flex-basis: calc(100% - 110px);
  }
  .phone .find {
    order: 0;
    flex: 1 0 150px;
    min-width: 0;
  }
</style>
