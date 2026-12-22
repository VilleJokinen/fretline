<script lang="ts">
  // Claude's draft of the open shared song (docs/34): what it changes, Review, Accept, Discard.
  import type { App } from '../app.svelte.ts';
  import { describeChanges } from '../shared/drafts.svelte.ts';
  import { barRanges } from '@fretline/song-core';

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

{#if draft && changes}
  <div class="draft" role="region" aria-label="Claude’s draft">
    <span class="what">
      <strong>Claude’s draft</strong>
      <span class="dim">
        {describeChanges(changes)}{draft.edits > 1 ? ` · ${draft.edits} edits` : ''} · only you see it until you accept
      </span>
    </span>
    {#if reviewing}
      <span class="seg" role="group" aria-label="Show">
        <button class:on={app.drafts.showDraft} aria-pressed={app.drafts.showDraft} onclick={() => void app.setDraftView(true)}>Draft</button>
        <button class:on={!app.drafts.showDraft} aria-pressed={!app.drafts.showDraft} onclick={() => void app.setDraftView(false)}>Current</button>
      </span>
      {#if changes.bars.length > 1}
        <button title="Previous changed bar" aria-label="Previous changed bar" onclick={() => app.nextDraftBar(-1)}>‹</button>
        <button title="Next changed bar" aria-label="Next changed bar" onclick={() => app.nextDraftBar(1)}>›</button>
      {/if}
      <button onclick={() => app.endReview()}>Close review</button>
    {:else}
      <button onclick={() => void app.reviewDraft()}>Review</button>
    {/if}
    <button class="primary" disabled={!!blocker} title={blocker ?? 'Send these changes to everyone in the song'} onclick={() => accept()}>Accept</button>
    <button onclick={discard}>{confirmDiscard ? `Discard all ${draft.edits} edits?` : 'Discard'}</button>
    {#if overlap}
      <p class="warn" role="alert">
        {overlapText(overlap)}
        <button onclick={() => accept(true)}>Accept anyway</button>
        <button onclick={() => (overlap = null)}>Cancel</button>
      </p>
    {/if}
  </div>
{/if}

<style>
  .draft {
    --claude: #a070d8;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 8px;
    padding: 6px 12px;
    border-bottom: 1px solid var(--claude);
    background: color-mix(in srgb, var(--claude) 12%, transparent);
    font-size: 13px;
  }
  .what {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 8px;
    flex: 1 1 260px;
    min-width: 0;
  }
  .dim {
    color: var(--text-dim);
  }
  .seg {
    display: inline-flex;
  }
  .seg button {
    border-radius: 0;
  }
  .seg button:first-child {
    border-radius: 6px 0 0 6px;
  }
  .seg button:last-child {
    border-radius: 0 6px 6px 0;
  }
  .seg .on {
    border-color: var(--claude);
    background: color-mix(in srgb, var(--claude) 25%, transparent);
  }
  .primary {
    border-color: var(--accent);
  }
  .warn {
    flex-basis: 100%;
    margin: 0;
    color: var(--danger);
  }
</style>
