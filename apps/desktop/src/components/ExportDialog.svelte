<script lang="ts">
  /** Export a song as Guitar Pro, MIDI, alphaTex or its own file (library/exportSong.ts). */
  import type { App } from '../app.svelte.ts';
  import { EXPORT_PROMISE, exportOptions, type ExportKind } from '../library/exportSong.ts';
  import Button from '../ui/Button.svelte';
  import Window from '../ui/Window.svelte';

  let { app }: { app: App } = $props();
  let kind = $state<ExportKind | null>(null);

  const options = $derived(app.exportEntry ? exportOptions(app.exportEntry) : []);
  const chosen = $derived(options.find((o) => o.kind === kind) ?? options[0]);
</script>

<Window title="Export {app.exportEntry?.title ?? ''}" open={!!app.exportEntry} onclose={() => (app.exportEntry = null)}>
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
  {#snippet buttons()}
    <Button kind="plain" onclick={() => (app.exportEntry = null)}>Cancel</Button>
    <Button kind="main" disabled={!chosen} busy={app.exportBusy} busyWord="Exporting" onclick={() => chosen && void app.exportSong(chosen.kind)}>Export</Button>
  {/snippet}
</Window>

<style>
  .sub {
    margin: 0;
    color: var(--dim);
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
    cursor: pointer;
    border-radius: 12px;
    background: var(--key);
  }
  .option.on {
    --dim: var(--ink);
    background: var(--key2);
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
    color: var(--dim);
    font-weight: 400;
    font-size: 12px;
  }
</style>
