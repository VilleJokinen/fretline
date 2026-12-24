<!--
  The open shared song's band, in the top bar (docs/22): who is here now and where they are working,
  and a light list of what changed lately (edits, takes, notes), with the way to invite, notes and
  history.
-->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import Lazy from './Lazy.svelte';
  import { bandPanel } from './onDemand.ts';
  import Note from '../ui/icons/Note.svelte';

  let { app }: { app: App } = $props();
  const sh = $derived(app.shared);
  let box: HTMLDivElement | undefined = $state();

  const online = $derived(sh.members.filter((m) => sh.online.includes(m.id)));
  const others = $derived(online.filter((m) => m.id !== sh.myId));
  const label = $derived(
    others.length === 0 ? 'Only you here' : others.length === 1 ? `${others[0]!.name || 'Bandmate'} is here` : `${others.length} bandmates here`,
  );

  function onWindowDown(e: PointerEvent) {
    if (sh.bandOpen && box && !box.contains(e.target as Node)) sh.bandOpen = false;
  }
</script>

<svelte:window onpointerdown={onWindowDown} />

<div class="bandbox" bind:this={box}>
  <button
    class="ghost chip"
    aria-haspopup="dialog"
    aria-expanded={sh.bandOpen}
    aria-label="Band: {label}"
    title="Who's here and what changed"
    onclick={() => (sh.bandOpen = !sh.bandOpen)}
  >
    <span class="avs">
      {#each online.slice(0, 4) as m (m.id)}
        <span class="av" style:background={m.color}>{(m.name || '?').slice(0, 1).toUpperCase()}</span>
      {/each}
    </span>
    <span class="lbl">{label}</span>
  </button>
  <button
    class="ghost chip notes"
    aria-label={sh.openNotes.length ? `Notes on bars: ${sh.openNotes.length} open` : 'Notes on bars'}
    title="Notes pinned to bars, for the band"
    onclick={() => app.noteHere()}><Note size={15} /> {sh.openNotes.length ? sh.openNotes.length : 'Note'}</button
  >
  <Lazy when={sh.bandOpen} soon load={bandPanel} props={{ app }} />
</div>

<style>
  .bandbox {
    position: relative;
    flex: none;
    display: flex;
    gap: 4px;
  }
  .notes {
    padding: 3px 8px;
  }
  .chip {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 3px 8px 3px 4px;
    border-radius: 999px;
    font-size: 12px;
    color: var(--dim);
  }
  .avs {
    display: flex;
  }
  .av {
    width: 20px;
    height: 20px;
    margin-left: -5px;
    border-radius: 50%;
    border: 2px solid var(--frame);
    display: grid;
    place-items: center;
    font-size: 12px;
    font-weight: 700;
    color: var(--on-paint);
  }
  .av:first-child {
    margin-left: 0;
  }
</style>
