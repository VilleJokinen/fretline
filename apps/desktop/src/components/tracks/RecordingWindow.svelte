<!--
  Everything about recording that isn't done while you play: the input and its level, the tuner, the timing test and the
  export (docs/16). One window with four parts; `app.recordingPart` says which one shows.
-->
<script lang="ts">
  import { tick, untrack } from 'svelte';
  import type { App, RecordingPart } from '../../app.svelte.ts';
  import { DEMO_CANT } from '../../recording/messages.ts';
  import Button from '../../ui/Button.svelte';
  import ChoiceBar from '../../ui/ChoiceBar.svelte';
  import Window from '../../ui/Window.svelte';
  import ExportPart from './ExportPart.svelte';
  import InputPart from './InputPart.svelte';
  import TimingPart from './TimingPart.svelte';
  import Tuner from './Tuner.svelte';

  let { app }: { app: App } = $props();

  const rec = $derived(app.rec);
  const open = $derived(!!app.recordingPart);
  const PARTS: { value: RecordingPart; label: string }[] = [
    { value: 'input', label: 'Input' },
    { value: 'tune', label: 'Tuner' },
    { value: 'timing', label: 'Timing' },
    { value: 'export', label: 'Export' },
  ];
  // The part stays while the window closes.
  let part = $state<RecordingPart>('input');
  $effect(() => {
    if (app.recordingPart) part = app.recordingPart;
  });

  let body = $state<HTMLElement>();
  $effect(() => {
    if (open) void tick().then(() => body?.querySelector<HTMLElement>('.parts [aria-pressed="true"]')?.focus());
  });
  // What the timing test and the export say is said here too, but not what was said before.
  let before = $state<string | null>(null);
  $effect(() => {
    void [open, part];
    before = untrack(() => rec?.message ?? null);
  });
  const says = $derived(rec?.message && rec.message !== before ? rec.message : null);
  // A window never opens a second one.
  $effect(() => {
    if (app.upgradeFor) app.recordingPart = null;
  });

  function close() {
    rec?.cancelTest();
    app.recordingPart = null;
  }
</script>

<Window title="Recording" {open} width={500} onclose={close} class="recording-window">
  {#if open && rec}
    <div class="content" bind:this={body}>
      {#if !rec.available}
        <p>{DEMO_CANT}</p>
        <div><Button kind="main" onclick={() => (close(), void app.copyDemoToRecord())}>Make a copy</Button></div>
      {:else}
        <div class="parts">
          <ChoiceBar label="Part" options={PARTS} bind:value={() => part, (to) => (app.recordingPart = to)} />
        </div>
        {#if part === 'input'}
          <InputPart {app} {rec} />
        {:else if part === 'tune'}
          <Tuner {app} {rec} />
        {:else if part === 'timing'}
          <TimingPart {app} {rec} {says} />
        {:else}
          <ExportPart {rec} {says} />
        {/if}
      {/if}
    </div>
  {/if}
</Window>

<style>
  .content {
    display: grid;
    gap: 16px;
  }
  .parts :global(.segmented) {
    display: flex;
  }
  .parts :global(.segmented button) {
    flex: 1;
  }
  p {
    margin: 0;
  }
  .content :global(:is(p, ol, h3)) {
    margin: 0;
  }
  .content :global(h3) {
    font-size: 14px;
    font-weight: 700;
  }
  .content :global(.dim) {
    color: var(--dim);
  }
  .content :global(.dim-small) {
    color: var(--dim);
    font-size: 13.5px;
  }
  .content :global(.warn) {
    color: var(--danger);
    font-size: 13.5px;
  }
</style>
