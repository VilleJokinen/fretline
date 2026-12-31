<!-- The top of a phone's player (docs/design/img/phone.webp): back, the song and the part you play, who is here, and More. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { PRODUCT_NAME } from '../../product.ts';
  import CaretLeft from '../../ui/icons/CaretLeft.svelte';
  import DotsThreeVertical from '../../ui/icons/DotsThreeVertical.svelte';
  import BandButton from '../BandButton.svelte';
  import PartYouPlay from '../PartYouPlay.svelte';
  import More from './More.svelte';

  let { app }: { app: App } = $props();

  let open = $state(false);
  let more = $state<HTMLButtonElement>();
</script>

<header class="topbar">
  <button class="ghost songs" aria-label="Songs" data-layer={app.place === 'song' ? 'click' : undefined} onclick={() => app.go()}><CaretLeft size={20} /></button>
  <div class="name">
    <h1>{app.songTitle || PRODUCT_NAME}</h1>
    <PartYouPlay {app} under />
  </div>
  {#if app.current?.source === 'shared' && app.shared.state}<BandButton {app} />{/if}
  <!-- The side panels are opened from it, and give the focus back to it. -->
  <button class="ghost more" bind:this={more} data-panel="mix progress band" aria-haspopup="dialog" aria-expanded={open} onclick={() => (open = true)} aria-label="More"
    ><DotsThreeVertical size={22} /></button
  >
</header>
<More {app} {open} from={more} onclose={() => (open = false)} />

<style>
  .topbar {
    display: flex;
    align-items: center;
    height: calc(52px + env(safe-area-inset-top));
    padding: env(safe-area-inset-top) 6px 0;
  }
  .topbar > button {
    display: grid;
    flex: none;
    place-items: center;
    width: 44px;
    height: 44px;
    padding: 0;
  }
  .name {
    position: relative;
    flex: 1;
    align-self: stretch;
    min-width: 0;
    margin: 2px 0;
  }
  h1 {
    position: relative;
    z-index: 1;
    margin: 0;
    padding: 4px 8px 0;
    overflow: hidden;
    font-size: 17px;
    font-weight: 700;
    letter-spacing: -0.005em;
    line-height: 22px;
    text-overflow: ellipsis;
    white-space: nowrap;
    pointer-events: none;
  }
  /* No part yet, while the song is on its way: in the middle. */
  h1:only-child {
    line-height: 40px;
  }
  /* Two are enough here. How many notes there are is in More. */
  .topbar > :global(.band-button) {
    flex: none;
    justify-content: center;
    height: 44px;
  }
  .topbar :global(.band-button :is(.open, .avatar:nth-child(n + 3))) {
    display: none;
  }
  /* Lying down the tab needs the height: the part stands beside the name. */
  @media (max-height: 500px) and (min-width: 480px) {
    .topbar {
      height: calc(44px + env(safe-area-inset-top));
    }
    .name {
      display: flex;
      margin: 0;
    }
    h1 {
      flex: 0 1 auto;
      padding-top: 0;
      line-height: 44px;
    }
    .name > :global(.part) {
      position: static;
      flex: none;
      align-items: center;
      height: 44px;
      padding: 2px 8px 0;
    }
    .name > :global(.part .icon) {
      margin: 0;
    }
  }
</style>
