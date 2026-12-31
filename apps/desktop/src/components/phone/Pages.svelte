<!--
  The pages on a phone (docs/07#places, docs/design/img/phone.webp): one page, and the way to the others along the bottom.
  The open song stays loaded behind them.
-->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { contextMenu } from '../../menus/trigger.ts';
  import Band from './Band.svelte';
  import Bands from './Bands.svelte';
  import BottomNav from './BottomNav.svelte';
  import Home from './Home.svelte';
  import Settings from './Settings.svelte';
  import Songs from './Songs.svelte';

  let { app }: { app: App } = $props();

  const PAGES = { home: Home, songs: Songs, bands: Bands, band: Band, settings: Settings };
  const Page = $derived(PAGES[app.page]);
</script>

<div class="pages phone">
  <!-- Each page begins at its top. -->
  {#key app.page}
    <main
      id="page"
      tabindex="-1"
      aria-labelledby="page-name"
      data-scrolls
      use:contextMenu={{
        state: app.contextMenu,
        label: 'Songs',
        items: () => (app.page === 'home' || app.page === 'songs' ? (m) => m.libraryBackgroundMenu(m.libraryMenuHost(app, () => {}, app.page === 'home')) : null),
      }}
    >
      <div class="inner"><Page {app} /></div>
    </main>
  {/key}
  <BottomNav {app} />
</div>

<style>
  .pages {
    position: absolute;
    inset: 0;
    z-index: 1;
    display: flex;
    flex-direction: column;
    height: 100vh;
    height: 100dvh;
    background: var(--frame);
  }
  main {
    flex: 1;
    min-height: 0;
    padding: env(safe-area-inset-top) env(safe-area-inset-right) 0 env(safe-area-inset-left);
    overflow: hidden auto;
    overscroll-behavior: contain;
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
    max-width: 640px;
    margin: 0 auto;
    padding: 0 16px 24px;
  }
</style>
