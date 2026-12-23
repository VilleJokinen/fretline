<!-- The phone's overflow menu: everything the reduced player doesn't keep on screen, as a bottom sheet. -->
<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { SMALL_SCREEN_EDIT } from '../platform/screen.ts';
  import type { ViewMode } from '../settings/settings.ts';
  import { PRODUCT_NAME } from '../product.ts';

  let { app, open = $bindable() }: { app: App; open: boolean } = $props();

  let dialog: HTMLDialogElement;
  // Position when the menu opened; the player is paused or behind the sheet, so it needn't tick.
  let position = $state('');

  $effect(() => {
    if (open && !dialog.open) {
      const bars = app.timeline?.bars.length;
      position = bars ? `Bar ${app.bar + 1} / ${bars}` : '';
      dialog.showModal();
    }
    if (!open && dialog.open) dialog.close();
  });

  const views: [ViewMode, string][] = [
    ['page', 'Page'],
    ['horizontal', 'Strip'],
    ['highway', 'Highway'],
  ];
  const takes = $derived(app.mixer.reduce((n, t) => n + (app.rec?.takesOf(t.index).length ?? 0), 0));
  const grading = $derived(!!app.loop?.enabled && app.recordsStats && app.settings.practice.grading);
  const title = $derived(app.score?.title || app.current?.title || PRODUCT_NAME);

  /** Close the sheet first, so whatever opens next isn't behind it. */
  function go(fn: () => void) {
    open = false;
    fn();
  }
</script>

{#snippet toggle(label: string, on: boolean, flip: () => void, disabled: boolean = false)}
  <button class="item" class:on aria-pressed={on} onclick={flip} {disabled}>
    <span>{label}</span><span class="state">{on ? 'On' : 'Off'}</span>
  </button>
{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions: a backdrop tap closes; Esc is the keyboard way. -->
<dialog bind:this={dialog} onclose={() => (open = false)} onclick={(e) => e.target === dialog && (open = false)} aria-labelledby="menu-title">
  <div class="sheet">
    <header>
      <div class="song">
        <h2 id="menu-title">{title}</h2>
        {#if position}<span class="dim">{position}</span>{/if}
      </div>
      <button class="ghost close" onclick={() => (open = false)} aria-label="Close">×</button>
    </header>

    {#if grading}
      <div class="pair" role="group" aria-label="Grade the last pass">
        <span class="label">{app.awaitingGrade ? `Grade pass ${app.passCount}` : `Pass ${app.passCount}`}</span>
        <button disabled={!app.awaitingGrade} onclick={() => go(() => app.grade('good'))}>Good</button>
        <button disabled={!app.awaitingGrade} onclick={() => go(() => app.grade('bad'))}>Again</button>
      </div>
    {/if}

    <div class="segmented" role="group" aria-label="Score view">
      {#each views as [v, label] (v)}
        <button class:on={app.view === v} aria-pressed={app.view === v} onclick={() => app.setView(v)}>{label}</button>
      {/each}
    </div>
    <div class="pair" role="group" aria-label="Zoom">
      <span class="label">Zoom</span>
      <button onclick={() => app.setZoom(app.zoom - 0.1)} aria-label="Zoom out">−</button>
      <button class="value" onclick={() => app.setZoom(1)} aria-label="Zoom {Math.round(app.zoom * 100)} %, reset">{Math.round(app.zoom * 100)} %</button>
      <button onclick={() => app.setZoom(app.zoom + 0.1)} aria-label="Zoom in">+</button>
    </div>

    <div class="list">
      {@render toggle('Count-in', app.settings.practice.countIn, () => app.toggleCountIn())}
      {@render toggle('Metronome', app.settings.practice.metronome, () => app.toggleMetronome())}
      {@render toggle('Play along (mute my part)', app.myPartMuted, () => app.toggleMyPart())}
      {@render toggle('Speed trainer', !!app.trainer, () => app.toggleTrainer(), !app.score)}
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
      <button class="item" onclick={() => go(() => app.run('stats'))}><span>Practice stats</span></button>
      {#if app.rec}
        <button class="item" onclick={() => go(() => void app.toggleRecording())}>
          <span>{app.rec.status === 'recording' ? 'Stop recording' : 'Record a take'}</span>{#if app.rec.status === 'recording'}<span class="state live">Recording</span>{/if}
        </button>
        {#if takes}
          <button class="item" onclick={() => go(() => (app.takesOpen = true))}><span>Takes</span><span class="state">{takes}</span></button>
        {/if}
      {/if}
      <button class="item" onclick={() => go(() => app.togglePracticeMode())}><span>Practice mode</span></button>
      <button class="item" onclick={() => go(() => (app.settingsOpen = true))}><span>Settings</span></button>
      {#if app.settings.display.tabEditor}
        <button class="item edit" disabled><span>Edit</span><span class="why">{SMALL_SCREEN_EDIT}</span></button>
      {/if}
    </div>
  </div>
</dialog>

<style>
  dialog {
    width: min(480px, 100vw);
    max-width: 100vw;
    max-height: calc(100dvh - 24px);
    margin: auto auto 0;
    padding: 0;
    border: 1px solid var(--control-border);
    border-bottom: 0;
    border-radius: 12px 12px 0 0;
    background: var(--surface);
    color: var(--text);
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.5);
  }
  .sheet {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 10px 12px max(14px, env(safe-area-inset-bottom));
  }
  header {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .song {
    flex: 1;
    min-width: 0;
  }
  h2 {
    margin: 0;
    font-size: 16px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dim {
    font-size: 12px;
    color: var(--text-dim);
    font-variant-numeric: tabular-nums;
  }
  button {
    min-width: 44px;
    min-height: 44px;
  }
  .close {
    font-size: 18px;
  }
  .segmented {
    display: flex;
    border: 1px solid var(--border);
    border-radius: 6px;
    overflow: hidden;
  }
  .segmented button {
    flex: 1;
    border: 0;
    border-radius: 0;
    background: none;
    color: var(--text-dim);
  }
  .segmented button.on {
    background: var(--border);
    color: var(--text);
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
    color: var(--text-dim);
    font-size: 12px;
  }
  .item.on .state {
    color: var(--text);
    font-weight: 600;
  }
  .state.live {
    color: var(--danger);
  }
  .item.edit:disabled {
    opacity: 1;
    color: var(--text-dim);
  }
  .why {
    font-size: 12px;
    text-align: right;
  }
</style>
