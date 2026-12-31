<!--
  The one window for sharing: with the band, as a file, for another app. It changes its content instead of opening another:
  starting a band with the song, who can edit, and what goes into the file. From a band's page it is about the band alone.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import type { App } from '../../app.svelte.ts';
  import { exportOptions, type ExportKind } from '../../library/exportSong.ts';
  import { focusLead } from '../../platform/focus.ts';
  import { midSentence } from '../../shared/shared.svelte.ts';
  import Button from '../../ui/Button.svelte';
  import Window from '../../ui/Window.svelte';
  import AppsCard from './AppsCard.svelte';
  import BandCard from './BandCard.svelte';
  import FileCard from './FileCard.svelte';
  import Files from './Files.svelte';
  import People from './People.svelte';
  import Start from './Start.svelte';
  import { StartFlow } from './start.svelte.ts';
  import { bandWay } from './ways.ts';

  let { app }: { app: App } = $props();
  const ask = $derived(app.share);
  const entry = $derived(ask?.entry ?? null);
  const shared = $derived(app.shared);
  const account = $derived(app.account);
  // svelte-ignore state_referenced_locally: there is one app.
  const flow = new StartFlow(app);

  let view = $state<'cards' | 'start' | 'people' | 'files'>('cards');
  let format = $state<ExportKind | null>(null);
  $effect.pre(() => {
    const now = ask;
    if (!now) return;
    untrack(() => {
      view = !now.entry ? 'people' : now.start ? 'start' : 'cards';
      if (now.start) flow.begin();
      // Asked to export: the best one for other programs is chosen, and one press saves it.
      format = now.card === 'apps' && now.entry ? (exportOptions(now.entry)[0]?.kind ?? null) : null;
    });
  });
  $effect(() => {
    if (view === 'start') flow.settle();
  });

  const way = $derived(entry && bandWay(app, entry));
  /** The one card with the main button: the one that was asked for, or the format being chosen. */
  const main = $derived(format ? 'apps' : ask?.card === 'file' || way === 'startOffline' ? 'file' : ask?.card === 'apps' ? null : 'band');
  const band = $derived(shared.about && shared.rooms.find((b) => b.room === shared.about!.room));
  const title = $derived.by(() => {
    if (!entry) return 'Members and links';
    if (view === 'people') return 'Who can edit';
    if (view === 'files') return 'What goes in the file';
    return view === 'start' ? (flow.into ? `Share ${entry.title} with ${midSentence(flow.into.name)}` : `Start a band with ${entry.title}`) : `Share ${entry.title}`;
  });

  // To what most people came for, when it opens and with each step: the button that led on is gone with its own.
  let inside: HTMLElement | undefined = $state();
  const stage = $derived(view === 'start' ? flow.at : view);
  let was = '';
  $effect(() => {
    const to = ask ? stage : '';
    if (to && was !== to) focusLead(inside?.closest('dialog'));
    was = to;
  });

  function close() {
    app.share = null;
    shared.link = null;
    shared.about = null;
    shared.error = null;
    shared.errorNeeds = null;
  }
  /** One step back: false when this is where the window began. */
  function back(): boolean {
    if (view === 'cards' || !entry) return false;
    if (view === 'start' && flow.back()) return true;
    shared.error = null;
    shared.errorNeeds = null;
    view = 'cards';
    return true;
  }
  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing && back()) e.preventDefault();
  }
  function start() {
    flow.begin();
    view = 'start';
  }
</script>

<!-- After the shop was opened, coming back to "check again" is the next thing to do. -->
{#snippet pay(word: string)}
  {@const paid = account.awaitingPurchase}
  <Button kind={paid ? 'main' : 'quiet'} disabled={account.busy} onclick={() => void flow.checkAgain()}>I have Bands, check again</Button>
  <Button kind={paid ? 'quiet' : 'main'} disabled={account.busy || !account.accountId} onclick={() => flow.buy()}>{paid ? 'Open the shop again' : word}</Button>
{/snippet}

{#snippet foot()}
  {#if entry}<Button data-moves kind="plain" onclick={back}>Back</Button>{/if}
  {#if view === 'people'}
    <Button data-moves kind={shared.link ? 'quiet' : 'main'} onclick={close}>Done</Button>
  {:else if view === 'files'}
    <Button kind="main" busy={app.shareBusy} busyWord="Saving" onclick={() => void app.shareSong()}>Save</Button>
  {:else if flow.at === 'band' && flow.closed === 'lapsed'}
    {@render pay('Renew Bands')}
  {:else if flow.at === 'band' && flow.into}
    <Button kind="main" disabled={!!flow.closed || !app.online} busy={shared.busy} busyWord="Adding" onclick={() => void flow.share()}>Add to {midSentence(flow.into.name)}</Button>
  {:else if flow.at === 'band' || flow.at === 'name'}
    <Button kind="main" disabled={flow.at === 'name' && !flow.name.trim()} onclick={() => flow.next()}>Next</Button>
  {:else if flow.at === 'bands'}
    {@render pay('Get Bands')}
  {:else if flow.at === 'share'}
    <Button kind="main" disabled={!app.online} busy={shared.busy} busyWord="Sharing" onclick={() => void flow.share()}>Share and get invite link</Button>
  {/if}
{/snippet}

<Window {title} sub={!entry ? band?.name : undefined} open={!!ask} width={520} onclose={close} {onkeydown} buttons={view === 'cards' ? undefined : foot}>
  <div bind:this={inside}>
    {#if view !== 'cards' && entry}
      <!-- For a phone's Back. -->
      <button hidden data-layer="click" aria-label="Back" onclick={back}></button>
    {/if}
    {#if view === 'people' && ask}
      <People {app} />
    {:else if entry && way}
      {#if view === 'start'}
        <Start {app} {flow} {entry} />
      {:else if view === 'files'}
        <Files {app} />
      {:else}
        <BandCard {app} {entry} {way} done={ask?.done} main={main === 'band'} onstart={start} onpeople={() => (view = 'people')} />
        {#if app.canSaveBundle}<FileCard {app} {entry} main={main === 'file'} onpick={() => (view = 'files')} />{/if}
        {#if app.library.saveExport}<AppsCard {app} {entry} main={main === 'apps'} bind:kind={format} />{/if}
      {/if}
    {/if}
  </div>
</Window>
