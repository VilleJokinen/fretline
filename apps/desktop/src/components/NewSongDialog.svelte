<script lang="ts">
  import { BASS_FOR_GUITAR, BASS_TUNINGS, bassPresetFor, bassPresetNames, GUITAR_TUNINGS, NEW_SONG_LIMITS } from '@fretline/song-core';
  import { focusScore } from '../platform/focus.ts';
  import type { App } from '../app.svelte.ts';

  let { app }: { app: App } = $props();
  let dialog: HTMLDialogElement;

  const TIME_SIGNATURES: [number, number][] = [
    [4, 4],
    [3, 4],
    [2, 4],
    [5, 4],
    [6, 8],
    [7, 8],
    [12, 8],
  ];

  let title = $state('');
  let kind = $state<'guitar' | 'bass'>('guitar');
  let tuning = $state('Standard E');
  let tempo = $state(120);
  let ts = $state('4/4');
  let bars = $state(16);

  const bassStrings = $derived<4 | 5>(BASS_TUNINGS[tuning]?.length === 5 ? 5 : 4);
  const tunings = $derived(kind === 'bass' ? BASS_TUNINGS : GUITAR_TUNINGS);
  const tuningNames = $derived(kind === 'bass' ? bassPresetNames(bassStrings) : Object.keys(GUITAR_TUNINGS));

  function setBassStrings(n: 4 | 5) {
    tuning = bassPresetFor(tuning, n);
  }

  $effect(() => {
    if (app.newSongOpen && !dialog.open) {
      // Start from the tuning Claude is told to use, so new songs match the player's guitar.
      const g = app.settings.claude.defaultTuning;
      tuning = kind === 'bass' ? (BASS_FOR_GUITAR[g] ?? 'Standard') : g in GUITAR_TUNINGS ? g : 'Standard E';
      dialog.showModal();
    }
    if (!app.newSongOpen && dialog.open) dialog.close();
  });

  function setKind(k: 'guitar' | 'bass') {
    if (k === kind) return;
    tuning = k === 'bass' ? (BASS_FOR_GUITAR[tuning] ?? 'Standard') : (Object.entries(BASS_FOR_GUITAR).find(([, b]) => b === tuning)?.[0] ?? 'Standard E');
    kind = k;
  }

  function create(e: SubmitEvent) {
    e.preventDefault();
    const [n, d] = ts.split('/').map(Number) as [number, number];
    void app.createSong({ title, kind, tuning: tunings[tuning] ?? Object.values(tunings)[0]!, tempo, timeSignature: [n, d], bars });
    title = '';
    // Not back on the + button, which Enter would press again: on to the score.
    dialog.close();
    focusScore();
  }
</script>

<dialog bind:this={dialog} aria-labelledby="new-song-title" oncancel={() => (app.newSongOpen = false)}>
  <form onsubmit={create}>
    <h2 id="new-song-title">New song</h2>
    <label>
      Title
      <!-- svelte-ignore a11y_autofocus -->
      <input bind:value={title} placeholder="Untitled" maxlength="120" autofocus />
    </label>
    <div class="row" role="group" aria-label="Instrument">
      <button type="button" class:on={kind === 'guitar'} aria-pressed={kind === 'guitar'} onclick={() => setKind('guitar')}>Guitar</button>
      <button type="button" class:on={kind === 'bass'} aria-pressed={kind === 'bass'} onclick={() => setKind('bass')}>Bass</button>
    </div>
    {#if kind === 'bass'}
      <div class="row" role="group" aria-label="Bass strings">
        <button type="button" class:on={bassStrings === 4} aria-pressed={bassStrings === 4} onclick={() => setBassStrings(4)}>4 strings</button>
        <button type="button" class:on={bassStrings === 5} aria-pressed={bassStrings === 5} onclick={() => setBassStrings(5)}>5 strings</button>
      </div>
    {/if}
    <label>
      Tuning
      <select bind:value={tuning}>
        {#each tuningNames as name (name)}
          <option value={name}>{name}</option>
        {/each}
      </select>
    </label>
    <div class="grid">
      <label>
        Tempo (BPM)
        <input type="number" bind:value={tempo} min={NEW_SONG_LIMITS.tempo.min} max={NEW_SONG_LIMITS.tempo.max} required />
      </label>
      <label>
        Time signature
        <select bind:value={ts}>
          {#each TIME_SIGNATURES as [n, d] (`${n}/${d}`)}
            <option value="{n}/{d}">{n}/{d}</option>
          {/each}
        </select>
      </label>
      <label>
        Bars
        <input type="number" bind:value={bars} min={NEW_SONG_LIMITS.bars.min} max={NEW_SONG_LIMITS.bars.max} required />
      </label>
    </div>
    <p class="sub">Opens in Edit mode. Add drums and more parts any time in Track setup{app.claude ? ', or ask Claude to write them' : ''}.</p>
    <div class="actions">
      <button type="button" onclick={() => (app.newSongOpen = false)}>Cancel</button>
      <button type="submit" class="primary">Create</button>
    </div>
  </form>
</dialog>

<style>
  dialog {
    width: min(440px, 94vw);
    padding: 20px 24px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--surface);
    color: var(--text);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.5);
  }
  form {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  h2 {
    margin: 0;
    font-size: 17px;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 13px;
    color: var(--text-dim);
  }
  input,
  select {
    color: var(--text);
  }
  input {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 5px 8px;
  }
  .row {
    display: flex;
    gap: 4px;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 10px;
  }
  .grid input,
  .grid select {
    width: 100%;
  }
  @media (max-width: 599px) {
    .grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  .sub {
    margin: 0;
    color: var(--text-dim);
    font-size: 13px;
  }
  .actions {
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
