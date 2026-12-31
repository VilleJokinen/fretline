<script lang="ts">
  import { untrack } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { sectionLabel } from '../player/timeline.ts';
  import { focusAfterDialog } from '../platform/focus.ts';

  /** onDone: the user looped a part at another speed (the hint is turned off for good, but stays up to say so). */
  let { app, phone, onDone, onClose }: { app: App; phone: boolean; onDone: () => void; onClose: () => void } = $props();
  const keep = (e: MouseEvent) => e.preventDefault();

  // One step at a time, following what the user has done so far.
  const section = $derived(app.timeline && (sectionLabel(app.timeline, 1) || sectionLabel(app.timeline, 0)));
  const step = $derived(!app.loop ? 'pick' : !app.loop.enabled ? 'loop' : app.speed === 1 && !app.trainer ? 'speed' : 'done');

  // Looped a part at another speed once: the hint has done its job, for good.
  $effect(() => {
    // Untracked: onDone reads and writes the settings, which would run this again without end.
    if (step === 'done') untrack(onDone);
  });
  const hide = () => {
    app.updateSettings((s) => (s.display.practiceHint = false));
    onClose();
    focusAfterDialog();
  };
</script>

<!-- First run in Play mode: how to loop a part and slow it down. Goes away once done, or with Got it. -->
<div class="practice-hint" class:phone role="note" aria-label="How to practise a part">
  {#if step === 'pick'}
    <span
      ><b>Practise a part:</b>
      {phone ? 'tap' : 'click'} a part at the bottom{section ? ` (like ${section})` : ''}{phone ? '. Swipe the row to see them all.' : ', or drag across bars in the tab.'}</span
    >
  {:else if step === 'loop'}
    <!-- Already playing: Space would pause it. -->
    <span
      ><b>Now loop it:</b> press <b>Loop</b>{#if !phone}{' '}(<kbd>L</kbd>){/if}{#if app.playing}. It repeats until you turn Loop off.{:else if phone}, then
        play.{:else}, then <kbd>Space</kbd> to play.{/if}</span
    >
  {:else if step === 'speed'}
    <span
      ><b>Slow it down:</b> <b>−</b> and <b>+</b> set the speed, or
      {#if phone}<b>Trainer</b> behind <b>⋮</b>{:else}<b>Trainer</b> (<kbd>T</kbd>){/if} starts slow and speeds up each time round.</span
    >
  {:else}
    <span><b>That's it.</b> The loop plays at {Math.round(app.speed * 100)} %. Settings → Look brings these tips back.</span>
  {/if}
  {#if !phone && (step === 'pick' || step === 'speed')}<span class="dim"><kbd>Space</kbd> plays and pauses</span>{/if}
  <button class="ghost hide" onmousedown={keep} onclick={hide} title="Don't show this again">Got it</button>
</div>

<style>
  .practice-hint {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 16px;
    padding: 5px 12px;
    border-bottom: 1px solid var(--line);
    background: var(--key);
    font-size: 13px;
  }
  .dim {
    color: var(--dim);
  }
  .hide {
    margin-left: auto;
  }
  /* Phone: one text and the button beside it, so the hint stays low. */
  .phone {
    flex-wrap: nowrap;
  }
  .phone .hide {
    flex: none;
  }
</style>
