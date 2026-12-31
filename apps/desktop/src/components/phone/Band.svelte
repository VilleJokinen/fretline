<!-- A band's page on a phone: the desktop's, under its name, the way back to the bands and its two buttons. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import BandButtons from '../home/BandButtons.svelte';
  import { PLACES } from '../home/places.ts';
  import Lazy from '../Lazy.svelte';
  import { bandPage, notices } from '../onDemand.ts';
  import PageTop from './PageTop.svelte';

  let { app }: { app: App } = $props();

  let asked = $state<'add' | 'rename' | 'leave' | null>(null);
  // The band was left, or its last song went.
  $effect(() => {
    if (!app.band) app.go(app.pageBefore);
  });
  const back = $derived({ to: app.pageBefore === 'home' ? 'Home' : PLACES.bands.name, go: () => app.go(app.pageBefore) });
</script>

{#if app.band}
  <PageTop title={app.band.name} {back} />
  <Lazy when later load={notices} props={{ app }} />
  <div class="buttons"><BandButtons {app} band={app.band} onadd={() => (asked = 'add')} /></div>
  <Lazy when soon load={bandPage} props={{ app, band: app.band, asked, onask: (what) => (asked = what) }} />
{/if}

<style>
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 18px;
  }
  .buttons:empty {
    display: none;
  }
  .buttons > :global(button) {
    flex: 1 1 auto;
  }
</style>
