<script lang="ts">
  import { BASS_TUNINGS, bassPresetFor, bassPresetNames, GUITAR_TUNINGS, LIMITS, STRING_COUNTS, firstAscendingString, parsePitch, type Track } from '@fretline/song-core';
  import type { App } from '../app.svelte.ts';

  let { app }: { app: App } = $props();
  let dialog: HTMLDialogElement;
  let keep = $state<'pitches' | 'frets'>('pitches');

  $effect(() => {
    if (app.trackSetupOpen && !dialog.open) dialog.showModal();
    if (!app.trackSetupOpen && dialog.open) dialog.close();
  });

  const song = $derived(app.editSong);
  const editing = $derived(song?.tracks[app.editTrack]?.id);
  const fretted = (t: Track) => t.kind === 'guitar' || t.kind === 'bass';
  const bassCount = (t: Track): 4 | 5 => ((t.tuning?.length ?? 4) >= 5 ? 5 : 4);
  const presets = (t: Track) =>
    t.kind === 'bass'
      ? bassPresetNames(bassCount(t)).map((n) => [n, BASS_TUNINGS[n]!] as [string, string[]])
      : Object.entries(GUITAR_TUNINGS);
  function bassStrings(t: Track, n: 4 | 5) {
    if (n !== bassCount(t)) retune(t, bassPresetFor(t.tuningName, n), BASS_TUNINGS);
  }
  const presetOf = (t: Track) => presets(t).find(([, p]) => p.join() === t.tuning?.join())?.[0] ?? '';

  function rename(t: Track, el: HTMLInputElement) {
    const v = el.value.trim();
    if (!v) el.value = t.name;
    else if (v !== t.name) app.runEdit({ kind: 'trackProps', trackId: t.id, props: { name: v } });
  }
  function capo(t: Track, el: HTMLInputElement) {
    const n = Number(el.value || 0);
    if (!Number.isInteger(n) || n < 0 || n > 12) {
      el.value = String(t.capo ?? 0);
      return;
    }
    if (n !== (t.capo ?? 0)) app.runEdit({ kind: 'trackProps', trackId: t.id, props: { capo: n } });
  }
  // Custom tuning: one pitch per string, highest first, applied with the keep-pitches/keep-frets choice below.
  let custom = $state<{ id: string; pitches: string[]; name: string } | null>(null);
  const CUSTOM = '__custom';
  const customError = $derived.by(() => {
    if (!custom) return '';
    const bad = custom.pitches.findIndex((p) => parsePitch(p.trim()) === null);
    if (bad >= 0) return `String ${bad + 1}: write a pitch like E2 or F#3.`;
    const up = firstAscendingString(custom.pitches.map((p) => parsePitch(p.trim())!));
    return up ? `String ${up} is higher than string ${up - 1}; list strings from the highest down.` : '';
  });
  function openCustom(t: Track) {
    custom = { id: t.id, pitches: [...(t.tuning ?? [])], name: t.tuningName ?? '' };
  }
  function addString(t: Track, delta: 1 | -1) {
    if (!custom) return;
    const { min, max } = STRING_COUNTS[t.kind as 'guitar' | 'bass'];
    const n = custom.pitches.length + delta;
    if (n < min || n > max) return;
    custom.pitches = delta > 0 ? [...custom.pitches, custom.pitches.at(-1) ?? 'E2'] : custom.pitches.slice(0, -1);
  }
  function applyCustom(t: Track) {
    if (!custom || customError) return;
    const tuning = custom.pitches.map((p) => p.trim());
    app.runEdit({ kind: 'retune', trackId: t.id, tuning, keep, name: custom.name.trim() || undefined });
    custom = null;
  }
  function onTuning(t: Track, el: HTMLSelectElement) {
    if (el.value === CUSTOM) {
      openCustom(t);
      el.value = presetOf(t);
    } else retune(t, el.value);
  }
  function retune(t: Track, name: string, from?: Record<string, string[]>) {
    const tuning = from ? from[name] : presets(t).find(([n]) => n === name)?.[1];
    if (tuning) app.runEdit({ kind: 'retune', trackId: t.id, tuning, keep, name });
  }
</script>

<dialog bind:this={dialog} aria-labelledby="tracks-title" oncancel={() => (app.trackSetupOpen = false)}>
  <h2 id="tracks-title">Track setup</h2>
  <p class="sub">Changes apply right away; Ctrl+Z in the editor undoes them.</p>
  {#if song}
    <ul>
      {#each song.tracks as t, i (t.id)}
        <li>
          <span class="dot" class:on={t.id === editing} title={t.id === editing ? 'The track you are editing' : undefined}></span>
          <input class="name" maxlength="40" aria-label="Track {i + 1} name" value={t.name} onchange={(e) => rename(t, e.currentTarget)} />
          <span class="kind">{t.kind}</span>
          {#if t.kind === 'bass'}
            <span class="count" role="group" aria-label="{t.name} strings">
              <button type="button" aria-pressed={bassCount(t) === 4} onclick={() => bassStrings(t, 4)}>4</button>
              <button type="button" aria-pressed={bassCount(t) === 5} onclick={() => bassStrings(t, 5)}>5</button>
            </span>
          {:else}
            <span></span>
          {/if}
          {#if fretted(t)}
            <select aria-label="{t.name} tuning" value={presetOf(t)} onchange={(e) => onTuning(t, e.currentTarget)}>
              {#if !presetOf(t)}
                <option value="">{t.tuningName ?? t.tuning?.join(' ')}</option>
              {/if}
              {#each presets(t) as [name] (name)}
                <option value={name}>{name}</option>
              {/each}
              <option value={CUSTOM}>Custom…</option>
            </select>
            <label class="capo">
              Capo
              <input type="number" min="0" max="12" aria-label="{t.name} capo" value={t.capo ?? 0} onchange={(e) => capo(t, e.currentTarget)} />
            </label>
          {:else}
            <span></span><span></span>
          {/if}
          <button
            aria-label="Remove {t.name}"
            title={t.id === editing ? 'You are editing this track: pick another one from the Edit menu to remove it' : 'Remove this track and its notes'}
            disabled={t.id === editing || song.tracks.length === 1}
            onclick={() => app.runEdit({ kind: 'removeTrack', trackId: t.id })}>Remove</button
          >
          {#if custom?.id === t.id}
            <div class="custom">
              <div class="strings" role="group" aria-label="{t.name} custom tuning">
                {#each custom.pitches as _p, k (k)}
                  <label>
                    {k + 1}
                    <input aria-label="{t.name} string {k + 1}" maxlength="4" bind:value={custom.pitches[k]} />
                  </label>
                {/each}
                <button type="button" aria-label="Add string" title="Add a string" onclick={() => addString(t, 1)}>+</button>
                <button type="button" aria-label="Remove string" title="Remove the lowest string" onclick={() => addString(t, -1)}>−</button>
              </div>
              <label class="tname">
                Name (optional)
                <input maxlength="40" aria-label="{t.name} tuning name" bind:value={custom.name} />
              </label>
              <p class="err" role="status">{customError}</p>
              <div class="row">
                <button type="button" disabled={!!customError} onclick={() => applyCustom(t)}>Apply tuning</button>
                <button type="button" onclick={() => (custom = null)}>Cancel</button>
              </div>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
    <fieldset>
      <legend>When the tuning changes</legend>
      <label><input type="radio" bind:group={keep} value="pitches" /> Keep the pitches (frets move)</label>
      <label><input type="radio" bind:group={keep} value="frets" /> Keep the frets (the tab stays, the sound changes)</label>
    </fieldset>
  {/if}
  <div class="actions">
    <button disabled={(song?.tracks.length ?? 0) >= LIMITS.maxTracks} onclick={() => app.runEdit({ kind: 'addTrack', trackKind: 'guitar' })}>Add guitar</button>
    <button disabled={(song?.tracks.length ?? 0) >= LIMITS.maxTracks} onclick={() => app.runEdit({ kind: 'addTrack', trackKind: 'bass' })}>Add bass</button>
    <button disabled={(song?.tracks.length ?? 0) >= LIMITS.maxTracks} onclick={() => app.runEdit({ kind: 'addTrack', trackKind: 'drums' })}>Add drums</button>
    <button disabled={(song?.tracks.length ?? 0) >= LIMITS.maxTracks} onclick={() => app.runEdit({ kind: 'addTrack', trackKind: 'keys' })}>Add keys</button>
    <span class="spacer"></span>
    <button onclick={() => (app.trackSetupOpen = false)}>Done</button>
  </div>
</dialog>

<style>
  /* Inside the card, not across its edge. */
  legend {
    float: left;
    padding: 0;
  }
  dialog {
    width: min(640px, 94vw);
    max-height: min(600px, 90vh);
    padding: 20px 24px;
    border: 1px solid var(--line);
    border-radius: 12px;
    background: var(--page);
    color: var(--ink);
  }
  dialog::backdrop {
    background: var(--scrim);
  }
  h2 {
    margin: 0 0 4px;
    font-size: 17px;
  }
  .sub {
    margin: 0;
    color: var(--dim);
    font-size: 13px;
  }
  ul {
    list-style: none;
    margin: 14px 0 0;
    padding: 0;
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    justify-self: center;
  }
  .dot.on {
    background: var(--ink);
  }
  li {
    display: grid;
    grid-template-columns: 1.5em 1fr 4em 5em 11em 6.5em 5.5em;
    align-items: center;
    gap: 8px;
    padding: 6px 0;
    border-top: 1px solid var(--line);
  }
  .name {
    min-width: 0;
  }
  .custom {
    grid-column: 1 / -1;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 6px 0 2px 1.5em;
  }
  .strings {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 6px;
  }
  .strings label,
  .tname {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 12px;
    color: var(--dim);
  }
  .strings input {
    width: 3.6em;
  }
  .err {
    margin: 0;
    min-height: 1.2em;
    font-size: 12px;
    color: var(--danger);
  }
  .row {
    display: flex;
    gap: 8px;
  }
  .count {
    display: flex;
    gap: 2px;
  }
  .count button[aria-pressed='true'] {
    background: var(--ink);
    color: var(--on-ink);
  }
  .kind {
    color: var(--dim);
    font-size: 13px;
  }
  .capo {
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: 13px;
    color: var(--dim);
  }
  .capo input {
    width: 3.5em;
  }
  fieldset {
    margin: 12px 0 0;
    padding: 8px 12px;
    font-size: 13px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    border: 0;
    border-radius: 12px;
    background: var(--key);
  }
  .actions {
    margin-top: 14px;
    display: flex;
    gap: 8px;
  }
  .spacer {
    flex: 1;
  }
</style>
