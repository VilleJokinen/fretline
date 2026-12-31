<!--
  Record, and in the same place Stop with the length of the take: the one red thing on the screen. `big`: the main button
  of Tracks, which says what it records, and why when it can't.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import type { App } from '../../app.svelte.ts';
  import type { RecordSession } from '../../recording/session.svelte.ts';
  import { keyLabel } from '../../shortcuts/shortcuts.ts';
  import { clockText, trackInText } from './clock.ts';
  import Clock from './Clock.svelte';
  import Lazy from '../Lazy.svelte';
  import { cantRecord } from '../onDemand.ts';
  import Record from '../../ui/icons/Record.svelte';
  import Stop from '../../ui/icons/Stop.svelte';
  import Tile from '../../ui/Tile.svelte';
  import Tooltip from '../../ui/Tooltip.svelte';

  let { app, rec, running, big = false }: { app: App; rec: RecordSession; running: boolean; big?: boolean } = $props();

  let length = $state(clockText(0));
  $effect(() => {
    if (!running) return;
    length = clockText(0);
    const id = setInterval(() => (length = clockText(rec.takeMs)), 250);
    return () => clearInterval(id);
  });
  const stopping = $derived(rec.status === 'recording');
  const waits = $derived(rec.status === 'saving' || rec.status === 'starting');
  const press = () => {
    if (!waits) void app.toggleRecording();
  };
  const fill = $derived(Math.max(0, Math.min(1, rec.level.peak > 0 ? (20 * Math.log10(rec.level.peak) + 60) / 60 : 0)));

  const what = $derived(trackInText(app.mixer[rec.armed]?.name ?? 'a take'));
  /** What passes by itself isn't a reason: a press says it. */
  const cannot = $derived(big && !running && !!rec.hindrance && rec.hindrance.what !== 'busy');

  // One takes the other's place: the focus goes along.
  let box = $state<HTMLElement>();
  let had = false;
  $effect.pre(() => {
    void [running, cannot];
    had = !!box?.contains(document.activeElement);
  });
  $effect(() => {
    void [running, cannot];
    if (had) void tick().then(() => box?.querySelector('button')?.focus());
  });
</script>

<div class="box" bind:this={box} role={running || cannot ? 'group' : undefined} aria-label={running || cannot ? 'Recording' : undefined}>
  {#if running}
    <span class="meter" aria-hidden="true"><span style:height="{fill * 100}%"></span></span>
    <!-- Not disabled while it starts or saves: that would drop the focus. -->
    <button class="stop" class:waits aria-disabled={waits || undefined} onclick={press} aria-label={stopping ? 'Stop recording' : undefined}>
      {#if stopping}<Stop size={22} /><span>Stop<span class="length">, <Clock text={length} /></span></span>{:else}{rec.status === 'starting' ? 'Starting' : 'Saving'}{/if}
    </button>
  {:else if cannot}
    <Lazy when load={cantRecord} props={{ app, rec }} />
  {:else if big}
    <Tooltip text="Record a take" keys={keyLabel(app, 'record')}>
      <button class="stop primary go" onclick={press}><Record size={24} /><span class="what">Record {what}</span></button>
    </Tooltip>
  {:else}
    <Tile icon={Record} record onclick={press} tip="Record" keys={keyLabel(app, 'record')} aria-label="Record">Record</Tile>
  {/if}
</div>

<style>
  .box {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .meter {
    display: flex;
    align-items: flex-end;
    width: 6px;
    height: 40px;
    border-radius: 3px;
    background: var(--trough);
    overflow: hidden;
  }
  .meter span {
    width: 100%;
    background: var(--ink);
  }
  .stop {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 9px;
    min-width: 131px;
    height: 52px;
    padding: 0 18px 0 14px;
    border-radius: 12px;
    font-size: 15px;
    white-space: nowrap;
  }
  .go {
    max-width: 240px;
  }
  /* As on every ink button (ui/Button.svelte). */
  .go :global(.icon) {
    color: color-mix(in oklab, var(--record) 82%, var(--on-ink));
  }
  .what {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .stop:not(.waits, .go) {
    background: var(--record);
    color: var(--on-ink);
  }
  .stop:not(.waits, .go):hover {
    background: color-mix(in oklab, var(--record) 88%, var(--ink));
  }
  .waits,
  .waits:hover:not(:disabled) {
    background: var(--key);
    color: var(--dim);
    cursor: default;
  }
</style>
