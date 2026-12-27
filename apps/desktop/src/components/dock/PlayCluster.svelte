<!-- Play, back to the start, and where in the song it is. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import type { App } from '../../app.svelte.ts';
  import { keyLabel } from '../../shortcuts/shortcuts.ts';
  import Tooltip from '../../ui/Tooltip.svelte';
  import { clockText } from './clock.ts';
  import Clock from './Clock.svelte';
  import Pause from '../../ui/icons/Pause.svelte';
  import Play from '../../ui/icons/Play.svelte';
  import SkipBack from '../../ui/icons/SkipBack.svelte';

  /** `says`: what the second line says instead of the bar. */
  let { app, says }: { app: App; says: string | null } = $props();

  // A few times a second, not every frame.
  let now = $state(clockText(0));
  onMount(() => {
    const id = setInterval(() => (now = clockText(app.clock.now())), 250);
    return () => clearInterval(id);
  });
  const tl = $derived(app.score ? app.timeline : null);
  const bars = $derived(tl?.bars.length ?? 0);
</script>

<div class="keys">
  <Tooltip text={app.playing ? 'Pause' : 'Play'} keys={keyLabel(app, 'playPause')}>
    <button class="play" onclick={() => app.playPause()} disabled={!app.score || !app.soundFontReady}>
      {#if app.playing}<Pause size={25} />{:else}<Play size={25} />{/if}
      <span class="sr-only">{app.playing ? 'Pause' : 'Play'}</span>
    </button>
  </Tooltip>
  <Tooltip text="Back to the start" keys={keyLabel(app, 'home')}>
    <button class="ghost back" onclick={() => app.run('home')} aria-label="Back to the start" disabled={!app.score}><SkipBack size={20} /></button>
  </Tooltip>
</div>
<div class="readout" role="group" aria-label="Position">
  <span class="time"><Clock text={now} /><span class="of">/ <Clock text={clockText(tl?.totalMs ?? 0)} /></span></span>
  <!-- The hidden line is the widest there can be, so nothing beside it moves while the song plays. -->
  <span class="line"><span>{says ?? (bars ? `Bar ${app.bar + 1} of ${bars}` : '')}</span>{#if bars}<span class="widest" aria-hidden="true">Bar {bars} of {bars}</span>{/if}</span>
</div>

<style>
  .keys {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
  }
  button {
    display: grid;
    flex: none;
    place-items: center;
    padding: 0;
    border-radius: 50%;
  }
  .play {
    width: 56px;
    height: 56px;
    background: var(--ink);
    color: var(--on-ink);
  }
  .play:hover:not(:disabled) {
    background: var(--ink-hover);
  }
  .back {
    width: 44px;
    height: 44px;
  }
  .readout {
    flex: none;
    margin-left: 12px;
    line-height: 1.1;
    white-space: nowrap;
  }
  .time {
    display: block;
    font-size: 21px;
    font-weight: 700;
  }
  .of {
    margin-left: 5px;
    color: var(--dim);
    font-size: 14px;
    font-weight: 500;
  }
  .line {
    display: grid;
    margin-top: 2px;
    color: var(--dim);
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
  }
  .line > span {
    grid-area: 1 / 1;
    overflow: hidden;
    max-width: 220px;
    /* Room for the tails of g and p, which the line's height leaves out. */
    padding-bottom: 2px;
    text-overflow: ellipsis;
  }
  .widest {
    visibility: hidden;
  }
  @media (max-width: 1179px) {
    .of {
      display: none;
    }
    .keys {
      gap: 3px;
    }
    .play {
      width: 50px;
      height: 50px;
    }
    .readout {
      margin-left: 4px;
    }
    .time {
      font-size: 18px;
    }
    .line > span {
      max-width: 180px;
    }
  }
  /* A phone keeps the size of its buttons, and has no room for the time. */
  :global(.app.phone) .readout {
    display: none;
  }
  :global(.app.phone) .keys {
    gap: 4px;
  }
  :global(.app.phone) .play {
    width: 48px;
    height: 48px;
  }
</style>
