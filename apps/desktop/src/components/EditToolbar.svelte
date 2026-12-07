<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import type { EditCommand } from '../editor/keys.ts';

  let { app }: { app: App } = $props();
  const info = $derived(app.editInfo);

  const DURATIONS = [
    { d: 1, label: '1', name: 'Whole note' },
    { d: 2, label: '½', name: 'Half note' },
    { d: 4, label: '¼', name: 'Quarter note' },
    { d: 8, label: '⅛', name: 'Eighth note' },
    { d: 16, label: '16', name: 'Sixteenth note' },
    { d: 32, label: '32', name: '32nd note' },
    { d: 64, label: '64', name: '64th note' },
  ];
  const TECHS = [
    { token: 'pm', label: 'PM', name: 'Palm mute', key: 'P' },
    { token: 'h', label: 'H/P', name: 'Hammer-on / pull-off', key: 'H' },
    { token: 'sl', label: 'Sl', name: 'Slide', key: 'S' },
    { token: 'v', label: 'Vib', name: 'Vibrato', key: 'V' },
    { token: 'lr', label: 'LR', name: 'Let ring', key: 'I' },
    { token: 'g', label: '( )', name: 'Ghost note', key: 'O' },
    { token: 'nh', label: 'Harm', name: 'Natural harmonic', key: 'N' },
    { token: 'ac', label: '>', name: 'Accent', key: 'A' },
  ];

  const SAVE_TEXT = { saved: 'Saved', pending: 'Unsaved', saving: 'Saving…', failed: 'Not saved' } as const;

  const run = (cmd: EditCommand) => app.runEdit(cmd);
  // Buttons must not take focus: the editor's keys go through the window keydown handler.
  const keep = (e: MouseEvent) => e.preventDefault();
</script>

<div class="edit-toolbar" role="toolbar" aria-label="Tab editor">
  <div class="group" aria-label="Note length">
    {#each DURATIONS as x, i (x.d)}
      <button
        class:on={info?.d === x.d}
        title="{x.name} (Alt+{i + 1})"
        aria-label={x.name}
        aria-pressed={info?.d === x.d}
        onmousedown={keep}
        onclick={() => run({ kind: 'duration', d: x.d })}>{x.label}</button
      >
    {/each}
    <button
      class:on={!!info?.dots}
      title="Dotted (.)"
      aria-label="Dotted"
      aria-pressed={!!info?.dots}
      onmousedown={keep}
      onclick={() => run({ kind: 'dot' })}>•</button
    >
    <button
      class:on={!!info?.triplet}
      title="Triplet (T)"
      aria-label="Triplet"
      aria-pressed={!!info?.triplet}
      onmousedown={keep}
      onclick={() => run({ kind: 'triplet' })}>3</button
    >
  </div>
  <div class="group" aria-label="Note">
    <button
      class:on={!!info?.rest}
      title="Rest (R)"
      aria-label="Rest"
      aria-pressed={!!info?.rest}
      onmousedown={keep}
      onclick={() => run({ kind: 'rest' })}>Rest</button
    >
    <button
      class:on={!!info?.tie}
      title="Tie to the previous note (L)"
      aria-label="Tie"
      aria-pressed={!!info?.tie}
      disabled={info?.fret === null}
      onmousedown={keep}
      onclick={() => run({ kind: 'tie' })}>Tie</button
    >
    <button
      class:on={!!info?.bend}
      title="Bend: ½, full, bend and release, pre-bend, none (B)"
      aria-label="Bend"
      aria-pressed={!!info?.bend}
      disabled={info?.fret === null}
      onmousedown={keep}
      onclick={() => run({ kind: 'bend' })}>Bend</button
    >
  </div>
  <div class="group" aria-label="Techniques">
    {#each TECHS as t (t.token)}
      <button
        class:on={!!info?.tech.has(t.token)}
        title="{t.name} ({t.key})"
        aria-label={t.name}
        aria-pressed={!!info?.tech.has(t.token)}
        disabled={info?.fret === null}
        onmousedown={keep}
        onclick={() => run({ kind: 'tech', token: t.token })}>{t.label}</button
      >
    {/each}
  </div>
  <div class="group">
    <button title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!app.editCanUndo} onmousedown={keep} onclick={() => run({ kind: 'undo' })}
      >↶</button
    >
    <button title="Redo (Ctrl+Y)" aria-label="Redo" disabled={!app.editCanRedo} onmousedown={keep} onclick={() => run({ kind: 'redo' })}
      >↷</button
    >
      <button title="Song history (Ctrl+Shift+H)" onmousedown={keep} onclick={() => void app.openHistory()} disabled={!app.canShowHistory}>History</button>
  </div>
  <div class="status" aria-live="polite">
    {#if info}
      <span>Bar {info.bar}</span>
      <span>Beat {info.beat}/{info.beats}</span>
      <span>String {info.string}</span>
      <span class="fret">{info.fret === null ? '–' : info.fret === 'x' ? 'Dead' : `Fret ${info.fret}`}</span>
    {/if}
    <span class="save" class:failed={app.saveStatus === 'failed'}>{SAVE_TEXT[app.saveStatus]}</span>
  </div>
</div>

<style>
  .edit-toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    padding: 5px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--surface);
    font-size: 13px;
  }
  .group {
    display: flex;
    gap: 2px;
  }
  .group button {
    min-width: 26px;
    padding: 2px 6px;
  }
  .status {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--text-dim);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .fret {
    color: var(--text);
    min-width: 4.5em;
  }
  .save.failed {
    color: var(--danger);
  }
</style>
