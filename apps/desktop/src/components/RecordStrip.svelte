<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import type { RecordSession } from '../recording/session.svelte.ts';

  // A phone, while a take records: its dock has no Record button that could turn into Stop.
  let { app, rec }: { app: App; rec: RecordSession } = $props();

  const track = $derived(app.mixer[rec.armed]?.name ?? 'track');
  const label = $derived(rec.status === 'starting' ? 'Starting' : rec.status === 'saving' ? 'Saving take' : 'Recording');
  const db = $derived(rec.level.peak > 0 ? 20 * Math.log10(rec.level.peak) : -60);
  const fill = $derived(Math.max(0, Math.min(1, (db + 60) / 60)));
</script>

<div class="rec-strip float" role="group" aria-label="Recording">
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
  .stop:not(:disabled),
  .stop:hover:not(:disabled) {
    background: var(--record);
    color: var(--on-ink);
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
