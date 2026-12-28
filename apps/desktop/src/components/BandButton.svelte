<!-- The open shared song's band, in the top bar (docs/22): who is here now and how many notes are open. It opens the band's panel. -->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import Avatar from '../ui/Avatar.svelte';
  import Note from '../ui/icons/Note.svelte';
  import { panelButton } from './panelButton.ts';

  let { app }: { app: App } = $props();
  const sh = $derived(app.shared);

  const online = $derived(sh.members.filter((m) => sh.online.includes(m.id)));
  const others = $derived(online.filter((m) => m.id !== sh.myId));
  const label = $derived(
    others.length === 0 ? 'Only you here' : others.length === 1 ? `${others[0]!.name || 'Bandmate'} is here` : `${others.length} bandmates here`,
  );
  const open = $derived(sh.openNotes.length);
  const notes = $derived(open ? `, ${open} ${open === 1 ? 'note' : 'notes'} open` : '');
</script>

<button {...panelButton(app, 'band')} class={['ghost', 'band-button', { on: app.panel === 'band' }]} aria-label="Band: {label}{notes}" title="{label}{notes}">
  <span class="avs">
    {#each online.slice(0, 4) as m (m.id)}
      <Avatar name={sh.avatarName(m.id)} color={m.color} size={28} said />
    {/each}
  </span>
  {#if open}<span class="open"><Note size={15} />{open}</span>{/if}
</button>

<style>
  button {
    display: flex;
    align-items: center;
    gap: 6px;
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
  .on .avs > :global(.avatar) {
    box-shadow: 0 0 0 2px var(--key2);
  }
  .avs > :global(.avatar + .avatar) {
    margin-left: -6px;
  }
  .open {
    display: flex;
    align-items: center;
    gap: 3px;
    margin-right: 5px;
    color: var(--ink);
    font-size: 13px;
    font-weight: 600;
  }
</style>
