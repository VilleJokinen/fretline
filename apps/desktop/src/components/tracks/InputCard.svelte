<!-- What the next take is recorded from, at the bottom of the panel: the input, its level, and the ways into the recording window. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import type { RecordSession } from '../../recording/session.svelte.ts';
  import { DEMO_CANT } from '../../recording/messages.ts';
  import Button from '../../ui/Button.svelte';
  import LevelMeter from './LevelMeter.svelte';

  let { app, rec }: { app: App; rec: RecordSession } = $props();

  const channel = $derived(app.settings.recording.channel);
  const from = $derived.by(() => {
    if (!rec.input) return rec.inputError ? null : 'No input is open.';
    const which = channel !== 'mix' ? `input ${channel}` : rec.input.channels === 1 ? 'input 1' : 'all inputs mixed';
    return `${rec.input.name}, ${which}`;
  });
</script>

<section class="card input-card" aria-label="Input">
  <h3>Input</h3>
  {#if !rec.available}
    <p>{DEMO_CANT}</p>
    <div class="ways"><Button size="small" onclick={() => void app.copyDemoToRecord()}>Make a copy</Button></div>
  {:else}
    {#if from}<p title={from} class="from">{from}</p>{/if}
    <LevelMeter {rec} />
    {#if rec.inputError}<p class="bad" role="alert">{rec.inputError}{#if rec.reconnecting}{' '}Trying again…{/if}</p>{/if}
    {#each rec.inputNotes as note (note)}<p class="bad">{note}</p>{/each}
    <div class="ways">
      <Button size="small" onclick={() => app.openRecording('input')}>Change</Button>
      {#if !rec.armedIsDrums}<Button size="small" disabled={!rec.input} onclick={() => app.openRecording('tune')}>Tune</Button>{/if}
      <Button size="small" disabled={!rec.input} onclick={() => app.openRecording('timing')}>Test timing</Button>
    </div>
  {/if}
</section>

<style>
  .card {
    display: grid;
    gap: 6px;
    margin-top: 18px;
    padding: 13px 14px;
    border-radius: 12px;
    background: var(--key);
  }
  h3,
  p {
    margin: 0;
  }
  h3 {
    font-size: 14px;
    font-weight: 700;
  }
  p {
    color: var(--dim);
    font-size: 13.5px;
  }
  .from {
    margin-top: -4px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .bad {
    color: var(--danger);
  }
  .ways {
    display: flex;
    gap: 6px;
    margin-top: 2px;
  }
  .ways :global(button) {
    background: var(--page);
  }
  .ways :global(button:hover:not(:disabled)) {
    background: var(--key2);
  }
</style>
