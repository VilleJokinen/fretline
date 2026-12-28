<!-- The pencil in the head of the panel, and the field that takes the name's place while it is typed. -->
<script lang="ts">
  import { tick } from 'svelte';
  import IconButton from '../../ui/IconButton.svelte';
  import PencilSimple from '../../ui/icons/PencilSimple.svelte';
  import OwnField from './OwnField.svelte';
  import type { TracksView } from './tracks.svelte.ts';

  let { view }: { view: TracksView } = $props();
  const it = $derived(view.takeSel ?? view.clipSel);
  const isTake = $derived(!!view.takeSel);
  let pencil = $state<HTMLButtonElement>();

  function end(away: boolean) {
    view.renaming = null;
    if (!away) void tick().then(() => pencil?.focus());
  }
  function rename(id: string, name: string) {
    if (!name) return;
    if (view.backing.list.some((c) => c.id === id)) view.backing.update(id, { name });
    else view.renameTake(id, name);
  }
</script>

{#if it}
  {#if view.renaming === it.id}
    <span class="name">
      <OwnField of={it.id} value={it.name} begin aria-label={isTake ? 'Take name' : 'Clip name'} write={rename} onend={end} />
    </span>
  {/if}
  <IconButton
    bind:ref={pencil}
    icon={PencilSimple}
    label={isTake ? 'Rename take' : 'Rename clip'}
    disabled={isTake && view.recBusy}
    onclick={() => (view.renaming = it.id)}
  />
{/if}

<style>
  /* Over the name in the heading (Panel.svelte): 36 px each for the pencil and the ×. */
  .name {
    position: absolute;
    left: 10px;
    right: 84px;
  }
  .name :global(input) {
    padding: 0 7px;
    background: var(--page);
    font-size: 17px;
    font-weight: 700;
  }
</style>
