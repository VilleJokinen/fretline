<script lang="ts">
  import { analyzeChords, analyzeKeys, hasNotesIn, writtenBars, type ChordSpan, type HarmonyVoice, type Range, type SectionKey } from '@fretline/song-core';
  import type { App } from '../app.svelte.ts';
  import { barsOf, type HarmonizeRequest } from '../editor/harmonize.ts';

  let { app }: { app: App } = $props();
  let dialog: HTMLDialogElement;

  const PRESETS = [
    { label: '3rd', interval: 3 },
    { label: '4th', interval: 4 },
    { label: '5th', interval: 5 },
    { label: '6th', interval: 6 },
    { label: 'Octave', interval: 8 },
  ];

  // What the dialog is about, fixed when it opens.
  let source = $state('');
  let range = $state<Range | null>(null);
  let sections = $state<SectionKey[]>([]);
  let chords = $state<ChordSpan[]>([]);

  let preset = $state<number | 'custom'>(3);
  let semitones = $state(4);
  let direction = $state<'above' | 'below'>('above');
  let target = $state('new');
  let chordAware = $state(false);
  let keepPedalTones = $state(true);
  let keyText = $state<Record<string, string>>({});
  let chordText = $state<Record<number, string>>({});
  /** 'form', or the question asked after Apply when the key or chords were changed. */
  let step = $state<'form' | 'save'>('form');
  let busy = $state(false);

  $effect(() => {
    if (app.harmonizeOpen && !dialog.open) {
      open();
      dialog.showModal();
    }
    if (!app.harmonizeOpen && dialog.open) dialog.close();
  });

  const song = $derived(app.editSong);
  const bars = $derived(song ? barsOf(song, range) : { fromBar: 0, toBar: 0 });

  function open() {
    const s = app.editSong;
    const sel = app.editSelection;
    if (!s) return;
    source = app.editCaret?.trackId ?? s.tracks.find((t) => t.kind === 'guitar')?.id ?? '';
    range = sel && sel.trackId === source ? sel : null;
    const { fromBar, toBar } = barsOf(s, range);
    const keys = analyzeKeys(s);
    const wb = writtenBars(s);
    const ids = new Set(wb.slice(fromBar, toBar + 1).map((b) => b.sectionId));
    sections = keys.sections.filter((k) => ids.has(k.sectionId));
    chords = analyzeChords(s, { keys }).filter((c) => c.bar >= fromBar && c.bar <= toBar);
    keyText = Object.fromEntries(sections.map((k) => [k.sectionId, k.name ?? '']));
    chordText = {};
    preset = 3;
    direction = 'above';
    target = 'new';
    step = 'form';
    busy = false;
  }

  const sourceName = $derived(song?.tracks.find((t) => t.id === source)?.name ?? '');
  /** Guitar and bass tracks the harmony can go on, other than the melody itself. */
  const targets = $derived((song?.tracks ?? []).filter((t) => (t.kind === 'guitar' || t.kind === 'bass') && t.id !== source));
  const busyBars = $derived.by(() => {
    if (!song || target === 'new' || !source) return [];
    try {
      return hasNotesIn(song, target, range ?? barsOf(song, null), source);
    } catch {
      return [];
    }
  });
  const barText = (list: number[]) => (list.length === 1 ? `bar ${list[0]! + 1}` : `bars ${list[0]! + 1}–${list.at(-1)! + 1}`);

  const voice = $derived<HarmonyVoice>(
    preset === 'custom' ? { semitones: Math.max(1, Math.min(24, Math.round(semitones) || 1)), direction } : { interval: preset, direction },
  );
  const changedKeys = $derived(Object.fromEntries(sections.flatMap((k) => (keyText[k.sectionId]?.trim() !== (k.name ?? '') ? [[k.sectionId, keyText[k.sectionId]!.trim()]] : []))));
  const changedChords = $derived(
    chords.flatMap((c, i) => {
      const v = chordText[i];
      if (v === undefined || v.trim() === (c.symbol ?? '')) return [];
      const barStart = song ? writtenBars(song)[c.bar]?.startUnits ?? 0 : 0;
      return [{ bar: c.bar, offset: c.start - barStart, symbol: v.trim() }];
    }),
  );
  const edited = $derived(Object.keys(changedKeys).length > 0 || changedChords.length > 0);
  const hasKeyProblem = $derived(Object.values(changedKeys).some((v) => v === ''));

  const request = (save: boolean, newTrack: boolean): HarmonizeRequest => ({
    source,
    range,
    voice,
    target: newTrack || target === 'new' ? { new: true } : { track: target, overwrite: true },
    keys: changedKeys,
    chords: changedChords,
    chordAware,
    keepPedalTones,
    save,
  });

  let pending: { newTrack: boolean; refine: boolean } | null = null;
  async function go(newTrack: boolean, refine: boolean, save?: boolean) {
    if (edited && save === undefined) {
      pending = { newTrack, refine };
      step = 'save';
      return;
    }
    busy = true;
    const ok = await app.applyHarmonize(request(save ?? false, newTrack), refine);
    busy = false;
    if (ok) app.harmonizeOpen = false;
    else step = 'form';
  }
  const pct = (n: number) => `${Math.round(n * 100)}%`;
  const how = (k: SectionKey) => (k.source === 'inferred' ? `guessed, ${pct(k.inferred?.confidence ?? 0)} sure` : k.source === 'section' ? 'saved in the song' : 'the song’s key');
</script>

<dialog bind:this={dialog} aria-labelledby="harmonize-title" oncancel={() => (app.harmonizeOpen = false)}>
  <h2 id="harmonize-title">Harmonize</h2>
  {#if song && step === 'form'}
    <p class="sub">
      A harmony for {sourceName}, {range ? barText([bars.fromBar, bars.toBar]) : 'the whole song (nothing is selected)'}. Experimental.
    </p>

    <fieldset>
      <legend>Interval</legend>
      <div class="row" role="radiogroup" aria-label="Interval">
        {#each PRESETS as p (p.interval)}
          <button class:on={preset === p.interval} role="radio" aria-checked={preset === p.interval} onclick={() => (preset = p.interval)}>{p.label}</button>
        {/each}
        <button class:on={preset === 'custom'} role="radio" aria-checked={preset === 'custom'} onclick={() => (preset = 'custom')}>Custom</button>
      </div>
      {#if preset === 'custom'}
        <label class="inline">Semitones (parallel, ignores the key) <input type="number" min="1" max="24" bind:value={semitones} /></label>
      {/if}
      <div class="row" role="radiogroup" aria-label="Direction">
        <button class:on={direction === 'above'} role="radio" aria-checked={direction === 'above'} onclick={() => (direction = 'above')}>Above</button>
        <button class:on={direction === 'below'} role="radio" aria-checked={direction === 'below'} onclick={() => (direction = 'below')}>Below</button>
      </div>
      <p class="sub">The twin-guitar default is a 3rd above. A 3rd is major or minor depending on the key.</p>
    </fieldset>

    <fieldset>
      <legend>Put it on</legend>
      <select bind:value={target} aria-label="Target track">
        <option value="new">New track</option>
        {#each targets as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
      </select>
      {#if busyBars.length}
        <p class="warn" role="alert">{song.tracks.find((t) => t.id === target)?.name} already has notes in {barText(busyBars)}.</p>
      {/if}
    </fieldset>

    <fieldset>
      <legend>Key {sections.length > 1 ? 'per section' : ''}</legend>
      {#each sections as k (k.sectionId)}
        <label class="inline">
          {sections.length > 1 ? k.sectionName : 'Key'}
          <input bind:value={keyText[k.sectionId]} placeholder="Am, F#, E dorian" aria-label="Key of {k.sectionName}" />
          <span class="how">{how(k)}</span>
        </label>
      {:else}
        <p class="sub">No notes to read a key from.</p>
      {/each}
      {#if hasKeyProblem}<p class="warn">Type a key, or put the original back.</p>{/if}
    </fieldset>

    <details>
      <summary>Chords ({chords.filter((c) => c.symbol).length} found)</summary>
      <div class="chords">
        {#each chords as c, i (i)}
          <label>
            <span class="how">bar {c.bar + 1}</span>
            <input
              value={chordText[i] ?? c.symbol ?? ''}
              oninput={(e) => (chordText[i] = e.currentTarget.value)}
              class:guess={c.source === 'inferred'}
              aria-label="Chord in bar {c.bar + 1}"
              maxlength="24"
            />
          </label>
        {/each}
      </div>
      <p class="sub">Greyed chords are guesses. Fix any that are wrong; the harmony avoids clashing with them.</p>
    </details>

    <label class="check"><input type="checkbox" bind:checked={chordAware} /> Chord aware: move notes that clash with the chord to a chord tone</label>
    <label class="check"><input type="checkbox" bind:checked={keepPedalTones} /> Keep pedal tones: repeat a low riff note as it is</label>

    <div class="actions">
      <button onclick={() => (app.harmonizeOpen = false)}>Cancel</button>
      <button
        disabled={busy || hasKeyProblem}
        title="Write the harmony with the app's own rules, then copy a prompt that asks Claude to refine it"
        onclick={() => void go(false, true).catch(() => {})}>Refine with Claude</button
      >
      {#if busyBars.length}
        <button disabled={busy || hasKeyProblem} onclick={() => void go(true, false)}>Use a new track instead</button>
        <button class="primary" disabled={busy || hasKeyProblem} onclick={() => void go(false, false)}>Overwrite</button>
      {:else}
        <button class="primary" disabled={busy || hasKeyProblem} onclick={() => void go(false, false)}>Harmonize</button>
      {/if}
    </div>
  {:else if song && step === 'save'}
    <p>You changed the key or chords. Save them in the song?</p>
    <p class="sub">
      Saved keys and chords stay with the song (and Claude reads them). Otherwise they only steer this harmony.
    </p>
    <div class="actions">
      <button onclick={() => (step = 'form')}>Back</button>
      <button disabled={busy} onclick={() => void go(pending!.newTrack, pending!.refine, false)}>This harmony only</button>
      <button class="primary" disabled={busy} onclick={() => void go(pending!.newTrack, pending!.refine, true)}>Save in the song</button>
    </div>
  {/if}
</dialog>

<style>
  dialog {
    width: min(540px, 94vw);
    max-height: 90vh;
    overflow: auto;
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
    margin: 0 0 4px;
    font-size: 17px;
  }
  .sub,
  .how {
    margin: 4px 0;
    color: var(--text-dim);
    font-size: 13px;
  }
  .warn {
    margin: 6px 0 0;
    font-size: 13px;
    color: var(--warn, #e0a030);
  }
  fieldset {
    margin: 10px 0 0;
    padding: 8px 10px;
    border: 1px solid var(--border);
    border-radius: 8px;
  }
  legend {
    padding: 0 4px;
    font-size: 12px;
    color: var(--text-dim);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 4px 0;
  }
  button.on {
    background: var(--accent, #4a8);
    color: var(--accent-text, #fff);
  }
  label.inline {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 4px 0;
    font-size: 13px;
  }
  label.inline input {
    width: 11em;
  }
  label.check {
    display: flex;
    gap: 8px;
    margin-top: 10px;
    font-size: 13px;
  }
  input:not([type='checkbox']),
  select {
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 4px 8px;
    font: inherit;
  }
  details {
    margin-top: 10px;
    font-size: 13px;
  }
  .chords {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 10px;
    max-height: 160px;
    overflow: auto;
    margin-top: 6px;
  }
  .chords label {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .chords input {
    width: 5.5em;
  }
  .chords input.guess {
    color: var(--text-dim);
  }
  .actions {
    margin-top: 14px;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    justify-content: flex-end;
  }
</style>
