<!-- How loud the input is, −60 to 0 dB, with the loudest of the last moments marked. `full` also has the marks for a good level and the number. -->
<script lang="ts">
  import { untrack } from 'svelte';
  import { CLIP } from '../../recording/inputTest.ts';
  import type { RecordSession } from '../../recording/session.svelte.ts';
  import { dbOf, dbText, share } from './level.ts';

  let { rec, full = false }: { rec: RecordSession; full?: boolean } = $props();

  const db = $derived(dbOf(rec.level.peak));
  // Peak hold: the loudest recent peak stays marked for 1.5 s.
  let hold = $state({ db: -Infinity, at: 0 });
  $effect(() => {
    void [rec.level, rec.input];
    const d = db;
    untrack(() => {
      const now = performance.now();
      // No input is open: nothing was loud.
      if (!rec.input) hold = { db: -Infinity, at: 0 };
      else if (d >= hold.db || now - hold.at > 1500) hold = { db: d, at: now };
    });
  });
</script>

<div class="line">
  <div
    class="meter"
    class:clip={rec.level.peak >= CLIP}
    role="meter"
    aria-label="Input level"
    aria-valuemin={-60}
    aria-valuemax={0}
    aria-valuenow={Math.max(-60, Math.round(db))}
    aria-valuetext="{dbText(db)} dB"
  >
    <div class="bar" style:width="{share(db) * 100}%"></div>
    {#if hold.db > -60}<span class="hold" style:left="{share(hold.db) * 100}%"></span>{/if}
    {#if full}
      <span class="tick" style:left="80%"></span>
      <span class="tick" style:left="90%"></span>
    {/if}
  </div>
  {#if full}<span class="db" aria-hidden="true">{dbText(hold.db)} dB</span>{/if}
  {#if full || rec.clipped}
    <button
      class="clip-light"
      class:on={rec.clipped}
      onclick={() => (rec.clipped = false)}
      title={rec.clipped ? 'The input clipped: turn the gain down. Click to clear.' : 'Lights up when the input clips'}
      aria-label={rec.clipped ? 'CLIP: the input clipped, click to clear' : 'CLIP light, off'}>CLIP</button
    >
  {/if}
</div>

<style>
  .line {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 22px;
  }
  .meter {
    position: relative;
    flex: 1;
    height: 8px;
    border-radius: 4px;
    background: var(--trough);
    overflow: hidden;
  }
  .bar {
    height: 100%;
    background: var(--ink);
  }
  .clip .bar {
    background: var(--danger);
  }
  .hold,
  .tick {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    margin-left: -1px;
  }
  .hold {
    background: var(--ink);
  }
  .tick {
    background: var(--dim);
  }
  .db {
    min-width: 46px;
    color: var(--dim);
    font-size: 13px;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }
  .clip-light {
    padding: 1px 6px;
    border-radius: 6px;
    color: var(--dim);
    font-size: 12.5px;
    font-weight: 700;
  }
  .clip-light.on,
  .clip-light.on:hover:not(:disabled) {
    background: var(--danger);
    color: var(--on-ink);
  }
</style>
