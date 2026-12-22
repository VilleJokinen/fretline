<script lang="ts">
  /** Export a song as Guitar Pro, MIDI, alphaTex or its own file (library/exportSong.ts). */
  import type { App } from '../app.svelte.ts';
  import { EXPORT_PROMISE, exportOptions, type ExportKind } from '../library/exportSong.ts';

  let { app }: { app: App } = $props();
  let dialog: HTMLDialogElement;
  let kind = $state<ExportKind | null>(null);

  const options = $derived(app.exportEntry ? exportOptions(app.exportEntry) : []);
  const chosen = $derived(options.find((o) => o.kind === kind) ?? options[0]);

  $effect(() => {
    if (app.exportEntry && !dialog.open) dialog.showModal();
    if (!app.exportEntry && dialog.open) dialog.close();
  });
</script>

<dialog bind:this={dialog} aria-labelledby="export-title" oncancel={() => (app.exportEntry = null)}>
  <h2 id="export-title">Export {app.exportEntry?.title}</h2>
  <p class="sub">{EXPORT_PROMISE}</p>
  <fieldset>
    <legend class="sr">File type</legend>
    {#each options as o (o.kind)}
      <label class="option" class:on={chosen?.kind === o.kind}>
        <input type="radio" name="export-kind" value={o.kind} checked={chosen?.kind === o.kind} onchange={() => (kind = o.kind)} />
        <span class="text">
          <span class="name">{o.label} <span class="dim">{o.ext}</span></span>
          <span class="sub">{o.about}{o.loses ? ` ${o.loses}` : ''}</span>
        </span>
      </label>
    {/each}
  </fieldset>
  <p class="sub">
    Recordings aren't in these files. {#if app.exportEntry?.source === 'imported' && app.library.saveBundle}Share as .fretline keeps the
      song with its takes and backing tracks.{/if}
    For audio, use Export in Tracks mode{app.proGating ? ' (the mix and stems are part of Pro)' : ''}.
  </p>
  <div class="actions">
    <button onclick={() => (app.exportEntry = null)}>Cancel</button>
    <button class="primary" disabled={app.exportBusy || !chosen} onclick={() => chosen && void app.exportSong(chosen.kind)}
      >{app.exportBusy ? 'Exporting…' : 'Export'}</button
    >
  </div>
</dialog>

<style>
  dialog {
    width: min(480px, 94vw);
    padding: 20px 24px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--surface);
    color: var(--text);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.5);
  }
  h2 {
    margin: 0 0 6px;
    font-size: 17px;
    overflow-wrap: anywhere;
  }
  .sub {
    margin: 0;
    color: var(--text-dim);
    font-size: 13px;
  }
  fieldset {
    margin: 14px 0;
    padding: 0;
    border: 0;
    display: grid;
    gap: 6px;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .option {
    display: flex;
    gap: 10px;
    align-items: flex-start;
    padding: 8px 10px;
    border: 1px solid var(--border);
    border-radius: 8px;
    cursor: pointer;
  }
  .option.on {
    border-color: var(--accent);
  }
  .text {
    display: grid;
    gap: 2px;
  }
  .name {
    font-weight: 600;
    font-size: 14px;
  }
  .dim {
    color: var(--text-dim);
    font-weight: 400;
    font-size: 12px;
  }
  .actions {
    margin-top: 18px;
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .primary {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-text);
    font-weight: 600;
  }
</style>
