<!-- What goes into the file: which takes, and the backing audio, each with its size. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import Button from '../../ui/Button.svelte';
  import { counted, mb } from './size.ts';

  let { app }: { app: App } = $props();
  const sum = $derived(app.shareSummary);
  const dur = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
</script>

{#if sum.total > 0}
  <div class="pick">
    <h3>Recorded takes</h3>
    <div class="quick">
      <Button size="small" onclick={() => app.shareSelect('active')}>Active only</Button>
      <Button size="small" onclick={() => app.shareSelect('all')}>All</Button>
      <Button size="small" onclick={() => app.shareSelect('none')}>None</Button>
    </div>
  </div>
  {#each app.shareTakes as track (track.key)}
    <fieldset>
      <legend>{track.name}</legend>
      {#each track.takes as k (k.take.id)}
        <label>
          <input type="checkbox" checked={app.shareChosen.has(k.take.id)} onchange={(e) => app.shareToggle(k.take.id, e.currentTarget.checked)} />
          <span class="name">{k.take.name}{track.active === k.take.id ? ' (active)' : ''}</span>
          <span class="dim">{dur(k.take.durationMs)} · {mb(k.bytes)}</span>
        </label>
      {/each}
    </fieldset>
  {/each}
{/if}
{#if app.shareBacking}
  {@const b = app.shareBacking}
  <label class="backing">
    <input type="checkbox" bind:checked={app.shareWithBacking} />
    <span class="name">Include backing audio</span>
    <span class="dim">{counted(b.clips.clips.length, 'clip')} · {mb(b.bytes)}</span>
  </label>
{/if}
{#if sum.total > 0}
  <p role="status">
    {sum.count === 0 ? 'No takes' : `${sum.count} of ${counted(sum.total, 'take')}`}: about {sum.bytes ? mb(sum.bytes) : '0 MB'} of audio. Every take adds its full size, so leave out
    the ones you don’t need.
  </p>
{/if}

<style>
  .pick {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }
  .quick {
    display: flex;
    gap: 6px;
  }
  fieldset {
    margin: 10px 0 0;
    padding: 0;
    border: 0;
  }
  legend {
    padding: 0 0 2px;
    color: var(--dim);
    font-size: 12.5px;
    font-weight: 600;
  }
  label {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 34px;
  }
  .backing {
    margin-top: 8px;
    padding-top: 6px;
    border-top: 1px solid var(--line);
  }
  .backing:first-child {
    margin-top: 0;
    border-top: 0;
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .dim {
    color: var(--dim);
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
  }
  p {
    margin: 10px 0 0;
    color: var(--dim);
    font-size: 13.5px;
  }
  @media (pointer: coarse) {
    label {
      min-height: 44px;
    }
  }
</style>
