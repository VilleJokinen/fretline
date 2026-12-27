<!-- The speed, in per cent of the song's own and in beats a minute, between slower and faster. The middle opens its pop-up. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { keyLabel } from '../../shortcuts/shortcuts.ts';
  import Tooltip from '../../ui/Tooltip.svelte';
  import Minus from '../../ui/icons/Minus.svelte';
  import Plus from '../../ui/icons/Plus.svelte';

  let { app }: { app: App } = $props();

  const open = $derived(app.dockPop?.kind === 'speed');
  const percent = $derived(Math.round(app.speed * 100));
</script>

<div class="speed" role="group" aria-label="Speed">
  <Tooltip text="Slower" keys={keyLabel(app, 'speedDown')}>
    <button onclick={() => app.setSpeed(app.speed - 0.05)} aria-label="Slower"><Minus size={15} /></button>
  </Tooltip>
  <Tooltip text="Speed">
    <button
      class="value"
      disabled={!app.score}
      aria-label="Speed, {percent} %, {app.effectiveBpm() || '–'} BPM"
      aria-haspopup="dialog"
      aria-expanded={open}
      onclick={(e) => (app.dockPop = open ? null : { kind: 'speed', opener: e.currentTarget })}
      >{percent} %<small>{app.effectiveBpm() || '–'} BPM</small></button
    >
  </Tooltip>
  <Tooltip text="Faster" keys={keyLabel(app, 'speedUp')}>
    <button onclick={() => app.setSpeed(app.speed + 0.05)} aria-label="Faster"><Plus size={15} /></button>
  </Tooltip>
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
    display: block;
    width: auto;
    min-width: 86px;
    background: none;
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
      width: auto;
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
  .value:disabled {
    opacity: 1;
  }
  .value[aria-expanded='true'] {
    background: var(--key2);
  }
  :global(.app.phone) .value {
    min-width: 52px;
    font-size: 15px;
  }
</style>
