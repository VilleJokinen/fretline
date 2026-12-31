<!-- The speed trainer as one sentence to fill in. The rare rules are under "More". -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { TRAINER_N_RANGE, TRAINER_PERCENT_RANGE, TRAINER_STEP_RANGE, type TrainerSettings } from '../../settings/settings.ts';
  import NumberField from '../../ui/NumberField.svelte';
  import Popup from '../../ui/Popup.svelte';
  import Select from '../../ui/Select.svelte';
  import Switch from '../../ui/Switch.svelte';

  let { app, opener, onclose }: { app: App; opener?: HTMLElement; onclose: () => void } = $props();

  const id = $props.id();
  const plan = $derived(app.trainerPlan);
  const grading = $derived(app.settings.practice.grading);
  const n = $derived(plan.advance === 'everyPass' ? 1 : plan.n);
  const p100 = (x: number) => Math.round(x * 100);
  const canStart = $derived(!!app.loop?.enabled);

  function passes(to: number) {
    app.setTrainer({ n: to, ...(app.settings.practice.trainer.advance === 'everyPass' ? { advance: 'everyN' as const } : {}) });
  }
  function ask(on: boolean) {
    app.updateSettings((s) => (s.practice.grading = on));
    app.replanTrainer();
  }
</script>

<Popup title="Trainer" {opener} {onclose} width={320}>
  {#snippet head()}
    <Switch
      aria-label="Trainer"
      aria-describedby={canStart ? undefined : `${id}-why`}
      disabled={!canStart && !app.trainer}
      checked={!!app.trainer}
      onchange={() => app.toggleTrainer()}
    />
  {/snippet}
  {#if !canStart && !app.trainer}<p class="why" id="{id}-why">It runs on a loop: turn one on first.</p>{/if}
  <div class="say">
    Start at
    <NumberField label="Start at" unit="%" width={54} min={TRAINER_PERCENT_RANGE[0]} max={TRAINER_PERCENT_RANGE[1]} step={5} value={p100(plan.start)} onchange={(v) => app.setTrainer({ startPercent: v })} />, go up
    <NumberField label="Go up" unit="%" width={46} min={TRAINER_STEP_RANGE[0]} max={TRAINER_STEP_RANGE[1]} value={p100(plan.step)} onchange={(v) => app.setTrainer({ step: v })} />
    after
    <NumberField label="After how many passes" width={30} min={TRAINER_N_RANGE[0]} max={TRAINER_N_RANGE[1]} value={n} onchange={passes} />
    {plan.advance === 'afterNGood' ? 'good ' : ''}{n === 1 ? 'pass' : 'passes'}, stop at
    <span class="last"><NumberField label="Stop at" unit="%" width={60} min={TRAINER_PERCENT_RANGE[0]} max={TRAINER_PERCENT_RANGE[1]} step={5} value={p100(plan.target)} onchange={(v) => app.setTrainer({ targetPercent: v })} />.</span>
  </div>
  <div class="ask"><Switch checked={grading} onchange={ask}>Ask me how each pass went</Switch></div>
  <details>
    <summary>More</summary>
    <div class="more">
      <Select
        label="Which passes count"
        value={plan.advance === 'afterNGood' ? 'good' : 'all'}
        disabled={!grading}
        options={[
          { value: 'good', label: 'Good ones' },
          { value: 'all', label: 'Every pass' },
        ]}
        onchange={(v) => app.setTrainer({ advance: v === 'good' ? 'afterNGood' : 'everyN', n })}
      />
      <Select
        label="After a bad pass"
        value={plan.onBad}
        options={[
          { value: 'hold', label: 'Stay at that speed' },
          { value: 'stepBack', label: 'Go one step back' },
        ]}
        onchange={(v) => app.setTrainer({ onBad: v as TrainerSettings['onBad'] })}
      />
      <Select
        label="At the last speed"
        value={plan.onTarget}
        options={[
          { value: 'stop', label: 'Stop playing' },
          { value: 'keep', label: 'Keep looping' },
          { value: 'push', label: 'Go one step past it' },
        ]}
        onchange={(v) => app.setTrainer({ onTarget: v as TrainerSettings['onTarget'] })}
      />
    </div>
  </details>
</Popup>

<style>
  .say {
    --field-high: 30px;
    font-size: 14px;
    line-height: 2.45;
  }
  .say :global(.number) {
    margin: 0 2px;
  }
  .say :global(input) {
    padding: 0;
    text-align: center;
  }
  .last {
    white-space: nowrap;
  }
  .why {
    margin: 0 0 4px;
    color: var(--dim);
  }
  .ask {
    margin-top: 12px;
  }
  details {
    margin-top: 12px;
  }
  summary {
    width: fit-content;
    color: var(--dim);
    font-weight: 500;
    cursor: pointer;
  }
  .more {
    display: grid;
    gap: 10px;
    margin-top: 10px;
  }
  @media (pointer: coarse) {
    .say :global(.number) {
      min-width: 44px;
    }
    .say {
      line-height: 3.4;
    }
  }
</style>
