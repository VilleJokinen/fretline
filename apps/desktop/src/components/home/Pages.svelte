<!--
  The pages (docs/07#places): the navigation on the left and the page on its card. The open song stays loaded behind them.
-->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { libraryBackgroundMenu } from '../../menus/library.ts';
  import { libraryMenuHost } from '../../menus/libraryHost.ts';
  import { contextMenu } from '../../menus/trigger.ts';
  import BackupNotice from '../BackupNotice.svelte';
  import Lazy from '../Lazy.svelte';
  import { navSheet } from '../onDemand.ts';
  import AllSongs, { search } from './AllSongs.svelte';
  import Home from './Home.svelte';
  import PageHead from './PageHead.svelte';
  import SideNav from './SideNav.svelte';

  let { app, phone }: { app: App; phone: boolean } = $props();

  let menuOpen = $state(false);
  $effect(() => {
    if (!phone) menuOpen = false;
  });
  const title = $derived(app.page === 'home' ? 'Home' : 'All songs');
  const settings = (page: 'backup' | 'account') => () => {
    app.settingsPage = page;
    app.settingsOpen = true;
  };
</script>

{#snippet find()}{@render search(app)}{/snippet}

<div class="pages" class:phone>
  {#if !phone}<SideNav {app} />{/if}
  <main
    id="page"
    tabindex="-1"
    aria-labelledby="page-name"
    data-scrolls
    use:contextMenu={{ state: app.contextMenu, label: 'Songs', items: () => libraryBackgroundMenu(libraryMenuHost(app, () => {}, app.page === 'home')) }}
  >
    <div class="inner">
      <PageHead {app} {title} {phone} onmenu={() => (menuOpen = true)} find={app.page === 'songs' ? find : undefined} />
      <BackupNotice {phone} backup={app.backup} cloud={app.cloudBackup} openSettings={settings('backup')} openAccount={settings('account')} />
      {#if app.page === 'home'}<Home {app} />{:else}<AllSongs {app} />{/if}
    </div>
  </main>
</div>
{#if phone}
  <Lazy when={menuOpen} keep soon undo={() => (menuOpen = false)} load={navSheet} props={{ app, open: menuOpen, onClose: () => (menuOpen = false) }} />
{/if}

<style>
  .pages {
    position: absolute;
    inset: 0;
    z-index: 1;
    display: grid;
    grid-template-columns: 212px minmax(0, 1fr);
    padding: 0 env(safe-area-inset-right) 0 env(safe-area-inset-left);
    background: var(--frame);
  }
  main {
    margin: 10px 10px 10px 0;
    border-radius: 14px;
    background: var(--page);
    overflow: hidden auto;
  }
  main:focus-visible {
    outline-offset: -3px;
  }
  /* The app puts the focus here when the user goes from place to place. That shows only to someone who uses the keys. */
  main:global([data-quiet]):focus-visible,
  main:focus:not(:focus-visible) {
    outline: none;
  }
  .inner {
    padding: 24px 32px;
  }
  @media (max-width: 1179px) {
    .inner {
      padding: 20px;
    }
  }
  .phone {
    grid-template-columns: minmax(0, 1fr);
  }
  .phone > main {
    margin: 0;
    border-radius: 0;
  }
  .phone .inner {
    padding: 12px 14px calc(24px + env(safe-area-inset-bottom));
  }
</style>
