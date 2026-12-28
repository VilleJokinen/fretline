<!--
  What is looped, in the part's colour; in ink when that is more than one part, or none. A press opens its pop-up, and turns
  a loop that is picked but off on. After a pass it asks how that went.
-->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { loopName } from '../../player/timeline.ts';
  import { keyLabel } from '../../shortcuts/shortcuts.ts';
  import { partVar } from '../../theme/partColor.ts';
  import Chip from '../../ui/Chip.svelte';
  import Repeat from '../../ui/icons/Repeat.svelte';

  /** `waits`: a take is being recorded, which goes straight on past the loop's end. */
  let { app, asking, waits }: { app: App; asking: boolean; waits: boolean } = $props();

  const tl = $derived(app.score ? app.timeline : null);
  const picked = $derived(app.loop && tl ? loopName(tl, app.loop.firstBar, app.loop.lastBar) : null);
  const looping = $derived(!!app.loop?.enabled);
  const part = $derived(looping && picked ? app.partColors[picked.sectionIndex] : null);
  const paint = $derived(part ? partVar(part) : looping ? 'ink' : null);
  /** Words that fit a smaller window only without their first one. */
  const tight = $derived(waits && looping ? false : asking ? app.passCount > 9 : (picked?.bars?.length ?? 0) > 8);
  const open = $derived(app.dockPop?.kind === 'loop');
  let button = $state<HTMLButtonElement>();
  function press() {
    if (open || !button) return void (app.dockPop = null);
    if (app.loop && !app.loop.enabled) app.toggleLoop();
    app.dockPop = { kind: 'loop', opener: button };
  }
</script>

<Chip
  icon={Repeat}
  class={['loop', { hint: !picked, tight }]}
  name={looping && picked ? picked.name : 'Loop'}
  on={looping}
  {paint}
  bind:ref={button}
  onclick={press}
  aria-haspopup="dialog"
  aria-expanded={open}
  tip="Loop"
  keys={keyLabel(app, 'loopToggle')}
  disabled={!app.score}
>
  {#if asking}<span class="long">{'How was '}</span>pass {app.passCount}?
  {:else if looping && waits}Waits<span class="long">{' while recording'}</span>
  {:else if looping && picked}{#if picked.bars}<span class="long">{'Looping '}</span>{picked.bars}{:else}Looping{/if}
  {:else if picked}{picked.whole ? picked.name : (picked.bars ?? picked.name)}
  {:else}Click a part<span class="long">{' above'}</span>{/if}
</Chip>

<style>
  @media (min-width: 900px) and (max-width: 1023px) and (pointer: fine) {
    .long {
      display: none;
    }
  }
  @media (min-width: 1024px) and (max-width: 1179px) {
    :global(.writing) .long {
      display: none;
    }
  }
  @media (max-width: 1179px) {
    :global(.chip.tight) .long {
      display: none;
    }
  }
  @media (max-width: 1279px) {
    :global(.far .chip.tight) .long {
      display: none;
    }
  }
  :global(.app.phone) .long {
    display: none;
  }
</style>
