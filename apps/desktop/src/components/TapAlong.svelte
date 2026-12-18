<script lang="ts">
  /** Tap along (docs/26, B4): tap the backing track's beats while the song plays; the median miss is the shift. */
  import { onMount } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import type { BackingSession } from '../backing/session.svelte.ts';
  import type { Clip } from '../backing/clips.ts';
  import { tapAlign } from '../backing/align.ts';

  let { app, backing, clip, onClose }: { app: App; backing: BackingSession; clip: Clip; onClose: () => void } = $props();

  const MIN_TAPS = 8;
  let dialog = $state<HTMLDialogElement>();
  let taps = $state<number[]>([]);
  let flash = $state(false);
  const result = $derived(app.timeline ? tapAlign(taps, app.timeline, MIN_TAPS) : null);

  onMount(() => {
    dialog?.showModal();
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
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  }

  function close() {
    dialog?.close();
    onClose();
  }

  function use() {
    if (result) backing.applyTaps(clip.id, result);
    close();
  }
</script>

<dialog bind:this={dialog} class="tap" aria-labelledby="tap-title" onkeydown={onKey} oncancel={(e) => (e.preventDefault(), close())}>
  <h2 id="tap-title">Tap along to the beat</h2>
  <p>
    The song plays. Tap <kbd>Space</kbd> (or the pad) on every beat of <strong>{clip.name}</strong>, at least {MIN_TAPS} times. Count bar 1 as 1 2 3 4.
  </p>
  <button class="pad" class:flash onpointerdown={tap} disabled={!app.playing}>TAP</button>
  <p class="count" role="status">
    {taps.length} tap{taps.length === 1 ? '' : 's'}{#if result}
      · shift {result.shiftMs >= 0 ? '+' : '−'}{Math.abs(Math.round(result.shiftMs))} ms{#if Number.isFinite(result.bpm)}
        · {Math.round(result.bpm * 10) / 10} BPM{/if}
      · taps agree within {Math.round(result.spreadMs)} ms{/if}
  </p>
  <div class="actions">
    <button onclick={() => (taps = [])} disabled={!taps.length}>Start over</button>
    <span class="grow"></span>
    <button onclick={close}>Cancel</button>
    <button class="primary" onclick={use} disabled={!result}>Use taps</button>
  </div>
</dialog>

<style>
  .tap {
    width: min(440px, calc(100vw - 32px));
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 18px 20px;
  }
  .tap::backdrop {
    background: rgba(0, 0, 0, 0.45);
  }
  h2 {
    margin: 0 0 8px;
    font-size: 16px;
  }
  p {
    margin: 0 0 12px;
  }
  .pad {
    display: block;
    width: 100%;
    height: 96px;
    font-size: 22px;
    font-weight: 700;
    letter-spacing: 0.2em;
    margin-bottom: 10px;
  }
  .pad.flash {
    background: color-mix(in srgb, var(--accent) 35%, var(--surface2));
  }
  .count {
    color: var(--text-dim);
    font-size: 13px;
  }
  .actions {
    display: flex;
    gap: 8px;
  }
  .grow {
    flex: 1;
  }
  .primary {
    background: var(--accent);
    color: var(--accent-text);
    border-color: var(--accent);
    font-weight: 600;
  }
</style>
