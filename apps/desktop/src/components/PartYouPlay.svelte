<!-- The part you play, beside the song's name, or under it on a phone (`under`). It opens the menu that changes it. -->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { menuButton } from '../menus/contextMenu.svelte.ts';
  import { myPart, partKind, tuningOf } from '../player/parts.ts';
  import Bass from '../ui/icons/Bass.svelte';
  import CaretDown from '../ui/icons/CaretDown.svelte';
  import Drums from '../ui/icons/Drums.svelte';
  import Guitar from '../ui/icons/Guitar.svelte';
  import PianoKeys from '../ui/icons/PianoKeys.svelte';

  let { app, under = false }: { app: App; under?: boolean } = $props();

  const PART_ICONS = { guitar: Guitar, bass: Bass, drums: Drums, keys: PianoKeys };
  const part = $derived.by(() => {
    const p = app.score ? myPart(app.mixer) : null;
    if (!p) return null;
    const { track, more } = p;
    const name = more ? `${track.name} +${more}` : track.name;
    return { name, icon: PART_ICONS[partKind(track, app.editSong ?? app.songData)], tuning: tuningOf(app.player, track) };
  });
</script>

{#if part}
  <button
    class={['part', { under }]}
    aria-label="{part.name}{part.tuning && `, ${part.tuning}`}: the part you play"
    {@attach menuButton(app.contextMenu, 'You play', (m) => m.partItems(app))}
  >
    {#if !under}<part.icon size={17} />{/if}<span class="track">{part.name}</span>{#if part.tuning && !under}<span class="tuning">{part.tuning}</span>{/if}<CaretDown size={10} />
  </button>
{/if}

<style>
  .part {
    display: flex;
    /* It gives way before the song's name does, its tuning first. */
    flex: 0 1000 auto;
    align-items: center;
    gap: 8px;
    min-width: 88px;
    height: 36px;
    margin-left: 4px;
    padding: 0 12px;
    white-space: nowrap;
  }
  .track {
    max-width: 180px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tuning {
    flex: 0 1000 auto;
    min-width: 0;
    overflow: hidden;
    color: var(--dim);
    font-weight: 500;
  }
  .part :global(.icon) {
    flex: none;
  }
  @media (max-width: 959px) {
    .tuning {
      display: none;
    }
    .track {
      max-width: 110px;
    }
  }
  @media (max-width: 767px) {
    .part:not(.under) {
      min-width: 0;
      padding: 0 8px;
    }
    .part:not(.under) .track {
      display: none;
    }
  }
  /* All of the song's name is the button, for a finger. The name lies on top of it and lets the press through. */
  .under {
    align-items: flex-end;
    gap: 5px;
    max-width: 100%;
    min-width: 100%;
    height: auto;
    margin: 0;
    padding: 2.1em 8px 5px;
    background: none;
    color: var(--dim);
    font-size: 12.5px;
    font-weight: 500;
    line-height: 1.36;
  }
  .under .track {
    max-width: none;
  }
  .under :global(.icon) {
    margin-bottom: 3px;
  }
</style>
