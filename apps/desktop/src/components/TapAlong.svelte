<script lang="ts">
  /** Tap along (docs/26, B4): tap the backing track's beats while the song plays; the median miss is the shift. */
  import { onMount } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import type { BackingSession } from '../backing/session.svelte.ts';
  import type { Clip } from '../backing/clips.ts';
  import { tapAlign } from '../backing/align.ts';
  import Button from '../ui/Button.svelte';
  import Window from '../ui/Window.svelte';

  let { app, backing, clip, onClose }: { app: App; backing: BackingSession; clip: Clip; onClose: () => void } = $props();

  const MIN_TAPS = 8;
  let win: Window;
  let taps = $state<number[]>([]);
  let flash = $state(false);
  const result = $derived(app.timeline ? tapAlign(taps, app.timeline, MIN_TAPS) : null);

  const summary = $derived.by(() => {
    const words = [`${taps.length} ${taps.length === 1 ? 'tap' : 'taps'}`];
    if (result) {
      words.push(`shift ${result.shiftMs >= 0 ? '+' : '−'}${Math.abs(Math.round(result.shiftMs))} ms`);
      if (Number.isFinite(result.bpm)) words.push(`${Math.round(result.bpm * 10) / 10} BPM`);
      words.push(`taps agree within ${Math.round(result.spreadMs)} ms`);
    }
    return words.join(' · ');
  });

  onMount(() => {
    // Play from the start of the clip's first bar the tab has, or from the cursor if already playing.
    if (!app.playing) {
      const start = Math.max(0, clip.offsetMs + (clip.firstBeatMs ?? clip.trimInMs));
      const bar = app.timeline?.bars.findIndex((b) => b.endMs > start) ?? 0;
      app.seekBar(Math.max(0, bar));
      app.playPause();
    }
    return () => {
      if (app.playing) app.playPause();
    };
  });

  function tap() {
    if (!app.playing) return;
    // The heard song time: the visual clock minus the output latency.
    taps = [...taps, app.clock.now() - app.autoLatencyMs - app.settings.audio.latencyOffsetMs];
    flash = true;
    setTimeout(() => (flash = false), 90);
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === ' ' || e.key.toLowerCase() === 't') {
      e.preventDefault();
      if (!e.repeat) tap();
    }
  }

  function use() {
    if (result) backing.applyTaps(clip.id, result);
    win.close();
  }
</script>

<Window bind:this={win} title="Tap along to the beat" open width={440} onkeydown={onKey} onclose={onClose}>
  <p>
    The song plays. Tap <kbd>Space</kbd> (or the pad) on every beat of <strong>{clip.name}</strong>, at least {MIN_TAPS} times. Count bar 1 as 1 2 3 4.
  </p>
  <button class="pad" class:flash onpointerdown={tap} disabled={!app.playing}>Tap</button>
  <p class="count" role="status">
    {summary}
  </p>
  {#snippet buttons()}
    <Button data-moves kind="plain" onclick={() => win.close()}>Cancel</Button>
    <Button onclick={() => (taps = [])} disabled={!taps.length}>Start over</Button>
    <Button kind="main" onclick={use} disabled={!result}>Use taps</Button>
  {/snippet}
</Window>

<style>
  p {
    margin: 0 0 12px;
    color: var(--dim);
    font-size: 13.5px;
  }
  strong {
    color: var(--ink);
  }
  .pad {
    display: block;
    width: 100%;
    height: 96px;
    border-radius: 14px;
    font-size: 17px;
    font-weight: 700;
    margin-bottom: 10px;
  }
  .pad.flash {
    background: color-mix(in srgb, var(--ink) 35%, var(--key));
  }
  .count {
    margin: 0;
    color: var(--dim);
    font-size: 13.5px;
  }
</style>
