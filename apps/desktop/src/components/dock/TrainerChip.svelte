<!--
  The speed trainer: a chip that says its rule, or a tile where there is no room for one. While a finished pass waits for
  its grade, Again and Good stand in its place, and nothing else moves.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import { innerWidth } from 'svelte/reactivity/window';
  import type { App } from '../../app.svelte.ts';
  import { focusAfterDialog } from '../../platform/focus.ts';
  import { passesToNext, stepWords } from '../../practice/speedTrainer.ts';
  import { keyLabel, keyTip } from '../../shortcuts/shortcuts.ts';
  import Chip from '../../ui/Chip.svelte';
  import TrendUp from '../../ui/icons/TrendUp.svelte';
  import Tile from '../../ui/Tile.svelte';

  let { app, asking }: { app: App; asking: boolean } = $props();

  const tile = $derived((innerWidth.current ?? 1440) < 1280);
  const words = $derived(app.trainer && app.trainerCfg ? stepWords(app.trainer, app.trainerCfg) : 'Off');
  const title = $derived.by(() => {
    const t = app.trainer;
    const cfg = app.trainerCfg;
    if (!t || !cfg) return keyTip(app, 'Speed trainer: ramp the speed while looping', 'trainer');
    const to = passesToNext(t, cfg);
    const next = to === null ? 'at target' : `${to} ${cfg.advance === 'afterNGood' ? 'good ' : ''}pass${to === 1 ? '' : 'es'} to the next step`;
    return keyTip(app, `Speed trainer: ${Math.round(cfg.start * 100)} → ${Math.round(cfg.target * 100)} %, ${next}. Click to stop`, 'trainer');
  });

  /** The keys that grade, on the buttons where they work: in Edit they type into the tab. A long binding is only in the tooltip. */
  const letter = (a: 'gradeGood' | 'gradeBad') => (!app.editing && keyLabel(app, a).length < 3 ? keyLabel(app, a) : null);

  // The trainer comes back under the pointer: the second press of a double-click isn't meant for it.
  let answeredAt = -Infinity;
  const toggle = () => {
    if (performance.now() - answeredAt > 600) app.toggleTrainer();
  };
  const grade = (g: 'good' | 'bad') => {
    answeredAt = performance.now();
    app.grade(g);
  };

  let slot = $state<HTMLElement>();
  let had = false;
  $effect.pre(() => {
    void asking;
    had = !!slot?.contains(document.activeElement);
  });
  // The button that had the focus is gone: an answer goes on to the trainer, the question itself to the score, where a
  // key that was meant for the trainer can't answer it.
  $effect(() => {
    const now = asking;
    if (had) void tick().then(() => (now ? focusAfterDialog() : slot?.querySelector('button')?.focus()));
  });
</script>

{#snippet answer(word: string, a: 'gradeGood' | 'gradeBad', g: 'good' | 'bad', what: string)}
  <button class={{ primary: g === 'good' }} onclick={() => grade(g)} title={keyTip(app, what, a)}
    >{word}{#if letter(a)}<span class="letter" aria-hidden="true">{letter(a)}</span>{/if}</button
  >
{/snippet}

<div class="trainer" class:tile bind:this={slot}>
  {#if asking}
    <div class="ask" role="group" aria-label="How was pass {app.passCount}?">
      {@render answer('Again', 'gradeBad', 'bad', 'Not clean yet')}
      {@render answer('Good', 'gradeGood', 'good', 'It was clean')}
    </div>
  {:else if tile}
    <Tile icon={TrendUp} on={!!app.trainer} onclick={toggle} {title} disabled={!app.score}>Trainer</Tile>
  {:else}
    <Chip icon={TrendUp} name="Trainer" on={!!app.trainer} onclick={toggle} {title} disabled={!app.score}>{words}</Chip>
  {/if}
</div>

<style>
  .trainer {
    position: relative;
    flex: none;
    width: 192px;
    height: 52px;
  }
  .trainer.tile {
    width: var(--tile);
    height: var(--tile-high);
  }
  .ask {
    display: flex;
    gap: 4px;
  }
  .ask button {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    width: 94px;
    height: 52px;
    padding: 0;
    border-radius: 12px;
    font-size: 15px;
  }
  .letter {
    font-weight: 500;
    opacity: 0.75;
  }
  /* In the tile's place, and in the room on its left. */
  .tile .ask {
    gap: 3px;
    position: absolute;
    right: 0;
    bottom: 0;
  }
  .tile .ask button {
    flex-direction: column;
    gap: 0;
    width: 48px;
    height: var(--tile-high);
    font-size: 14px;
    line-height: 1.25;
  }
  /* No room on its left: one over the other. A touch screen has two rows here. */
  @media (min-width: 900px) and (max-width: 1023px) and (pointer: fine) {
    .tile .ask {
      flex-direction: column;
      gap: 2px;
    }
    .tile .ask button {
      width: var(--tile);
      height: 26px;
      border-radius: 9px;
    }
    .tile .letter {
      display: none;
    }
  }
</style>
