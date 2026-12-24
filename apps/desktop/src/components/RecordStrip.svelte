<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import type { RecordSession } from '../recording/session.svelte.ts';

  // Shown while a take records outside Tracks, so Play and Edit always say what is happening and how to stop.
  let { app, rec }: { app: App; rec: RecordSession } = $props();

  const track = $derived(app.mixer[rec.armed]?.name ?? 'track');
  const label = $derived(rec.status === 'starting' ? 'Starting' : rec.status === 'saving' ? 'Saving take' : 'Recording');
  const db = $derived(rec.level.peak > 0 ? 20 * Math.log10(rec.level.peak) : -60);
  const fill = $derived(Math.max(0, Math.min(1, (db + 60) / 60)));
</script>

<div class="rec-strip float" role="group" aria-label="Recording">
  <span class="dot" class:live={rec.status === 'recording'} aria-hidden="true"></span>
  <span class="what">{label} · {track}</span>
  <span class="meter" aria-hidden="true"><span style:width="{fill * 100}%"></span></span>
  <button type="button" class="stop" disabled={rec.status !== 'recording'} onclick={() => void app.toggleRecording()}>Stop</button>
</div>

<style>
  .rec-strip {
    position: absolute;
    left: 50%;
    bottom: 10px;
    transform: translateX(-50%);
    z-index: 20;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 8px 6px 12px;
    font-size: 13px;
  }
  /* Above the view control, which takes the width there. */
  @media (max-width: 1099px) {
    :global(.app:not(.phone, .practice)) .rec-strip {
      bottom: 66px;
    }
  }
  .dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--dim);
  }
  .dot.live {
    background: var(--record);
  }
  .meter {
    width: 90px;
    height: 6px;
    border-radius: 3px;
    background: var(--key2);
    overflow: hidden;
  }
  .meter span {
    display: block;
    height: 100%;
    background: var(--ink);
  }
</style>
