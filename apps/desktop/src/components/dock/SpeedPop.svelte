<!-- The speed: a step, any number, or the beats a minute that makes. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { nextPercent, percentFor } from '../../player/bpm.ts';
  import { tempoAtTick } from '../../player/timeline.ts';
  import { SPEED_RANGE } from '../../settings/settings.ts';
  import Button from '../../ui/Button.svelte';
  import NumberField from '../../ui/NumberField.svelte';
  import Popup from '../../ui/Popup.svelte';

  let { app, opener, onclose }: { app: App; opener?: HTMLElement; onclose: () => void } = $props();

  const [MIN, MAX] = [SPEED_RANGE[0] * 100, SPEED_RANGE[1] * 100];
  const percent = $derived(Math.round(app.speed * 100));
  /** The song's own tempo where it is now. */
  const tempo = $derived.by(() => {
    const bar = app.timeline?.bars[app.bar];
    return app.timeline && bar ? tempoAtTick(app.timeline, bar.startTick) : 0;
  });
</script>

<Popup title="Speed" {opener} {onclose} width={320}>
  <div class="steps" role="group" aria-label="Steps">
    {#each [50, 60, 70, 80, 90, 100] as p (p)}
      <Button size="small" kind={p === percent ? 'main' : 'quiet'} aria-pressed={p === percent} aria-label="{p} %" onclick={() => app.setSpeed(p / 100)}>{p}</Button>
    {/each}
  </div>
  <input
    type="range"
    min={MIN}
    max={MAX}
    value={percent}
    aria-label="Speed"
    aria-valuetext="{percent} %"
    oninput={(e) => app.setSpeed(e.currentTarget.valueAsNumber / 100)}
  />
  <div class="is">
    <NumberField label="Speed in per cent" unit="%" width={84} min={MIN} max={MAX} value={percent} onchange={(n) => app.setSpeed(n / 100)} />
    <span class="is">
      <span class="dim">is</span>
      {#if tempo}
        <NumberField
          label="Beats a minute"
          unit="BPM"
          width={92}
          min={Math.ceil(tempo * SPEED_RANGE[0])}
          max={Math.floor(tempo * SPEED_RANGE[1])}
          value={Math.round(tempo * app.speed)}
          onchange={(n) => app.setSpeed(percentFor(tempo, n) / 100)}
          onstep={(by) => app.setSpeed(nextPercent(tempo, percent, by, MIN, MAX) / 100)}
        />
      {/if}
    </span>
  </div>
</Popup>

<style>
  .steps {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 4px;
  }
  .steps :global(button) {
    padding: 0;
  }
  input {
    display: block;
    width: 100%;
    margin: 18px 0 14px;
  }
  .is {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .is :global(.number) {
    flex: none;
  }
  .dim {
    color: var(--dim);
  }
  @media (pointer: coarse) {
    .steps {
      grid-template-columns: repeat(3, 1fr);
      gap: 6px;
    }
  }
</style>
