<!-- How the last pass went: Again and Good, where the trainer is, and beside play on a phone. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { keyLabel } from '../../shortcuts/shortcuts.ts';
  import Tooltip from '../../ui/Tooltip.svelte';

  let { app, onanswer }: { app: App; onanswer?: () => void } = $props();

  /** The keys that grade, on the buttons where they work: in Edit they type into the tab. A long binding is only in the tooltip. */
  const letter = (a: 'gradeGood' | 'gradeBad') => (keyLabel(app, a).length < 3 ? keyLabel(app, a) : '');
  const grade = (g: 'good' | 'bad') => {
    onanswer?.();
    app.grade(g);
  };
</script>

{#snippet answer(word: string, a: 'gradeGood' | 'gradeBad', g: 'good' | 'bad')}
  <Tooltip text={word} keys={keyLabel(app, a)}>
    <button class={['answer', { primary: g === 'good' }]} onclick={() => grade(g)}>{word}{#if letter(a)}<span class="letter" aria-hidden="true">{letter(a)}</span>{/if}</button>
  </Tooltip>
{/snippet}

<div class="ask" role="group" aria-label="How was pass {app.passCount}?">
  {@render answer('Again', 'gradeBad', 'bad')}
  {@render answer('Good', 'gradeGood', 'good')}
</div>

<style>
  .ask {
    display: flex;
    gap: 4px;
  }
  .answer {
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
</style>
