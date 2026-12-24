<script lang="ts">
  import { TIME_SIGNATURE_DENOMINATORS, type TimeSignature } from '@fretline/song-core';
  import type { App } from '../app.svelte.ts';
  import Button from '../ui/Button.svelte';
  import Window from '../ui/Window.svelte';

  let { app }: { app: App } = $props();

  const song = $derived(app.editSong);
  const denominators = TIME_SIGNATURE_DENOMINATORS.filter((d) => d <= 16);

  // Each field applies when it loses focus and is its own undo step. A refused value goes back.
  function info(field: 'title' | 'artist' | 'description', el: HTMLInputElement | HTMLTextAreaElement) {
    if (!song) return;
    const before = song.meta[field] ?? '';
    if (el.value.trim() === before) return;
    app.runEdit({ kind: 'songInfo', info: { [field]: el.value } });
    el.value = app.editSong?.meta[field] ?? '';
  }
  function tempo(el: HTMLInputElement) {
    if (!song || Number(el.value) === song.tempo) return;
    app.runEdit({ kind: 'songTempo', bpm: Number(el.value) });
    el.value = String(app.editSong?.tempo ?? '');
  }
  function meter(group: HTMLElement) {
    if (!song) return;
    const n = group.querySelector('input')!;
    const d = group.querySelector('select')!;
    const ts: TimeSignature = [Number(n.value), Number(d.value)];
    if (ts[0] !== song.timeSignature[0] || ts[1] !== song.timeSignature[1]) app.runEdit({ kind: 'songTimeSignature', ts });
    n.value = String(app.editSong?.timeSignature[0] ?? '');
    d.value = String(app.editSong?.timeSignature[1] ?? '');
  }
</script>

<Window title="Song info" open={app.songInfoOpen} onclose={() => (app.songInfoOpen = false)}>
  <p class="sub">Changes apply right away; Ctrl+Z in the editor undoes them.</p>
  {#if song}
    <label>
      Title
      <input maxlength="120" value={song.meta.title} onchange={(e) => info('title', e.currentTarget)} />
    </label>
    <label>
      Artist
      <input maxlength="120" value={song.meta.artist ?? ''} onchange={(e) => info('artist', e.currentTarget)} />
    </label>
    <label>
      Description
      <textarea rows="4" maxlength="2000" value={song.meta.description ?? ''} onchange={(e) => info('description', e.currentTarget)}></textarea>
    </label>
    <div class="grid">
      <label>
        Tempo (BPM)
        <input type="number" min="20" max="400" step="any" value={song.tempo} onchange={(e) => tempo(e.currentTarget)} />
      </label>
      <label>
        Time signature
        <span class="meter" role="group" aria-label="Time signature">
          <input
            type="number"
            min="1"
            max="32"
            aria-label="Beats per bar"
            value={song.timeSignature[0]}
            onchange={(e) => meter(e.currentTarget.parentElement!)}
          />
          /
          <select aria-label="Beat unit" value={String(song.timeSignature[1])} onchange={(e) => meter(e.currentTarget.parentElement!)}>
            {#each denominators as d (d)}
              <option value={String(d)}>{d}</option>
            {/each}
          </select>
        </span>
      </label>
    </div>
    <p class="sub">Tempo and time signature are the song's starting values; a bar with its own tempo or meter keeps it (Props panel).</p>
  {/if}
  {#snippet buttons()}<Button onclick={() => (app.songInfoOpen = false)}>Done</Button>{/snippet}
</Window>

<style>
  .sub {
    margin: 0 0 8px;
    color: var(--dim);
    font-size: 13px;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-top: 10px;
    font-size: 13px;
    color: var(--dim);
  }
  textarea {
    resize: vertical;
  }
  .grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
    margin-bottom: 10px;
  }
  .meter {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .meter input {
    width: 4em;
  }
</style>
