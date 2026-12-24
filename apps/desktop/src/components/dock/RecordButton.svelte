<!--
  Record, and in the same place Stop with the length of the take: the one red thing on the screen. In Tracks the toolbar
  has the red one, so there it stays a tile.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import type { App } from '../../app.svelte.ts';
  import type { RecordSession } from '../../recording/session.svelte.ts';
  import { keyTip } from '../../shortcuts/shortcuts.ts';
  import { clockText } from './clock.ts';
  import Clock from './Clock.svelte';
  import Record from '../../ui/icons/Record.svelte';
  import Stop from '../../ui/icons/Stop.svelte';
  import Tile from '../../ui/Tile.svelte';

  let { app, rec, running }: { app: App; rec: RecordSession; running: boolean } = $props();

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

  // One takes the other's place: the focus goes along.
  let box = $state<HTMLElement>();
  let had = false;
  $effect.pre(() => {
    void running;
    had = !!box?.contains(document.activeElement);
  });
  $effect(() => {
    void running;
    if (had) void tick().then(() => box?.querySelector('button')?.focus());
  });
</script>

{#if running}
  <div class="box" bind:this={box} role="group" aria-label="Recording">
    <span class="meter" title="How loud the input is" aria-hidden="true"><span style:height="{fill * 100}%"></span></span>
    <!-- Not disabled while it starts or saves: that would drop the focus. -->
    <button class="stop" class:waits aria-disabled={waits || undefined} onclick={press} title={waits ? undefined : keyTip(app, 'Stop recording', 'record')} aria-label={stopping ? 'Stop recording' : undefined}>
      {#if stopping}<Stop size={22} /><span>Stop, <Clock text={length} /></span>{:else}{rec.status === 'starting' ? 'Starting' : 'Saving'}{/if}
    </button>
  </div>
{:else}
  <div class="box" bind:this={box}>
    <Tile
      icon={stopping ? Stop : Record}
      record={!stopping}
      on={stopping}
      disabled={waits}
      onclick={press}
      title={keyTip(app, stopping ? 'Stop recording' : `Record ${app.mixer[rec.armed]?.name ?? 'a take'}`, 'record')}
      aria-label={stopping ? 'Stop recording' : 'Record'}>{stopping ? 'Stop' : 'Record'}</Tile
    >
  </div>
{/if}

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
  .stop:not(.waits) {
    background: var(--record);
    color: var(--on-ink);
  }
  .stop:not(.waits):hover {
    background: color-mix(in oklab, var(--record) 88%, var(--ink));
  }
  .waits,
  .waits:hover:not(:disabled) {
    background: var(--key);
    color: var(--dim);
    cursor: default;
  }
</style>
