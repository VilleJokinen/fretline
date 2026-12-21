<script lang="ts">
  import type { App } from '../app.svelte.ts';

  /** onDone: the user looped a part at another speed (the hint is turned off for good, but stays up to say so). */
  let { app, onDone, onClose }: { app: App; onDone: () => void; onClose: () => void } = $props();
  const keep = (e: MouseEvent) => e.preventDefault();

  // One step at a time, following what the user has done so far.
  const section = $derived(app.timeline?.sections[1] ?? app.timeline?.sections[0]);
  const step = $derived(!app.loop ? 'pick' : !app.loop.enabled ? 'loop' : app.speed === 1 && !app.trainer ? 'speed' : 'done');

  // Looped a part at another speed once: the hint has done its job, for good.
  $effect(() => {
    if (step === 'done') onDone();
  });
  const hide = () => {
    app.updateSettings((s) => (s.display.practiceHint = false));
    onClose();
  };
</script>

<!-- First run in Play mode: how to loop a part and slow it down. Goes away once done, or with Got it. -->
<div class="practice-hint" role="note" aria-label="How to practise a part">
  {#if step === 'pick'}
    <span><b>Practise a part:</b> click a section at the bottom{section ? ` (like ${section.name})` : ''}, or drag across bars in the tab.</span>
  {:else if step === 'loop'}
    <span><b>Now loop it:</b> press <b>Loop</b> (<kbd>L</kbd>), then <kbd>Space</kbd> to play.</span>
  {:else if step === 'speed'}
    <span
      ><b>Slow it down:</b> <b>−</b> and <b>+</b> set the speed, or <b>Trainer</b> (<kbd>T</kbd>) starts slow and speeds up each time round.</span
    >
  {:else}
    <span><b>That's it.</b> The loop plays at {Math.round(app.speed * 100)} %. Settings → General brings these tips back.</span>
  {/if}
  {#if step === 'pick' || step === 'speed'}<span class="dim"><kbd>Space</kbd> plays and pauses</span>{/if}
  <button class="ghost hide" onmousedown={keep} onclick={hide} title="Don't show this again">Got it</button>
</div>

<style>
  .practice-hint {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 16px;
    padding: 5px 12px;
    border-bottom: 1px solid var(--border);
    background: color-mix(in srgb, var(--accent) 12%, var(--surface));
    font-size: 13px;
  }
  .dim {
    color: var(--text-dim);
  }
  kbd {
    display: inline-block;
    min-width: 18px;
    padding: 0 5px;
    border: 1px solid var(--control-border);
    border-bottom-width: 2px;
    border-radius: 4px;
    background: var(--bg);
    font-family: var(--mono);
    font-size: 12px;
    text-align: center;
  }
  .hide {
    margin-left: auto;
  }
</style>
