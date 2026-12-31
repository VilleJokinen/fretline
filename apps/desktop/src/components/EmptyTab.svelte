<!-- The first line of a new song's tab, before anything is on it: its strings with their names, the meter and the speed. -->
<script lang="ts">
  import { noteName } from './tuningNames.ts';

  let { tuning, meter, tempo, bars }: { tuning: readonly string[]; meter: readonly [number, number]; tempo: number; bars: number } = $props();

  const APART = 15;
  const LEFT = 34;
  /** Room for the meter before the first beat. */
  const SIGNATURE = 34;
  const names = $derived(tuning.map(noteName));
  // The same height with four strings and with seven, so that the window doesn't move under the pointer.
  const top = $derived(76 - ((tuning.length - 1) * APART) / 2);
  const bottom = $derived(top + (tuning.length - 1) * APART);
  const drawn = $derived(Math.min(bars, 4));
  const whole = $derived(bars <= 4);
  /** A place on the line, from 0 (the start) to 1 (the end), as a length. */
  const at = (part: number) => `calc(${LEFT + SIGNATURE}px + (100% - ${LEFT + SIGNATURE + 14}px) * ${part})`;
  const says = $derived(
    `Empty tab: ${tuning.length} strings, ${names.join(' ')} from the top down, ${meter.join('/')}, ${tempo} BPM, ${bars} ${bars === 1 ? 'bar' : 'bars'}`,
  );
</script>

<div class="empty-tab" role="img" aria-label={says}>
  <span class="tempo">{tempo} BPM</span>
  {#each names as name, i (i)}
    <span class="name" style:top="{top + i * APART}px">{name}</span>
    <span class="string" style:top="{top + i * APART}px" class:open={!whole}></span>
  {/each}
  <span class="signature" style:top="{(top + bottom) / 2}px"><b>{meter[0]}</b><b>{meter[1]}</b></span>
  {#each { length: drawn } as _, b (b)}
    <span class="bar-line" class:end={whole && b === drawn - 1} style:left={at((b + 1) / drawn)} style:top="{top}px" style:height="{bottom - top}px"></span>
    {#each { length: meter[0] } as _, n (n)}
      <span class="pulse" style:left={at((b + (n + 0.35) / meter[0]) / drawn)} style:top="{bottom + 13}px"></span>
    {/each}
  {/each}
  <span class="bar-line" style:left="{LEFT}px" style:top="{top}px" style:height="{bottom - top}px"></span>
</div>

<style>
  .empty-tab {
    position: relative;
    height: 148px;
    overflow: hidden;
    border-radius: 12px;
    background: var(--frame);
  }
  .empty-tab span {
    position: absolute;
  }
  .tempo {
    top: 6px;
    left: 34px;
    color: var(--dim);
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
  }
  .name {
    left: 0;
    width: 26px;
    color: var(--ink);
    font-size: 12.5px;
    font-weight: 600;
    line-height: 15px;
    text-align: right;
    transform: translateY(-50%);
  }
  .string {
    right: 14px;
    left: 34px;
    height: 1px;
    background: var(--score-staff-line);
  }
  /* There is more of it. */
  .open {
    right: 0;
  }
  .bar-line {
    width: 1px;
    background: var(--score-bar-separator);
  }
  .end {
    width: 4px;
    margin-left: -3px;
  }
  .signature {
    left: 40px;
    display: grid;
    width: 22px;
    background: var(--frame);
    color: var(--score-glyph);
    font-size: 21px;
    font-variant-numeric: tabular-nums;
    line-height: 20px;
    text-align: center;
    transform: translateY(-50%);
  }
  .pulse {
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: var(--score-staff-line);
  }
</style>
