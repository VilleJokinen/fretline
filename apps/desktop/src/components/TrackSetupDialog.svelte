<script lang="ts">
  import { tick } from 'svelte';
  import { BASS_TUNINGS, bassPresetFor, bassPresetNames, GUITAR_TUNINGS, LIMITS, STRING_COUNTS, firstAscendingString, parsePitch, type Track } from '@fretline/song-core';
  import type { App } from '../app.svelte.ts';
  import Button from '../ui/Button.svelte';
  import ChoiceBar from '../ui/ChoiceBar.svelte';
  import Field from '../ui/Field.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import Bass from '../ui/icons/Bass.svelte';
  import Drums from '../ui/icons/Drums.svelte';
  import Guitar from '../ui/icons/Guitar.svelte';
  import PianoKeys from '../ui/icons/PianoKeys.svelte';
  import Trash from '../ui/icons/Trash.svelte';
  import Select from '../ui/Select.svelte';
  import Window from '../ui/Window.svelte';
  import { noteName } from './tuningNames.ts';

  let { app }: { app: App } = $props();
  let list = $state<HTMLElement>();
  let keep = $state<'pitches' | 'frets'>('pitches');

  const KINDS = {
    guitar: { icon: Guitar, name: 'Guitar' },
    bass: { icon: Bass, name: 'Bass' },
    drums: { icon: Drums, name: 'Drums' },
    keys: { icon: PianoKeys, name: 'Keys' },
  } as const;
  const ADD = Object.keys(KINDS) as (keyof typeof KINDS)[];
  const CAPO = Array.from({ length: 13 }, (_, n) => ({ value: String(n), label: n ? `Capo ${n}` : 'No capo' }));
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
  function capo(t: Track, n: number) {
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
  const counts = (t: Track) => STRING_COUNTS[t.kind as 'guitar' | 'bass'];
  function openCustom(t: Track) {
    custom = { id: t.id, pitches: [...(t.tuning ?? [])], name: t.tuningName ?? '' };
  }
  function addString(t: Track, delta: 1 | -1) {
    if (!custom) return;
    const { min, max } = counts(t);
    const n = custom.pitches.length + delta;
    if (n < min || n > max) return;
    custom.pitches = delta > 0 ? [...custom.pitches, custom.pitches.at(-1) ?? 'E2'] : custom.pitches.slice(0, -1);
  }
  /** Back to the list the tuning by hand was chosen from. */
  async function leaveCustom() {
    const id = custom?.id;
    custom = null;
    await tick();
    list?.querySelector<HTMLElement>(`[data-track="${id}"] .tuning select`)?.focus();
  }
  function applyCustom(t: Track) {
    if (!custom || customError) return;
    const tuning = custom.pitches.map((p) => p.trim());
    app.runEdit({ kind: 'retune', trackId: t.id, tuning, keep, name: custom.name.trim() || undefined });
    void leaveCustom();
  }
  function onTuning(t: Track, value: string) {
    if (value === CUSTOM) openCustom(t);
    else if (value) retune(t, value);
  }
  function retune(t: Track, name: string, from?: Record<string, string[]>) {
    const tuning = from ? from[name] : presets(t).find(([n]) => n === name)?.[1];
    if (tuning) app.runEdit({ kind: 'retune', trackId: t.id, tuning, keep, name });
  }
  const full = $derived((song?.tracks.length ?? 0) >= LIMITS.maxTracks);
  /** Why a track can't be removed. */
  const stays = (t: Track) =>
    song?.tracks.length === 1 ? 'A song has at least one track, so this one can’t be removed.' : t.id === editing ? 'You are editing this track. Pick another one in Edit to remove it.' : '';

  function close() {
    custom = null;
    app.trackSetupOpen = false;
  }
  // Esc leaves the tuning by hand first.
  function onkeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.defaultPrevented || !custom) return;
    e.preventDefault();
    void leaveCustom();
  }
</script>

<Window title="Tracks and tuning" open={app.trackSetupOpen} width={720} onclose={close} {onkeydown}>
  <p>Changes apply right away. Ctrl+Z in Edit undoes them.</p>
  {#if song}
    <ul bind:this={list}>
      {#each song.tracks as t, i (t.id)}
        {@const Kind = KINDS[t.kind].icon}
        {@const why = stays(t)}
        <li class="card" data-track={t.id}>
          <div class="line">
            <span class="kind"><Kind size={22} /><span class="sr-only">{KINDS[t.kind].name}</span></span>
            <div class="name"><Field aria-label="Track {i + 1} name" maxlength={40} value={t.name} onchange={(e) => rename(t, e.currentTarget)} /></div>
            {#if t.kind === 'bass'}
              <ChoiceBar
                label="{t.name} strings"
                options={[
                  { value: 4, label: '4', title: '4 strings' },
                  { value: 5, label: '5', title: '5 strings' },
                ]}
                bind:value={() => bassCount(t), (n) => bassStrings(t, n)}
              />
            {/if}
            {#if fretted(t)}
              <div class="tuning">
                <Select aria-label="{t.name} tuning" bind:value={() => (custom?.id === t.id ? CUSTOM : presetOf(t)), (v) => onTuning(t, v)}>
                  {#if !presetOf(t)}<option value="">{t.tuningName ?? t.tuning?.map(noteName).reverse().join(' ')}</option>{/if}
                  {#each presets(t) as [name] (name)}<option value={name}>{name}</option>{/each}
                  <option value={CUSTOM}>Another tuning</option>
                </Select>
              </div>
              <div class="capo">
                <Select aria-label="{t.name} capo" options={CAPO} bind:value={() => String(t.capo ?? 0), (v) => capo(t, Number(v))} />
              </div>
            {/if}
            <IconButton
              icon={Trash}
              label="Remove {t.name}"
              disabled={!!why}
              aria-describedby={why ? `why-${t.id}` : undefined}
              onclick={() => app.runEdit({ kind: 'removeTrack', trackId: t.id })}
            />
          </div>
          {#if why}<p class="why" id="why-{t.id}">{why}</p>{/if}
          {#if custom?.id === t.id}
            <form
              class="custom"
              onsubmit={(e) => {
                e.preventDefault();
                applyCustom(t);
              }}
            >
              <div class="strings" role="group" aria-label="{t.name}, tuning by hand">
                {#each custom.pitches as _p, k (k)}
                  <label>
                    {k + 1}
                    <input type="text" aria-label="{t.name} string {k + 1}" maxlength="4" autocomplete="off" bind:value={custom.pitches[k]} />
                  </label>
                {/each}
                <Button disabled={custom.pitches.length >= counts(t).max} onclick={() => addString(t, 1)}>Add a string</Button>
                <Button disabled={custom.pitches.length <= counts(t).min} onclick={() => addString(t, -1)}>Remove the lowest</Button>
              </div>
              <p class:err={customError} role="status">{customError || 'String 1 is the highest.'}</p>
              <div class="apply">
                <div class="name"><Field aria-label="{t.name} tuning name" placeholder="A name for it, if you like" maxlength={40} bind:value={custom.name} /></div>
                <Button data-moves kind="plain" onclick={() => void leaveCustom()}>Cancel</Button>
                <Button type="submit" disabled={!!customError}>Apply tuning</Button>
              </div>
            </form>
          {/if}
        </li>
      {/each}
    </ul>
    <div class="row">
      <strong id="add-track">Add a track</strong>
      <div class="adds" role="group" aria-labelledby="add-track">
        {#each ADD as kind (kind)}
          <Button icon={KINDS[kind].icon} aria-label="Add {kind}" disabled={full} onclick={() => app.runEdit({ kind: 'addTrack', trackKind: kind })}>{KINDS[kind].name}</Button>
        {/each}
      </div>
      {#if full}<p>A song has {LIMITS.maxTracks} tracks at most.</p>{/if}
    </div>
    {#if song.tracks.some(fretted)}
      <div class="row">
        <strong id="keep-what">When a tuning changes</strong>
        <ChoiceBar
          labelledby="keep-what"
          options={[
            { value: 'pitches', label: 'Keep the notes' },
            { value: 'frets', label: 'Keep the frets' },
          ]}
          bind:value={keep}
        />
        <p role="status">{keep === 'pitches' ? 'It sounds the same, and the frets move.' : 'The tab stays, and it sounds different.'}</p>
      </div>
    {/if}
  {/if}
  {#snippet buttons()}<Button data-moves kind="main" onclick={close}>Done</Button>{/snippet}
</Window>

<style>
  p {
    margin: 0;
    color: var(--dim);
    font-size: 13.5px;
  }
  ul {
    display: grid;
    gap: 6px;
    margin: 14px 0 0;
    padding: 0;
    list-style: none;
  }
  .card {
    padding: 10px 8px 10px 14px;
    border-radius: 14px;
    background: var(--key);
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .kind {
    display: grid;
    flex: none;
    width: 26px;
  }
  .name {
    flex: 1 1 130px;
    min-width: 0;
  }
  .tuning {
    flex: 0 1 178px;
    min-width: 130px;
  }
  .capo {
    flex: 0 0 104px;
  }
  .why,
  .custom {
    margin: 4px 6px 0 34px;
  }
  .why {
    font-size: 12.5px;
  }
  .custom {
    display: grid;
    gap: 8px;
    margin-top: 10px;
  }
  .strings,
  .apply {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 6px;
  }
  .strings label {
    display: grid;
    gap: 2px;
    color: var(--dim);
    font-size: 12.5px;
    text-align: center;
  }
  .strings input {
    width: 46px;
    height: 36px;
    padding: 0 4px;
    text-align: center;
  }
  .err {
    color: var(--danger);
  }
  /* A quiet button would not show on the card's own shade. */
  .custom :global(button.part:not(.ghost)) {
    background: var(--key2);
  }
  .card :global(.segmented) {
    background: var(--frame);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
    margin-top: 16px;
  }
  .row strong {
    width: 164px;
    font-weight: 600;
  }
  .adds {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  @media (pointer: coarse) {
    .strings input {
      height: 44px;
    }
  }
</style>
