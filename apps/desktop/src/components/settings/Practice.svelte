<!-- Settings → Practice: looping, the daily goal, and what the speed trainer does when a song doesn't say. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import {
    DAILY_MINUTES_RANGE,
    TRAINER_N_RANGE,
    TRAINER_PERCENT_RANGE,
    TRAINER_STEP_RANGE,
    type TrainerSettings,
  } from '../../settings/settings.ts';
  import { keyLabel } from '../../shortcuts/shortcuts.ts';
  import ChoiceBar from '../../ui/ChoiceBar.svelte';
  import NumberField from '../../ui/NumberField.svelte';
  import Select from '../../ui/Select.svelte';
  import Group from './Group.svelte';
  import Row from './Row.svelte';

  let { app }: { app: App } = $props();
  const practice = $derived(app.settings.practice);
  const trainer = $derived(practice.trainer);
  const set = (to: Partial<TrainerSettings>) => app.updateSettings((s) => void Object.assign(s.practice.trainer, to));
  /** Its keys as in Play: in Edit they write into the tab. */
  const key = (a: 'gradeGood' | 'gradeBad') => keyLabel({ settings: app.settings }, a);
</script>

<Group title="Looping">
  <Row title="Count-in when looping" wide>
    {#snippet children(ids)}
      <ChoiceBar
        labelledby={ids.title}
        value={practice.loopCountIn}
        options={[
          { value: 'everyPass', label: 'Every pass' },
          { value: 'firstPass', label: 'First pass only' },
        ]}
        onchange={(mode) => app.setLoopCountIn(mode)}
      />
    {/snippet}
  </Row>
  <Row
    title="Ask after each pass how it went"
    sub="Good ({key('gradeGood')}) or Again ({key('gradeBad')}). The speed trainer goes by the answers."
    checked={practice.grading}
    onchange={(on) => app.updateSettings((s) => (s.practice.grading = on))}
  />
</Group>
<Group title="Playing">
  <Row
    title="Stop goes back to where you started"
    checked={practice.returnToStart}
    onchange={(on) => app.updateSettings((s) => (s.practice.returnToStart = on))}
  />
  <Row title="Daily goal" sub="Shown on Home. 0 is no goal.">
    <NumberField
      label="Daily goal (min, 0 = off)"
      unit="min"
      width={96}
      value={practice.dailyMinutes}
      min={DAILY_MINUTES_RANGE[0]}
      max={DAILY_MINUTES_RANGE[1]}
      onchange={(n) => app.setDailyMinutes(n)}
    />
  </Row>
</Group>
<Group title="Speed trainer">
  <p>For songs that don’t come with a start, a target and a step of their own. Claude usually writes them.</p>
  <Row title="Start at, climb to, in steps of" wide>
    <NumberField label="Start %" unit="%" value={trainer.startPercent} min={TRAINER_PERCENT_RANGE[0]} max={TRAINER_PERCENT_RANGE[1]} onchange={(startPercent) => set({ startPercent })} />
    <NumberField label="Target %" unit="%" value={trainer.targetPercent} min={TRAINER_PERCENT_RANGE[0]} max={TRAINER_PERCENT_RANGE[1]} onchange={(targetPercent) => set({ targetPercent })} />
    <NumberField label="Step %" unit="%" value={trainer.step} min={TRAINER_STEP_RANGE[0]} max={TRAINER_STEP_RANGE[1]} onchange={(step) => set({ step })} />
  </Row>
  <Row title="Speed up after" wide>
    {#if trainer.advance !== 'everyPass'}
      <NumberField
        label="N"
        title="Passes before it speeds up"
        value={trainer.n}
        width={56}
        min={TRAINER_N_RANGE[0]}
        max={TRAINER_N_RANGE[1]}
        onchange={(n) => set({ n })}
      />
    {/if}
    <Select
      aria-label="Speed up"
      value={trainer.advance}
      options={[
        { value: 'afterNGood', label: 'good passes' },
        { value: 'everyN', label: 'passes, good or bad' },
        { value: 'everyPass', label: 'every pass' },
      ]}
      onchange={(advance) => set({ advance })}
    />
  </Row>
  <Row title="On a bad pass" wide>
    <Select
      aria-label="On a bad pass"
      value={trainer.onBad}
      options={[
        { value: 'hold', label: 'Keep the speed' },
        { value: 'stepBack', label: 'Go back a step' },
      ]}
      onchange={(onBad) => set({ onBad })}
    />
  </Row>
  <Row title="At the target" wide>
    <Select
      aria-label="At target"
      value={trainer.onTarget}
      options={[
        { value: 'keep', label: 'Keep looping' },
        { value: 'push', label: 'Go one step beyond' },
        { value: 'stop', label: 'Stop' },
      ]}
      onchange={(onTarget) => set({ onTarget })}
    />
  </Row>
</Group>
