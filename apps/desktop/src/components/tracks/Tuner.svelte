<!-- The recording window's tuner: the nearest open string of the track the next take goes on (docs/15). -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import type { RecordSession } from '../../recording/session.svelte.ts';
  import { readTuner } from '../../recording/tuner.ts';

  let { app, rec }: { app: App; rec: RecordSession } = $props();

  const track = $derived(app.mixer[rec.armed]?.name);
  // Cents against the nearest open string when there is one, else the nearest note.
  const tune = $derived(rec.tunerHz ? readTuner(rec.tunerHz, rec.tunerStrings) : null);
  const cents = $derived(tune ? (tune.string?.cents ?? tune.cents) : 0);
  const inTune = $derived(tune !== null && Math.abs(cents) <= 3);
  const at = $derived(Math.max(-50, Math.min(50, cents)));
  const signed = (c: number) => {
    const r = Math.round(c);
    return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${Math.abs(r)}`;
  };
</script>

{#if rec.armedIsDrums}
  <p>The next take goes on {track}. Drums aren’t tuned here: pick a guitar or a bass under Input.</p>
{:else}
  <div class="tuner" class:stale={rec.tunerStale} class:ok={inTune} data-testid="tuner" aria-live="polite">
    {#if tune}
      <strong class="tone">{tune.string ? tune.string.name : tune.note}</strong>
      <div
        class="scale"
        role="meter"
        aria-label="Tuning"
        aria-valuemin={-50}
        aria-valuemax={50}
        aria-valuenow={Math.round(at)}
        aria-valuetext="{signed(cents)} cents"
      >
        <span class="mid"></span>
        <span class="needle" style:left="{50 + at}%"></span>
      </div>
      <p>{inTune ? 'In tune' : cents < 0 ? 'Too low' : 'Too high'}, {signed(cents)} ¢</p>
      <p class="dim-small">
        {tune.hz.toFixed(1)} Hz{#if tune.string}, string {tune.string.number}{#if Math.abs(tune.string.cents) > 50}, hearing {tune.note}{/if}{/if}
      </p>
    {:else}
      <strong class="tone dim" aria-hidden="true">–</strong>
      <div class="scale" aria-hidden="true"><span class="mid"></span></div>
      <p>Tuner: play one open string</p>
      <p class="dim-small">For the tuning of {track}.</p>
    {/if}
  </div>
{/if}
{#if rec.inputError}<p class="warn" role="alert">{rec.inputError}</p>{/if}

<style>
  .tuner {
    display: grid;
    justify-items: center;
    gap: 6px;
    padding: 10px 0 6px;
  }
  .stale {
    opacity: 0.6;
  }
  .tone {
    font-size: 40px;
    line-height: 1.2;
  }
  .scale {
    position: relative;
    width: 100%;
    height: 14px;
    margin: 6px 0;
    border-radius: 7px;
    background: var(--key);
  }
  .mid {
    position: absolute;
    left: 50%;
    top: 0;
    bottom: 0;
    width: 2px;
    margin-left: -1px;
    background: var(--dim);
  }
  .needle {
    position: absolute;
    top: -3px;
    bottom: -3px;
    width: 5px;
    margin-left: -2.5px;
    border-radius: 3px;
    background: var(--ink);
  }
  .ok .needle {
    width: 14px;
    margin-left: -7px;
  }
</style>
