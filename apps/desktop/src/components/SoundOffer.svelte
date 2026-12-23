<!-- A phone's first start: the better-sounds download, as an offer that stays until answered. It has a
     row of its own above the transport, so it covers nothing. Nothing downloads without a tap. -->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { PACK } from '../player/soundfonts.ts';

  let { app }: { app: App } = $props();
</script>

<section class="sound-offer" aria-label="Better sounds">
  <p>
    <strong>Better sounds?</strong> Fuller guitars, basses and drums, {PACK.sizeMb} MB, one time. On mobile data it counts against your
    plan.
  </p>
  <div class="buttons">
    {#if app.packProgress === null}
      <button onclick={() => app.finishSoundOffer()}>Not now</button>
      <button class="primary" onclick={() => void app.downloadSoundPack()}>Download {PACK.sizeMb} MB</button>
    {:else}
      <!-- Only the word is announced: a percentage read out at every step would drown everything else. -->
      <span role="status">Downloading…</span>
      <span>{Math.round(app.packProgress * 100)} %</span>
    {/if}
  </div>
</section>

<style>
  .sound-offer {
    grid-area: offer;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    padding: 8px 12px;
    background: var(--surface2);
    border-top: 1px solid var(--border);
    font-size: 13px;
  }
  p {
    flex: 1 1 240px;
    margin: 0;
  }
  .buttons {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    margin-left: auto;
    min-height: 44px;
  }
  button {
    min-height: 44px;
    min-width: 88px;
  }
  .primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-text);
    font-weight: 600;
  }
</style>
