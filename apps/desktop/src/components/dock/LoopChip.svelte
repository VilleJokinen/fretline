<!--
  What is looped, in the part's colour; in ink when that is more than one part, or none. Off, it says "Loop" first: what a
  press does. After a pass it asks how that went.
-->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import { loopName } from '../../player/timeline.ts';
  import { keyTip } from '../../shortcuts/shortcuts.ts';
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
  const passes = $derived(looping && app.recordsStats && app.passCount ? `. ${app.passCount} ${app.passCount === 1 ? 'pass' : 'passes'} this session` : '');
</script>

<Chip
  icon={Repeat}
  class={['loop', { hint: !picked, tight }]}
  name={looping && picked ? picked.name : 'Loop'}
  on={looping}
  {paint}
  onclick={() => app.toggleLoop()}
  title={keyTip(app, 'Toggle loop', 'loopToggle') + passes}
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
