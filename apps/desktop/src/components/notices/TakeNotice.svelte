<!-- A take that couldn't be stored (full storage, a full disk) is in memory only: this stays until it is dealt with. -->
<script lang="ts">
  import { tick } from 'svelte';
  import type { App } from '../../app.svelte.ts';
  import type { RecordSession } from '../../recording/session.svelte.ts';
  import { escapeCancels } from '../../platform/escape.ts';
  import Button from '../../ui/Button.svelte';
  import NoticeLine from '../../ui/NoticeLine.svelte';
  import Warning from '../../ui/icons/Warning.svelte';

  let { app, rec, main }: { app: App; rec: RecordSession; main: 'main' | 'quiet' } = $props();

  let asking = $state(false);
  let buttons = $state<HTMLElement>();
  const seconds = $derived(((rec.unsaved?.take.durationMs ?? 0) / 1000).toFixed(1));

  async function ask(on: boolean) {
    asking = on;
    await tick();
    buttons?.querySelector<HTMLElement>('[data-first]')?.focus();
  }
</script>

<NoticeLine title="Take not saved" icon={Warning} data-notice="take">
  {seconds} s, {rec.unsaved?.songTitle}. {!app.inBrowser
    ? 'Storing it failed. Free some space if the disk is full and save again, or export it to another disk.'
    : rec.unsaved?.full === false
      ? 'Storing it failed. Save it again, or download it.'
      : 'This browser has no room for it. Delete takes you don’t need and save again, or download it.'}
  {#snippet actions()}
    <div class="buttons" bind:this={buttons}>
      {#if asking}
        <span role="group" aria-label="Discard the unsaved take?" use:escapeCancels={() => (void ask(false), true)}>
          <span>Discard it for good?</span>
          <Button kind="danger" size="small" aria-label="Yes, discard the unsaved take" disabled={rec.status !== 'idle'} onclick={() => rec.discardUnsaved()}>Yes</Button>
          <Button size="small" data-first aria-label="No, keep the unsaved take" onclick={() => void ask(false)}>No</Button>
        </span>
      {:else}
        <Button kind="danger" size="small" data-first disabled={rec.status !== 'idle'} onclick={() => void ask(true)}>Discard</Button>
        {#if app.smallScreen}
          <Button kind="plain" size="small" onclick={() => (app.showSong(), (app.takesOpen = true))}>Show takes</Button>
        {:else if app.backing && !(app.place === 'song' && app.mode === 'tracks')}
          <Button kind="plain" size="small" onclick={() => (app.showSong(), app.setMode('tracks'))}>Show in Tracks</Button>
        {/if}
        <Button kind="plain" size="small" onclick={() => void rec.downloadUnsaved()}>{app.inBrowser ? 'Download WAV' : 'Export WAV'}</Button>
        <Button kind={main} size="small" disabled={rec.status !== 'idle'} onclick={() => void rec.saveUnsaved()}>Save again</Button>
      {/if}
    </div>
  {/snippet}
</NoticeLine>

<style>
  .buttons,
  .buttons > span {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
  }
</style>
