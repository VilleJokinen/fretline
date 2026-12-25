<!-- Claude's draft of the open shared song (docs/34): what it changes and Look at it; then the way through it, Accept and Discard. -->
<script lang="ts">
  import { barRanges } from '@fretline/song-core';
  import type { App } from '../../app.svelte.ts';
  import { describeChanges } from '../../shared/drafts.svelte.ts';
  import Button from '../../ui/Button.svelte';
  import CaretLeft from '../../ui/icons/CaretLeft.svelte';
  import CaretRight from '../../ui/icons/CaretRight.svelte';
  import Sparkle from '../../ui/icons/Sparkle.svelte';
  import NoticeLine from '../../ui/NoticeLine.svelte';

  let { app }: { app: App } = $props();

  const draft = $derived(app.openDraft);
  const changes = $derived(draft ? app.drafts.changes(draft.songId) : null);
  const reviewing = $derived(!!draft && app.drafts.reviewing === draft.songId);
  const blocker = $derived(draft ? app.draftAcceptBlocker : null);
  /** Set when Accept found bandmates' changes it would overwrite: asks once more. */
  let overlap = $state<{ bars: number[]; other: boolean; count: number } | null>(null);
  let confirmDiscard = $state(false);

  $effect(() => {
    void draft;
    overlap = null;
    confirmDiscard = false;
  });

  function accept(force = false) {
    if (!force) {
      const o = app.draftOverlapNow();
      if (o && o.count) {
        overlap = o;
        return;
      }
    }
    overlap = null;
    app.acceptDraft();
  }

  function discard() {
    if (draft && draft.edits > 1 && !confirmDiscard) {
      confirmDiscard = true;
      return;
    }
    confirmDiscard = false;
    app.discardDraft();
  }

  function overlapText(o: { bars: number[]; other: boolean; count: number }): string {
    const where = o.bars.length ? ` (${o.bars.length === 1 ? 'bar' : 'bars'} ${barRanges(o.bars)})` : o.other ? ' (song settings)' : '';
    return `Bandmates changed ${o.count} of these ${o.count === 1 ? 'value' : 'values'} since Claude’s draft${where}. Accepting replaces their changes there.`;
  }
</script>

{#snippet asks()}
  <span class="ask" role="alert">
    {overlapText(overlap!)}
    <Button kind="plain" size="small" onclick={() => (overlap = null)}>Cancel</Button>
    <Button size="small" onclick={() => accept(true)}>Accept anyway</Button>
  </span>
{/snippet}

{#if draft && changes}
  <NoticeLine
    title={reviewing ? 'Claude’s draft' : 'Claude suggests a change'}
    icon={Sparkle}
    aria-label="Claude’s draft"
    data-notice={reviewing ? 'review' : 'draft'}
    more={overlap ? asks : undefined}
  >
    {describeChanges(changes)}{draft.edits > 1 ? `, in ${draft.edits} edits` : ''}. {reviewing && blocker ? blocker : 'Only you see it until you accept it.'}
    {#snippet actions()}
      <Button kind="plain" size="small" onclick={discard}>{confirmDiscard ? `Discard all ${draft.edits} edits?` : 'Discard'}</Button>
      {#if reviewing}
        <span class="segmented" role="group" aria-label="Show">
          <button class:on={app.drafts.showDraft} aria-pressed={app.drafts.showDraft} onclick={() => void app.setDraftView(true)}>Draft</button>
          <button class:on={!app.drafts.showDraft} aria-pressed={!app.drafts.showDraft} onclick={() => void app.setDraftView(false)}>Current</button>
        </span>
        {#if changes.bars.length > 1}
          <button class="step" title="Previous changed bar" aria-label="Previous changed bar" onclick={() => app.nextDraftBar(-1)}><CaretLeft size={12} /></button>
          <button class="step" title="Next changed bar" aria-label="Next changed bar" onclick={() => app.nextDraftBar(1)}><CaretRight size={12} /></button>
        {/if}
        <Button kind="plain" size="small" onclick={() => app.endReview()}>Close review</Button>
        <Button kind="main" size="small" disabled={!!blocker} title={blocker ?? 'Send these changes to everyone in the song'} onclick={() => accept()}>Accept</Button>
      {:else}
        <Button kind="main" size="small" onclick={() => void app.reviewDraft()}>Look at it</Button>
      {/if}
    {/snippet}
  </NoticeLine>
{/if}

<style>
  .ask {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    color: var(--ink);
  }
  .segmented {
    background: var(--frame);
  }
  .segmented button {
    padding: 2px 9px;
    font-size: 13px;
  }
  .segmented button:not(.on) {
    background: none;
  }
  .step {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    padding: 0;
  }
</style>
