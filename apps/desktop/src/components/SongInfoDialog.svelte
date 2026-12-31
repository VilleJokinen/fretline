<script lang="ts">
  import { TIME_SIGNATURE_DENOMINATORS, type TimeSignature } from '@fretline/song-core';
  import type { App } from '../app.svelte.ts';
  import Button from '../ui/Button.svelte';
  import Field from '../ui/Field.svelte';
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

<Window title="Song info" open={app.songInfoOpen} width={520} onclose={() => (app.songInfoOpen = false)}>
  <p>Changes apply right away. Ctrl+Z in Edit undoes them.</p>
  {#if song}
    <div class="fields">
      <Field label="Name" maxlength={120} autocomplete="off" value={song.meta.title} onchange={(e) => info('title', e.currentTarget)} />
      <Field label="Artist" maxlength={120} autocomplete="off" value={song.meta.artist ?? ''} onchange={(e) => info('artist', e.currentTarget)} />
      <div class="field">
        <label for="song-description">Description</label>
        <textarea id="song-description" rows="4" maxlength="2000" value={song.meta.description ?? ''} onchange={(e) => info('description', e.currentTarget)}></textarea>
      </div>
      <div class="start">
        <Field label="Speed, BPM" type="number" min={20} max={400} step="any" value={song.tempo} onchange={(e) => tempo(e.currentTarget)} />
        <div class="field">
          <span id="song-meter">Meter</span>
          <span class="meter" role="group" aria-labelledby="song-meter">
            <input type="number" min="1" max="32" aria-label="Beats per bar" value={song.timeSignature[0]} onchange={(e) => meter(e.currentTarget.parentElement!)} />
            /
            <select aria-label="Beat unit" value={String(song.timeSignature[1])} onchange={(e) => meter(e.currentTarget.parentElement!)}>
              {#each denominators as d (d)}<option value={String(d)}>{d}</option>{/each}
            </select>
          </span>
        </div>
      </div>
    </div>
    <p>The song starts with this speed and meter. A bar that has its own keeps it: see its details in Edit.</p>
  {/if}
  {#snippet buttons()}<Button data-moves kind="main" onclick={() => (app.songInfoOpen = false)}>Done</Button>{/snippet}
</Window>

<style>
  p {
    margin: 0;
    color: var(--dim);
    font-size: 13.5px;
  }
  .fields {
    display: grid;
    gap: 14px;
    margin: 14px 0 10px;
  }
  .start {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 14px 16px;
  }
  .field {
    display: grid;
    gap: 4px;
    min-width: 0;
  }
  label,
  .field > span:first-child {
    font-weight: 600;
  }
  textarea {
    width: 100%;
    padding: 8px 11px;
    resize: vertical;
  }
  .meter {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .meter :is(input, select) {
    flex: 1;
    min-width: 0;
    height: 36px;
  }
  .meter input {
    padding: 0 11px;
  }
  @media (pointer: coarse) {
    .meter :is(input, select) {
      height: 44px;
    }
  }
</style>
