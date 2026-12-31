<!-- "As a file": the song with its takes and backing audio in one file, for anyone who has the app. -->
<script lang="ts">
  import type { App } from '../../app.svelte.ts';
  import type { SongEntry } from '../../library/library.ts';
  import { PRODUCT_NAME } from '../../product.ts';
  import Button from '../../ui/Button.svelte';
  import FileArrowDown from '../../ui/icons/FileArrowDown.svelte';
  import Card from './Card.svelte';
  import { counted, mb } from './size.ts';

  let { app, entry, main, onpick }: { app: App; entry: SongEntry; main: boolean; onpick: () => void } = $props();
  const kind = $derived(main ? 'main' : 'quiet');
  const own = $derived(entry.source === 'imported');
  const sum = $derived(app.shareSummary);
  const backing = $derived(app.shareBacking);
  const withBacking = $derived(!!backing && app.shareWithBacking);
  const audio = $derived(sum.bytes + (withBacking ? backing!.bytes : 0));
  const holds = $derived(
    sum.count && withBacking ? 'the tab, your takes and the backing' : sum.count ? 'the tab and your takes' : withBacking ? 'the tab and the backing' : 'the whole tab',
  );
  const what = $derived([sum.total ? (sum.count === 0 ? 'No takes' : `${sum.count} of ${counted(sum.total, 'take')}`) : '', backing ? (withBacking ? 'backing' : 'no backing') : ''].filter(Boolean).join(', '));

  async function ownCopy() {
    // The window's song is gone with it.
    const song = entry;
    app.share = null;
    if (song.source === 'builtin') return app.copyDemoToShare(song, 'file');
    if (await app.shared.copy(song.id)) app.openShare(app.current, { card: 'file' });
  }
</script>

{#snippet save()}<Button {kind} busy={app.shareBusy} busyWord="Saving" onclick={() => void app.shareSong()}>Save</Button>{/snippet}
{#snippet pick()}
  <Button onclick={onpick} aria-describedby="file-holds">Choose what goes in</Button>
  <span class="holds" id="file-holds">{what} · {audio ? mb(audio) : 'no audio'}</span>
{/snippet}
{#snippet copy()}<Button {kind} onclick={() => void ownCopy()}>Make a copy</Button>{/snippet}

<Card icon={FileArrowDown} title="As a file" aside={own ? save : undefined} actions={own ? (sum.total || backing ? pick : undefined) : app.library.saveSong ? copy : undefined}>
  {#if own}
    <p>One file with {holds}. Opens in {PRODUCT_NAME} on any computer.</p>
  {:else if entry.source === 'builtin'}
    <p>Everyone has the demo songs already. A copy you have changed can go in a file.</p>
  {:else}
    <p>A band’s song lives with the band. Make a copy of your own, then save that.</p>
  {/if}
</Card>

<style>
  .holds {
    align-self: center;
    margin-left: 4px;
    color: var(--dim);
    font-size: 12.5px;
  }
</style>
