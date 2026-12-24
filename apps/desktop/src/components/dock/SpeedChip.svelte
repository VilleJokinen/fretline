<!-- The speed, in per cent of the song's own and in beats a minute, between slower and faster. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import Minus from '../../ui/icons/Minus.svelte';
  import Plus from '../../ui/icons/Plus.svelte';

  let { app }: { app: App } = $props();
</script>

<div class="speed" role="group" aria-label="Speed" title="Speed (↑/↓ ±5 %, Shift ±1 %)">
  <button onclick={() => app.setSpeed(app.speed - 0.05)} aria-label="Slower"><Minus size={15} /></button>
  <span class="value">{Math.round(app.speed * 100)} %<small>{app.effectiveBpm() || '–'} BPM</small></span>
  <button onclick={() => app.setSpeed(app.speed + 0.05)} aria-label="Faster"><Plus size={15} /></button>
</div>

<style>
  .speed {
    display: flex;
    flex: none;
    align-items: center;
    height: 52px;
    padding: 4px;
    border-radius: 12px;
    background: var(--key);
  }
  button {
    display: grid;
    place-items: center;
    width: 42px;
    height: 44px;
    padding: 0;
  }
  .value {
    min-width: 86px;
    font-size: 17px;
    font-variant-numeric: tabular-nums;
    font-weight: 700;
    line-height: 1.1;
    text-align: center;
    white-space: nowrap;
  }
  small {
    display: block;
    color: var(--dim);
    font-size: 12.5px;
    font-weight: 500;
  }
  @media (max-width: 1179px) {
    .speed {
      height: 48px;
    }
    button {
      width: 36px;
      height: 40px;
    }
    .value {
      min-width: 70px;
    }
  }
  @media (max-width: 1179px) and (pointer: coarse) {
    .speed {
      height: 52px;
    }
  }
  :global(.app.phone) .speed {
    height: 48px;
    padding: 0 2px;
  }
  :global(.app.phone) .value {
    min-width: 52px;
    font-size: 15px;
  }
</style>
