<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import type { Diagnostic } from '@fretline/song-core';
  import type { EditCommand } from '../editor/keys.ts';
  import BendPicker from './BendPicker.svelte';
  import ArrowClockwise from '../ui/icons/ArrowClockwise.svelte';
  import ArrowCounterClockwise from '../ui/icons/ArrowCounterClockwise.svelte';
  import Check from '../ui/icons/Check.svelte';
  import Warning from '../ui/icons/Warning.svelte';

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

  const penLabel = $derived(`${DURATIONS.find((x) => x.d === app.editPen.d)?.label ?? app.editPen.d}${'.'.repeat(app.editPen.dots)}`);

  const SAVE_TEXT = { saved: 'Saved', pending: 'Unsaved', saving: 'Saving…', failed: 'Not saved' } as const;

  const run = (cmd: EditCommand) => app.runEdit(cmd);
  const caret = $derived.by(() => {
    if (!info) return '';
    const at = `Bar ${info.bar}, beat ${info.beat} of ${info.beats}`;
    if (info.drums) return `${at}, ${info.drums.lane}${info.drums.hit ? ', hit' : ''}`;
    if (info.keys) return `${at}, ${info.keys.pitch}${info.keys.hit ? ', on' : ''}`;
    return `${at}, string ${info.string}, ${info.fret === null ? 'empty' : info.fret === 'x' ? 'dead note' : `fret ${info.fret}`}`;
  });
  const warnings = $derived(app.editDiagnostics);
  function where(d: Diagnostic): string {
    const l = d.location;
    if (!l?.section) return d.code;
    const song = app.editSong;
    const name = song?.sections.find((s) => s.id === l.section)?.name ?? l.section;
    const track = l.track && (song?.tracks.find((t) => t.id === l.track)?.name ?? l.track);
    return `${name}${l.bar ? `, bar ${l.bar}` : ''}${track ? ` · ${track}` : ''}`;
  }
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
    <span class="pen" title="The length a note typed on a rest gets. Set it with the length buttons, Alt+1–7 or +/−; typing on a note picks up that note's length."
      >Next <b>{penLabel}</b></span
    >
    <button
      class="mode"
      class:on={app.editInsert}
      title={app.editInsert
        ? 'Insert mode: a note typed on a note goes on a new beat before it, and the bar moves along (Shift+Insert)'
        : 'Overwrite mode: a note typed replaces what is there. Shift+Insert switches to insert mode'}
      aria-label="Insert mode"
      aria-pressed={app.editInsert}
      onmousedown={keep}
      onclick={() => run({ kind: 'insertMode' })}>{app.editInsert ? 'Insert' : 'Overwrite'}</button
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
    {#if info?.drums}
      <button
        class:on={info.drums.hit}
        title="Hit {info.drums.lane} on this beat (X or any digit; ↑/↓ picks the drum)"
        aria-label="Hit"
        aria-pressed={info.drums.hit}
        onmousedown={keep}
        onclick={() => run({ kind: 'dead' })}>Hit</button
      >
      <button
        class:on={info.drums.accent}
        title="Accent (A)"
        aria-label="Accent"
        aria-pressed={info.drums.accent}
        disabled={info.rest}
        onmousedown={keep}
        onclick={() => run({ kind: 'tech', token: 'ac' })}>&gt;</button
      >
    {:else if info?.keys}
      <button
        class:on={info.keys.hit}
        title="Play {info.keys.pitch} on this beat (X or any digit; ↑/↓ picks the key, Ctrl+↑/↓ transposes)"
        aria-label="Note"
        aria-pressed={info.keys.hit}
        onmousedown={keep}
        onclick={() => run({ kind: 'dead' })}>Note</button
      >
    {:else}
      <button
        class:on={!!info?.tie}
        title="Tie to the previous note (L)"
        aria-label="Tie"
        aria-pressed={!!info?.tie}
        disabled={info?.fret === null}
        onmousedown={keep}
        onclick={() => run({ kind: 'tie' })}>Tie</button
      >
      <span class="bend-wrap">
        <button
          class:on={!!info?.bend}
          title="Bend type (Shift+B). B steps through ½, full, bend and release, pre-bend, none"
          aria-label="Bend"
          aria-pressed={!!info?.bend}
          aria-haspopup="dialog"
          aria-expanded={app.bendPickerOpen}
          data-bend-button
          disabled={info?.fret === null || info?.fret === 'x'}
          onmousedown={keep}
          onclick={() => run({ kind: 'bendPicker' })}>Bend</button
        >
        {#if app.bendPickerOpen && info}<BendPicker {app} current={info.bend} />{/if}
      </span>
    {/if}
  </div>
  {#if !info?.drums && !info?.keys}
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
  {/if}
  <div class="group">
    <button title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!app.editCanUndo} onmousedown={keep} onclick={() => run({ kind: 'undo' })}
      ><ArrowCounterClockwise size={15} /></button
    >
    <button title="Redo (Ctrl+Y)" aria-label="Redo" disabled={!app.editCanRedo} onmousedown={keep} onclick={() => run({ kind: 'redo' })}
      ><ArrowClockwise size={15} /></button
    >
    <button
      class:on={app.inspectorOpen}
      title="Beat and bar properties: chord, pick, dynamics, tempo, time signature, marker; insert and delete bars (Enter)"
      aria-pressed={app.inspectorOpen}
      onmousedown={keep}
      onclick={() => (app.inspectorOpen = !app.inspectorOpen)}>Props</button
    >
    <button title="Song info: title, artist, description, tempo, time signature" onmousedown={keep} onclick={() => (app.songInfoOpen = true)}>Info</button>
    <button title="Track setup: add, remove, rename, tuning, capo" onmousedown={keep} onclick={() => (app.trackSetupOpen = true)}>Track setup</button>
    <label class="only" title="Hear only the track you are editing (off: the whole mix)"
      ><input type="checkbox" checked={app.editOnlyTrack} onmousedown={keep} onchange={(e) => app.setEditOnlyTrack(e.currentTarget.checked)} /> Only this track</label
    >
    {#if app.settings.display.harmonize}
      <button
        title="Harmonize: write a harmony line for the selected bars (experimental)"
        onmousedown={keep}
        onclick={() => app.openHarmonize()}>Harmonize</button
      >
    {/if}
    <button title="Song history (Ctrl+Shift+H)" onmousedown={keep} onclick={() => void app.openHistory()} disabled={!app.canShowHistory}
      >History</button
    >
    {#if app.current?.source === 'shared'}
      <button title="Notes pinned to bars, for everyone in this shared song" onmousedown={keep} onclick={() => app.shared.showNotes()}
        >Notes{app.shared.openNotes.length ? ` (${app.shared.openNotes.length})` : ''}</button
      >
    {/if}
  </div>
  <!-- Read out as one sentence below: left live itself, a single changed number would be all that's said. -->
  <p class="sr-only" aria-live="polite" aria-atomic="true">{caret}</p>
  <div class="status">
    {#if info}
      <span>Bar {info.bar}</span>
      <span>Beat {info.beat}/{info.beats}</span>
      {#if info.drums}
        <span class="fret">{info.drums.lane}{info.drums.hit ? ' ●' : ''}</span>
      {:else if info.keys}
        <span class="fret">{info.keys.pitch}{info.keys.hit ? ' ●' : ''}</span>
      {:else}
        <span>String {info.string}</span>
        <span class="fret">{info.fret === null ? '–' : info.fret === 'x' ? 'Dead' : `Fret ${info.fret}`}</span>
      {/if}
    {/if}
    {#if app.selectionLabel}
      <span class="sel" title="Ctrl+C copy, Ctrl+X cut, Ctrl+V paste, Ctrl+D duplicate, Delete clear">{app.selectionLabel}</span>
    {/if}
    {#if app.harmonizeStrip && app.harmonizeStrip.song === app.editSong}
      <span class="harmony-strip" role="status">
        {app.harmonizeStrip.text}
        <button onmousedown={keep} onclick={() => (app.harmonizeStrip = null)}>Keep</button>
        <button
          onmousedown={keep}
          onclick={() => {
            app.harmonizeStrip = null;
            run({ kind: 'undo' });
          }}>Undo</button
        >
      </span>
    {/if}
    <span class="diag-wrap">
      <button
        class="diag"
        class:warn={warnings.length > 0}
        title={warnings.length ? 'Show warnings' : 'No warnings'}
        aria-expanded={app.diagnosticsOpen}
        disabled={!warnings.length}
        onmousedown={keep}
        onclick={() => (app.diagnosticsOpen = !app.diagnosticsOpen)}
        >{#if warnings.length}<Warning size={14} /> {warnings.length} warning{warnings.length === 1 ? '' : 's'}{:else}<Check size={13} /> No warnings{/if}</button
      >
      {#if app.diagnosticsOpen && warnings.length}
        <ul class="diag-list float" aria-label="Warnings">
          {#each warnings as d, i (i)}
            <li>
              <button onmousedown={keep} onclick={() => app.goToDiagnostic(d)} disabled={!d.location?.section}>
                <span class="where">{where(d)}</span>
                <span>{d.message}</span>
                {#if d.hint}<span class="hint">{d.hint}</span>{/if}
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </span>
    <span class="save" class:failed={app.saveStatus === 'failed'}>{app.current?.source === 'shared' ? (app.shared.state === 'online' ? 'Live' : 'Offline') : SAVE_TEXT[app.saveStatus]}</span>
  </div>
</div>

<style>
  .harmony-strip {
    display: inline-flex;
    gap: 6px;
    align-items: center;
    padding: 1px 8px;
    border-radius: 9px;
    background: var(--key);
  }
  .sel {
    color: var(--ink);
  }
  .pen {
    align-self: center;
    margin-left: 4px;
    padding: 1px 6px;
    border: 1px dashed var(--line);
    border-radius: 9px;
    color: var(--dim);
    white-space: nowrap;
  }
  .group .mode {
    margin-left: 4px;
    min-width: 76px;
  }
  .pen b {
    color: var(--ink);
    font-weight: 600;
  }
  .edit-toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    padding: 5px 10px;
    border-bottom: 1px solid var(--line);
    background: var(--frame);
    font-size: 13px;
  }
  .bend-wrap {
    position: relative;
    display: flex;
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
    color: var(--dim);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .fret {
    color: var(--ink);
    min-width: 4.5em;
  }
  .diag-wrap {
    position: relative;
  }
  .diag {
    padding: 1px 6px;
    border: none;
    background: none;
    color: var(--dim);
  }
  .diag.warn {
    color: var(--ink);
  }
  .diag-list {
    position: absolute;
    right: 0;
    top: calc(100% + 4px);
    z-index: 20;
    width: min(420px, 80vw);
    max-height: 320px;
    overflow: auto;
    margin: 0;
    padding: 4px;
    list-style: none;
    white-space: normal;
  }
  .diag-list button {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    width: 100%;
    text-align: left;
    padding: 6px 8px;
    border: none;
    background: none;
    color: var(--ink);
  }
  .diag-list button:hover:not(:disabled) {
    background: var(--key2);
  }
  .where,
  .hint {
    font-size: 12px;
    color: var(--dim);
  }
  .save.failed {
    color: var(--danger);
  }
  @media (pointer: coarse) {
    .group button {
      min-width: 44px;
    }
    .group {
      flex-wrap: wrap;
    }
  }
  .only {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: var(--dim);
    white-space: nowrap;
  }
</style>
