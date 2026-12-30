<!--
  The one place at the side of the tab (App.svelte): the mix, progress, the band, Edit's details or Tracks' take, as `app.panel` says. On a phone the
  mix is a sheet over the dock and the others lie over the tab.
-->
<script lang="ts">
  import { innerWidth } from 'svelte/reactivity/window';
  import type { App } from '../app.svelte.ts';
  import { editRow } from '../editor/help.ts';
  import { focusAfterDialog, focusScore, heldByKeys } from '../platform/focus.ts';
  import { NARROW_WIDTH } from '../platform/screen.ts';
  import { takeTitle } from '../recording/takeText.ts';
  import { bandName } from '../shared/shared.svelte.ts';
  import { keyLabel } from '../shortcuts/shortcuts.ts';
  import Button from '../ui/Button.svelte';
  import LinkSimple from '../ui/icons/LinkSimple.svelte';
  import Panel from '../ui/Panel.svelte';
  import BandPanel from './BandPanel.svelte';
  import DetailsPanel from './edit/DetailsPanel.svelte';
  import Lazy from './Lazy.svelte';
  import MixPanel from './MixPanel.svelte';
  import * as onDemand from './onDemand.ts';
  import ProgressPanel from './ProgressPanel.svelte';

  let { app }: { app: App } = $props();

  const panel = $derived(app.panel);
  const band = $derived(app.current ? app.shared.byId(app.current.id) : undefined);
  /** The selected take or audio file; without one, what the next take is recorded with. */
  const takeName = $derived.by(() => {
    const view = app.tracks;
    return view?.takeSel ? takeTitle(app, view.takeSel) : (view?.clipSel?.name ?? 'Next take');
  });
  const title = $derived(panel === 'mix' ? 'Mix' : panel === 'progress' ? 'Progress' : panel === 'details' ? 'Details' : panel === 'take' ? takeName : band ? bandName(band) : 'Band');
  const keys = $derived(panel === 'mix' ? keyLabel(app, 'toggleMixer') : panel === 'progress' ? keyLabel(app, 'stats') : panel === 'details' ? editRow({ kind: 'inspector' }).keys : undefined);
  /** Beside the tab the part's card is the first thing in it. Where it lies on the tab it has its × like the others. */
  const bare = $derived(panel === 'details' && (innerWidth.current ?? 0) >= NARROW_WIDTH);

  let el = $state<HTMLElement>();
  // Another panel starts at its top.
  $effect(() => {
    void panel;
    el?.querySelector('.body')?.scrollTo(0, 0);
  });

  function close() {
    const was = app.panel;
    app.closePanel();
    document.querySelector<HTMLElement>(`[data-panel~="${was}"]`)?.focus();
    // Where its button isn't shown: the score.
    focusAfterDialog();
  }

  /** In Edit it goes back to the tab, where typing writes. From a control reached with Tab the panel stays. */
  function onescape(): boolean {
    if (!app.editing) return false;
    if (!heldByKeys(document.activeElement)) {
      // What is selected on the tab goes first, as with the focus there (app.handleKey).
      if (app.editSelection) app.runEdit({ kind: 'exit' });
      else app.closePanel();
    }
    focusScore();
    return true;
  }

  let copying = $state(false);
  async function copyLink() {
    if (!band) return;
    copying = true;
    await app.shared.copyInvite(band);
    copying = false;
  }
</script>

<!-- A sheet closes with a press outside it, a panel stays. -->
<svelte:window onpointerdown={(e) => app.smallScreen && panel === 'mix' && !el?.contains(e.target as Node) && app.closePanel()} />

<div class={['side', panel]} bind:this={el}>
  <Panel {title} {keys} {bare} narrow={app.mode !== 'play'} onclose={close} {onescape} {actions}>
    {#if panel === 'mix'}<MixPanel {app} />{:else if panel === 'progress'}<ProgressPanel {app} />{:else if panel === 'band'}<BandPanel {app} />{:else if panel === 'details'}<DetailsPanel {app} />{:else if app.tracks}<Lazy when load={onDemand.tracksPanel} props={{ view: app.tracks }} {app} />{/if}
  </Panel>
</div>

{#snippet actions()}
  {#if panel === 'take' && app.tracks}<Lazy when load={onDemand.tracksPanelHead} props={{ view: app.tracks }} {app} />{/if}
  {#if panel === 'band' && band && app.shared.mayInvite(band)}
    <Button kind="plain" size="small" icon={LinkSimple} busy={copying} busyWord="Making a link" disabled={!app.online} onclick={() => void copyLink()}>Copy invite link</Button>
  {/if}
{/snippet}

<style>
  .side {
    display: flex;
    min-height: 0;
    margin-right: 10px;
  }
  /* A small window: over the right side of the card, also over Tracks, which lies on the tab (tracks/Tracks). */
  :global(.app.narrow:not(.phone)) .side {
    z-index: 9;
  }
  :global(.app.narrow:not(.phone)) .side > :global(.panel) {
    box-shadow: var(--shadow);
  }
  /* The field for a new name lies on the old one (tracks/PanelHead). */
  .take :global(.panel > header) {
    position: relative;
  }
  /* The rows of the mix stand out to both sides of its heading. */
  .mix > :global(.panel > .body) {
    padding: 0 10px 12px;
  }
  .details > :global(.panel > .body) {
    padding: 0 14px;
  }
  .details > :global(.panel.bare > .body) {
    padding-top: 12px;
  }
  :global(.app.phone) .side {
    z-index: 9;
    margin: 0;
  }
  :global(.app.phone) .side > :global(.panel) {
    width: 100%;
    border-radius: 0;
  }
  :global(.app.phone) .mix {
    position: fixed;
    inset: auto 0 0;
    z-index: 25;
    --panel-from: 0 24px;
    max-height: calc(100dvh - 16px);
  }
  :global(.app.phone) .mix > :global(.panel) {
    border-radius: 18px 18px 0 0;
    background: var(--raise);
    box-shadow: var(--shadow);
  }
</style>
