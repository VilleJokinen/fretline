<!-- The phone's overflow menu: everything the reduced player doesn't keep on screen, as a bottom sheet. -->
<script lang="ts">
  import { untrack } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { SMALL_SCREEN_EDIT } from '../platform/screen.ts';
  import { openFrom } from '../menus/contextMenu.svelte.ts';
  import { partItems } from '../menus/playerHost.ts';
  import { myPart, tuningOf } from '../player/parts.ts';
  import type { ViewMode } from '../settings/settings.ts';
  import { PRODUCT_NAME } from '../product.ts';
  import Minus from '../ui/icons/Minus.svelte';
  import Plus from '../ui/icons/Plus.svelte';
  import Window from '../ui/Window.svelte';

  let { app, open, onClose }: { app: App; open: boolean; onClose: () => void } = $props();

  // Position when the menu opened; the player is paused or behind the sheet, so it needn't tick.
  let position = $state('');

  $effect.pre(() => {
    if (!open) return;
    untrack(() => {
      const bars = app.timeline?.bars.length;
      position = bars ? `Bar ${app.bar + 1} / ${bars}` : '';
    });
  });

  const views: [ViewMode, string][] = [
    ['page', 'Page'],
    ['horizontal', 'Strip'],
    ['highway', 'Highway'],
  ];
  const takes = $derived(app.mixer.reduce((n, t) => n + (app.rec?.takesOf(t.index).length ?? 0), 0));
  const grading = $derived(!!app.loop?.enabled && app.recordsStats && app.settings.practice.grading);
  const title = $derived(app.songTitle || PRODUCT_NAME);

  const part = $derived(app.score ? myPart(app.mixer) : null);
  const tuning = $derived(part ? tuningOf(app.player, part.track) : '');
  /** The same menu as beside the song's name on a larger screen. */
  function choosePart() {
    const from = document.querySelector<HTMLElement>('.topbar .more');
    if (from) go(() => openFrom(app.contextMenu, from, 'You play', () => partItems(app)));
  }

  /** Close the sheet first, so whatever opens next isn't behind it. */
  function go(fn: () => void) {
    onClose();
    fn();
  }
</script>

{#snippet toggle(label: string, on: boolean, flip: () => void, disabled: boolean = false, was?: string)}
  <button class="item" class:on aria-pressed={on} aria-label={was && `${label}, ${was}`} onclick={flip} {disabled}>
    <span>{label}</span><span class="state">{on ? 'On' : 'Off'}</span>
  </button>
{/snippet}

<Window {title} sub={position} look="sheet" {open} onclose={onClose}>
  <div class="sheet">
    {#if grading}
      <div class="pair" role="group" aria-label="Grade the last pass">
        <span class="label">{app.awaitingGrade ? `Grade pass ${app.passCount}` : `Pass ${app.passCount}`}</span>
        <button disabled={!app.awaitingGrade} onclick={() => go(() => app.grade('good'))}>Good</button>
        <button disabled={!app.awaitingGrade} onclick={() => go(() => app.grade('bad'))}>Again</button>
      </div>
    {/if}

    {#if part}
      <button class="item" onclick={choosePart}
        ><span>You play {part.track.name}{part.more ? ` +${part.more}` : ''}</span>{#if tuning}<span class="state">{tuning}</span>{/if}</button
      >
    {/if}

    <div class="segmented" role="group" aria-label="Score view">
      {#each views as [v, label] (v)}
        <button class:on={app.view === v} aria-pressed={app.view === v} onclick={() => app.setView(v)}>{label}</button>
      {/each}
    </div>
    <div class="pair" role="group" aria-label="Zoom">
      <span class="label">Zoom</span>
      <button onclick={() => app.setZoom(app.zoom - 0.1)} aria-label="Zoom out"><Minus size={15} /></button>
      <button class="value" onclick={() => app.setZoom(1)} aria-label="Zoom {Math.round(app.zoom * 100)} %, reset">{Math.round(app.zoom * 100)} %</button>
      <button onclick={() => app.setZoom(app.zoom + 0.1)} aria-label="Zoom in"><Plus size={15} /></button>
    </div>

    <div class="list">
      {@render toggle('Count-in', app.settings.practice.countIn, () => app.toggleCountIn())}
      {@render toggle('Click', app.settings.practice.metronome, () => app.toggleMetronome(), false, 'metronome')}
      {@render toggle('Mute me', app.myPartMuted, () => app.toggleMyPart(), false, 'play along')}
      {@render toggle('Trainer', !!app.trainer, () => app.toggleTrainer(), !app.score)}
      {@render toggle('Fretboard', app.settings.display.fretboard, () => app.run('fretboard'))}
    </div>

    <div class="list">
      {#if app.current?.source === 'shared'}
        <button class="item" onclick={() => go(() => app.shared.showNotes())}>
          <span>Notes from the band</span>{#if app.shared.openNotes.length}<span class="state">{app.shared.openNotes.length}</span>{/if}
        </button>
      {/if}
      {#if app.mixer.length}
        <button class="item" onclick={() => go(() => (app.tracksOpen = true))}><span>Mix</span></button>
      {/if}
      <button class="item" aria-label="Progress, practice stats" onclick={() => go(() => app.run('stats'))}><span>Progress</span></button>
      {#if app.rec}
        <button class="item" onclick={() => go(() => void app.toggleRecording())}>
          <span>{app.rec.status === 'recording' ? 'Stop recording' : 'Record a take'}</span>{#if app.rec.status === 'recording'}<span class="state">Recording</span>{/if}
        </button>
        {#if takes}
          <button class="item" onclick={() => go(() => (app.takesOpen = true))}><span>Takes</span><span class="state">{takes}</span></button>
        {/if}
      {/if}
      <button class="item" aria-label="Focus, practice mode" onclick={() => go(() => app.togglePracticeMode())}><span>Focus</span></button>
      <button class="item" onclick={() => go(() => (app.settingsOpen = true))}><span>Settings</span></button>
      {#if app.settings.display.tabEditor}
        <button class="item edit" disabled><span>Edit</span><span class="why">{SMALL_SCREEN_EDIT}</span></button>
      {/if}
    </div>
  </div>
</Window>

<style>
  .sheet {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  button {
    min-width: 44px;
    min-height: 44px;
  }
  .segmented button {
    flex: 1;
  }
  .pair {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .pair .label {
    flex: 1;
  }
  .pair button {
    min-width: 56px;
  }
  .value {
    min-width: 72px;
    font-variant-numeric: tabular-nums;
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    text-align: left;
    padding: 8px 12px;
  }
  .state {
    color: var(--dim);
    font-size: 12px;
  }
  .item.on .state {
    color: var(--ink);
    font-weight: 600;
  }
  .item.edit:disabled {
    opacity: 1;
    color: var(--dim);
  }
  .why {
    font-size: 12px;
    text-align: right;
  }
</style>
