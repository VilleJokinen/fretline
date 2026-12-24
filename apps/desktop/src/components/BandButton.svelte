<!--
  The open shared song's band, in the top bar (docs/22): who is here now. It opens who works where, what changed
  lately (edits, takes, notes), and the way to invite, notes and history.
-->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { escapeCloses } from '../platform/focus.ts';
  import Lazy from './Lazy.svelte';
  import { bandPanel } from './onDemand.ts';
  import Avatar from '../ui/Avatar.svelte';

  let { app }: { app: App } = $props();
  const sh = $derived(app.shared);
  let box: HTMLDivElement | undefined = $state();

  const online = $derived(sh.members.filter((m) => sh.online.includes(m.id)));
  const others = $derived(online.filter((m) => m.id !== sh.myId));
  const label = $derived(
    others.length === 0 ? 'Only you here' : others.length === 1 ? `${others[0]!.name || 'Bandmate'} is here` : `${others.length} bandmates here`,
  );
  const notes = $derived(sh.openNotes.length ? `, ${sh.openNotes.length} ${sh.openNotes.length === 1 ? 'note' : 'notes'} open` : '');

  function onWindowDown(e: PointerEvent) {
    if (sh.bandOpen && box && !box.contains(e.target as Node)) sh.bandOpen = false;
  }
</script>

<svelte:window onpointerdown={onWindowDown} />

<div class="bandbox" bind:this={box} use:escapeCloses={{ open: () => sh.bandOpen, close: () => (sh.bandOpen = false) }}>
  <button
    class="ghost"
    class:on={sh.bandOpen}
    aria-haspopup="dialog"
    aria-expanded={sh.bandOpen}
    aria-label="Band: {label}{notes}"
    title="{label}{notes}"
    onclick={() => (sh.bandOpen = !sh.bandOpen)}
  >
    <span class="avs">
      {#each online.slice(0, 4) as m (m.id)}
        <Avatar name={m.name} color={m.color} size={28} said />
      {/each}
    </span>
  </button>
  <Lazy when={sh.bandOpen} soon undo={() => (sh.bandOpen = false)} load={bandPanel} props={{ app }} />
</div>

<style>
  .bandbox {
    position: relative;
  }
  @media (max-width: 899px) {
    .bandbox {
      position: static;
    }
  }
  button {
    display: flex;
    align-items: center;
    height: 36px;
    padding: 0 4px;
    border-radius: 18px;
  }
  .avs {
    display: flex;
  }
  /* One lies on the next: a line of the bar's own colour parts them. */
  .avs > :global(.avatar) {
    box-shadow: 0 0 0 2px var(--frame);
  }
  .avs > :global(.avatar + .avatar) {
    margin-left: -6px;
  }
</style>
