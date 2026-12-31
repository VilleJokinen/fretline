<script lang="ts">
  import { untrack } from 'svelte';
  import { analyzeChords, analyzeKeys, hasNotesIn, writtenBars, type ChordSpan, type HarmonyVoice, type Range, type SectionKey } from '@fretline/song-core';
  import { focusNextStep } from '../platform/focus.ts';
  import type { App } from '../app.svelte.ts';
  import { barsOf, type HarmonizeRequest } from '../editor/harmonize.ts';
  import Button from '../ui/Button.svelte';
  import ChoiceBar from '../ui/ChoiceBar.svelte';
  import Field from '../ui/Field.svelte';
  import Named from '../ui/Named.svelte';
  import NumberField from '../ui/NumberField.svelte';
  import Select from '../ui/Select.svelte';
  import Window from '../ui/Window.svelte';

  let { app }: { app: App } = $props();

  const PRESETS = [
    { value: 3, label: '3rd' },
    { value: 4, label: '4th' },
    { value: 5, label: '5th' },
    { value: 6, label: '6th' },
    { value: 8, label: 'Octave' },
    { value: 'custom', label: 'Custom' },
  ] as const;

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

  $effect.pre(() => {
    if (app.harmonizeOpen) untrack(open);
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
  const targetName = $derived(song?.tracks.find((t) => t.id === target)?.name ?? '');

  // Esc: one step back first.
  let inside = $state<HTMLElement>();
  function onkeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.defaultPrevented || step !== 'save') return;
    e.preventDefault();
    step = 'form';
  }
  let was = 'form';
  $effect(() => {
    if (step !== was) void focusNextStep(inside?.closest('dialog'));
    was = step;
  });
</script>

<Window
  title={step === 'save' ? 'Save the key and chords in the song?' : 'Harmonize'}
  open={app.harmonizeOpen}
  width={560}
  onclose={() => (app.harmonizeOpen = false)}
  {onkeydown}
>
  <div class="content" bind:this={inside}>
    {#if song && step === 'form'}
      <p>A harmony for {sourceName}, {range ? barText([bars.fromBar, bars.toBar]) : 'the whole song: nothing is selected'}. An experiment.</p>
      <div class="row">
        <Named label="Interval">
          {#snippet children(id)}<ChoiceBar labelledby={id} options={PRESETS} bind:value={preset} />{/snippet}
        </Named>
        <Named label="Direction">
          {#snippet children(id)}
            <ChoiceBar
              labelledby={id}
              options={[
                { value: 'above', label: 'Above' },
                { value: 'below', label: 'Below' },
              ]}
              bind:value={direction}
            />
          {/snippet}
        </Named>
      </div>
      {#if preset === 'custom'}
        <div class="line">
          <Named label="Semitones"><NumberField label="Semitones" value={semitones} min={1} max={24} steps width={116} onchange={(n) => (semitones = n)} /></Named>
          <p>The same distance all the way, whatever the key.</p>
        </div>
      {:else}
        <p>Twin guitars mostly play a 3rd above, major or minor as the key has it.</p>
      {/if}

      <div>
        <Select label="Put it on" bind:value={target} options={[{ value: 'new', label: 'A new track' }, ...targets.map((t) => ({ value: t.id, label: t.name }))]} />
        {#if busyBars.length}<p class="warn" role="alert">{targetName} already has notes in {barText(busyBars)}.</p>{/if}
      </div>

      <fieldset>
        <legend>{sections.length > 1 ? 'Key of each part' : 'Key'}</legend>
        <div class="keys" class:one={sections.length < 2}>
          {#each sections as k (k.sectionId)}
            <label>
              {#if sections.length > 1}<span class="part">{k.sectionName}</span>{/if}
              <input type="text" autocomplete="off" bind:value={keyText[k.sectionId]} placeholder="Am, F#, E dorian" aria-label="Key of {k.sectionName}" />
              <span class="how">{how(k)}</span>
            </label>
          {:else}
            <p>No notes to read a key from.</p>
          {/each}
        </div>
        {#if hasKeyProblem}<p class="warn" role="alert">Type a key, or put the one that was there back.</p>{/if}
      </fieldset>

      {#if chords.length}
        <details>
          <summary>Chords, {chords.filter((c) => c.symbol).length} found</summary>
          <div class="chords">
            {#each chords as c, i (i)}
              <label>
                <span class="how">bar {c.bar + 1}</span>
                <input
                  type="text"
                  autocomplete="off"
                  value={chordText[i] ?? c.symbol ?? ''}
                  oninput={(e) => (chordText[i] = e.currentTarget.value)}
                  class:guess={c.source === 'inferred'}
                  aria-label="Chord in bar {c.bar + 1}"
                  maxlength="24"
                />
              </label>
            {/each}
          </div>
          <p>Grey chords are guesses. Correct those that are wrong: the harmony keeps clear of them.</p>
        </details>
      {/if}

      <div class="checks">
        <label><input type="checkbox" bind:checked={chordAware} /><span><strong>Follow the chords</strong><span class="how">A note that clashes moves to a note of the chord.</span></span></label>
        <label><input type="checkbox" bind:checked={keepPedalTones} /><span><strong>Keep pedal tones</strong><span class="how">A low note the riff keeps coming back to stays as it is.</span></span></label>
      </div>
    {:else if song && step === 'save'}
      <p>You changed them. Saved, they stay with the song, and Claude reads them too. Otherwise they are for this harmony only.</p>
    {/if}
  </div>
  {#snippet buttons()}
    {#if step === 'form'}
      <Button data-moves kind="plain" onclick={() => (app.harmonizeOpen = false)}>Cancel</Button>
      <Button
        disabled={busy || hasKeyProblem}
        title="Write the harmony with the app's own rules, then copy a prompt that asks Claude to refine it"
        onclick={() => void go(false, true).catch(() => {})}>Refine with Claude</Button
      >
      {#if busyBars.length}
        <Button disabled={busy || hasKeyProblem} onclick={() => void go(true, false)}>New track instead</Button>
        <Button kind="main" disabled={busy || hasKeyProblem} onclick={() => void go(false, false)}>Overwrite</Button>
      {:else}
        <Button kind="main" disabled={busy || hasKeyProblem} onclick={() => void go(false, false)}>Harmonize</Button>
      {/if}
    {:else}
      <Button data-moves kind="plain" onclick={() => (step = 'form')}>Back</Button>
      <Button disabled={busy} onclick={() => void go(pending!.newTrack, pending!.refine, false)}>This harmony only</Button>
      <Button kind="main" disabled={busy} onclick={() => void go(pending!.newTrack, pending!.refine, true)}>Save in the song</Button>
    {/if}
  {/snippet}
</Window>

<style>
  .content {
    display: grid;
    gap: 14px;
  }
  p {
    margin: 0;
    color: var(--dim);
    font-size: 13.5px;
  }
  .how {
    color: var(--dim);
    font-size: 12.5px;
  }
  .warn {
    margin-top: 6px;
    color: var(--ink);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 14px 16px;
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 6px 14px;
  }
  .line p {
    line-height: 36px;
  }
  fieldset {
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    padding: 0 0 4px;
    font-weight: 600;
  }
  .keys {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(236px, 1fr));
    gap: 6px 18px;
  }
  .keys label {
    display: grid;
    grid-template-columns: 72px minmax(64px, 1fr) 84px;
    align-items: center;
    gap: 8px;
    line-height: 1.2;
  }
  .one label {
    grid-template-columns: minmax(110px, 1fr) minmax(90px, 1fr);
  }
  .part {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .keys input,
  .chords input {
    width: 100%;
    height: 36px;
    padding: 0 11px;
  }
  summary {
    font-weight: 600;
  }
  .chords {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(74px, 1fr));
    gap: 6px 8px;
    max-height: 126px;
    margin: 6px -4px 8px;
    padding: 0 4px 4px;
    overflow: auto;
  }
  .chords label {
    display: grid;
    gap: 2px;
  }
  .chords input.guess {
    color: var(--dim);
  }
  .checks {
    display: grid;
    gap: 8px;
  }
  .checks label {
    display: flex;
    align-items: start;
    gap: 10px;
  }
  .checks input {
    flex: none;
    margin-top: 2px;
  }
  .checks label > span {
    display: grid;
  }
  .checks strong {
    font-weight: 500;
  }
  @media (pointer: coarse) {
    .keys input,
    .chords input {
      height: 44px;
    }
  }
</style>
