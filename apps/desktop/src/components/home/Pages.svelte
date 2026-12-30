<!--
  The pages (docs/07#places): the navigation on the left and the page on its card. The open song stays loaded behind them.
-->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { contextMenu } from '../../menus/trigger.ts';
  import Button from '../../ui/Button.svelte';
  import Plus from '../../ui/icons/Plus.svelte';
  import UserPlus from '../../ui/icons/UserPlus.svelte';
  import Lazy from '../Lazy.svelte';
  import { bandPage, navSheet, notices, settingsPage } from '../onDemand.ts';
  import AllSongs, { search } from './AllSongs.svelte';
  import Home from './Home.svelte';
  import PageHead from './PageHead.svelte';
  import SideNav from './SideNav.svelte';

  let { app, phone }: { app: App; phone: boolean } = $props();

  let menuOpen = $state(false);
  $effect(() => {
    if (!phone) menuOpen = false;
  });
  const title = $derived(app.band?.name ?? { home: 'Home', songs: 'All songs', band: 'Band', settings: 'Settings' }[app.page]);
  // The band was left, or its last song went.
  $effect(() => {
    if (app.page === 'band' && !app.band) app.go('home');
  });
  let asked = $state<'add' | 'rename' | 'leave' | null>(null);
  /** Songs and links go to the band only when its server can be asked, and by someone who may. */
  const closed = $derived(
    !app.band || !app.online || (app.shared.conn?.shared.room === app.band.room && (app.shared.readOnly || app.shared.state === 'offline')),
  );
</script>

{#snippet none()}{/snippet}
{#snippet find()}{@render search(app)}{/snippet}
{#snippet band()}
  {#if app.band && app.shared.mayInvite(app.band)}
    {@const id = app.band.base.id}
    <Button size="large" icon={Plus} disabled={closed} onclick={() => (asked = 'add')}>Add a song</Button>
    <Button kind="main" size="large" icon={UserPlus} disabled={closed} onclick={() => void app.shared.invite(id)}>Invite</Button>
  {/if}
{/snippet}

<div class="pages" class:phone>
  {#if !phone}<SideNav {app} />{/if}
  <main
    id="page"
    tabindex="-1"
    aria-labelledby="page-name"
    data-scrolls
    use:contextMenu={{ state: app.contextMenu, label: 'Songs', items: () => app.page === 'settings' ? null : (m) => m.libraryBackgroundMenu(m.libraryMenuHost(app, () => {}, app.page === 'home')) }}
  >
    <div class="inner">
      <PageHead {app} {title} {phone} onmenu={() => (menuOpen = true)} find={app.page === 'songs' ? find : undefined} buttons={app.band ? band : app.page === 'settings' ? none : undefined} />
      <Lazy when later load={notices} props={{ app }} />
      {#if app.band}
        <Lazy when soon load={bandPage} props={{ app, band: app.band, asked, onask: (what) => (asked = what) }} />
      {:else if app.page === 'settings'}
        <Lazy when undo={() => (app.settingsOpen = false)} load={settingsPage} props={{ app }} />
      {:else if app.page === 'songs'}<AllSongs {app} />{:else}<Home {app} />{/if}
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
