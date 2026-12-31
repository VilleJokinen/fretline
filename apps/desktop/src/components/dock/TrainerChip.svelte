<!--
  The speed trainer: a chip that says its rule, or a tile where there is no room for one. While a finished pass waits for
  its grade, Again and Good stand in its place, and nothing else moves.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import { innerWidth } from 'svelte/reactivity/window';
  import type { App } from '../../app.svelte.ts';
  import { focusAfterDialog } from '../../platform/focus.ts';
  import { stepWords } from '../../practice/speedTrainer.ts';
  import { keyLabel } from '../../shortcuts/shortcuts.ts';
  import Chip from '../../ui/Chip.svelte';
  import TrendUp from '../../ui/icons/TrendUp.svelte';
  import Tile from '../../ui/Tile.svelte';
  import Answers from './Answers.svelte';

  /** `onpress`: instead of its pop-up, for a phone's More, which has to go first. */
  let { app, asking, onpress }: { app: App; asking: boolean; onpress?: () => void } = $props();

  const tile = $derived((innerWidth.current ?? 1440) < 1280);
  const words = $derived(app.trainer && app.trainerCfg ? stepWords(app.trainer, app.trainerCfg) : 'Off');
  // The trainer comes back under the pointer: the second press of a double-click isn't meant for it.
  let answeredAt = -Infinity;
  const open = $derived(app.dockPop?.kind === 'trainer');
  const press = (e: MouseEvent & { currentTarget: HTMLElement }) => {
    if (onpress) onpress();
    else if (performance.now() - answeredAt > 600) app.dockPop = open ? null : { kind: 'trainer', opener: e.currentTarget };
  };
  const pop = $derived({ onclick: press, disabled: !app.score, 'aria-haspopup': 'dialog', 'aria-expanded': open, tip: 'Trainer', keys: keyLabel(app, 'trainer') } as const);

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

<div class="trainer" class:tile bind:this={slot}>
  {#if asking}
    <Answers {app} onanswer={() => (answeredAt = performance.now())} />
  {:else if tile}
    <Tile icon={TrendUp} on={!!app.trainer} aria-pressed={!!app.trainer} {...pop}>Trainer</Tile>
  {:else}
    <Chip icon={TrendUp} name="Trainer" on={!!app.trainer} {...pop}>{words}</Chip>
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
  /* In the tile's place, and in the room on its left. */
  .tile :global(.ask) {
    gap: 3px;
    position: absolute;
    right: 0;
    bottom: 0;
  }
  .tile :global(.ask button) {
    flex-direction: column;
    gap: 0;
    width: 48px;
    height: var(--tile-high);
    font-size: 14px;
    line-height: 1.25;
  }
  /* No room on its left: one over the other. A touch screen has two rows here. */
  @media (min-width: 900px) and (max-width: 1023px) and (pointer: fine) {
    .tile :global(.ask) {
      flex-direction: column;
      gap: 2px;
    }
    .tile :global(.ask button) {
      width: var(--tile);
      height: 26px;
      border-radius: 9px;
    }
    .tile :global(.letter) {
      display: none;
    }
  }
</style>
