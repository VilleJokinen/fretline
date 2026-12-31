<!--
  The pages (docs/07#places): the navigation on the left and the page on its card. The open song stays loaded behind them.
  A phone has its own (phone/Pages).
-->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { contextMenu } from '../../menus/trigger.ts';
  import Lazy from '../Lazy.svelte';
  import { bandPage, notices, settingsPage } from '../onDemand.ts';
  import AllSongs, { search } from './AllSongs.svelte';
  import BandButtons from './BandButtons.svelte';
  import Home from './Home.svelte';
  import PageHead from './PageHead.svelte';
  import { PLACES } from './places.ts';
  import SideNav from './SideNav.svelte';

  let { app }: { app: App } = $props();

  const title = $derived(app.page === 'band' ? (app.band?.name ?? 'Band') : PLACES[app.page].name);
  // The band was left, or its last song went. The list of bands is a phone's: here they are at the left.
  $effect(() => {
    if (app.page === 'bands' || (app.page === 'band' && !app.band)) app.go('home');
  });
  let asked = $state<'add' | 'rename' | 'leave' | null>(null);
</script>

{#snippet none()}{/snippet}
{#snippet find()}{@render search(app)}{/snippet}
{#snippet band()}{#if app.band}<BandButtons {app} band={app.band} onadd={() => (asked = 'add')} />{/if}{/snippet}

<div class="pages">
  <SideNav {app} />
  <main
    id="page"
    tabindex="-1"
    aria-labelledby="page-name"
    data-scrolls
    use:contextMenu={{ state: app.contextMenu, label: 'Songs', items: () => app.page === 'settings' ? null : (m) => m.libraryBackgroundMenu(m.libraryMenuHost(app, () => {}, app.page === 'home')) }}
  >
    <div class="inner">
      <PageHead {app} {title} find={app.page === 'songs' ? find : undefined} buttons={app.band ? band : app.page === 'settings' ? none : undefined} />
      <Lazy when later load={notices} props={{ app }} />
      {#if app.band}
        <Lazy when soon load={bandPage} props={{ app, band: app.band, asked, onask: (what) => (asked = what) }} />
      {:else if app.page === 'settings'}
        <Lazy when undo={() => (app.settingsOpen = false)} load={settingsPage} props={{ app }} />
      {:else if app.page === 'songs'}<AllSongs {app} />{:else}<Home {app} />{/if}
    </div>
  </main>
</div>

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
</style>
