<!-- The recording window's export: the tracks and the mix as audio files (docs/16#export). -->
<script lang="ts">
  import { isProblem } from '../../recording/messages.ts';
  import type { RecordSession } from '../../recording/session.svelte.ts';
  import Button from '../../ui/Button.svelte';

  let { rec, says }: { rec: RecordSession; says: string | null } = $props();
  const type = $derived(rec.exportExt.toUpperCase());
</script>

<h3>Export {type}</h3>
<div class="what">
  <label><input type="checkbox" bind:checked={rec.exportMix} disabled={!!rec.exporting} /> The mix</label>
  <label><input type="checkbox" bind:checked={rec.exportTracks} disabled={!!rec.exporting} /> Each track in a file of its own</label>
</div>
<p class="dim-small">
  What isn’t muted: the take that plays or the synth part of each track, and your audio files. Every file starts at the song’s start and has the
  same length, so they line up in other programs. 48 kHz, 24 bits{rec.canFlac ? '; Settings, Recording has WAV and FLAC' : ''}.
</p>
<div class="row">
  <Button
    kind="main"
    busy={!!rec.exporting}
    busyWord="Exporting"
    disabled={rec.status !== 'idle' || (!rec.exportTracks && !rec.exportMix)}
    title="48 kHz 24-bit {type} files that start at the song's start"
    onclick={() => void rec.exportWav()}>Export</Button
  >
  {#if rec.exportedTo && rec.canReveal && !rec.exporting}<Button kind="plain" onclick={() => rec.showExport()}>Show folder</Button>{/if}
</div>
<p role="status" class:warn={!rec.exporting && !!says && isProblem(says)}>{rec.exporting ?? says ?? ''}</p>

<style>
  .what {
    display: grid;
    gap: 10px;
  }
  label {
    display: flex;
    align-items: center;
    gap: 9px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  [role='status']:empty {
    display: none;
  }
</style>
