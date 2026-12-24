<script lang="ts">
  import { DYNAMICS, type BeatProps } from '@fretline/song-core';
  import type { App } from '../app.svelte.ts';
  import CaretLeft from '../ui/icons/CaretLeft.svelte';
  import CaretRight from '../ui/icons/CaretRight.svelte';

  let { app }: { app: App } = $props();
  const info = $derived(app.editInfo);
  const rest = $derived(!!info?.rest);

  const set = (props: BeatProps) => app.runEdit({ kind: 'beatProps', props });
  // Buttons must not take focus: the editor's keys go through the window keydown handler.
  const keep = (e: MouseEvent) => e.preventDefault();
  /** Text fields commit on Enter or when they lose focus; Enter also hands the keys back to the editor. */
  function commitText(key: 'chord' | 'text', el: HTMLInputElement) {
    const v = el.value.trim();
    if (v !== (info?.[key] ?? '')) set({ [key]: v || undefined });
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      (e.currentTarget as HTMLInputElement).blur();
    }
  }

  const PICKS = [
    { v: undefined, label: '–', name: 'No pick direction' },
    { v: 'down', label: '⊓', name: 'Downstroke' },
    { v: 'up', label: 'V', name: 'Upstroke' },
  ] as const;
  const TREMOLOS = [undefined, 8, 16, 32] as const;
  const DENOMINATORS = [2, 4, 8, 16] as const;

  function commitTempo(el: HTMLInputElement) {
    const v = el.value.trim();
    const bpm = v === '' ? null : Number(v);
    if (bpm === (info?.tempoChange ?? null)) return;
    if (bpm !== null && !Number.isFinite(bpm)) {
      el.value = String(info?.tempoChange ?? '');
      return;
    }
    app.runEdit({ kind: 'barTempo', bpm });
  }
  function commitMeter(n: number, d: number) {
    if (!info || !Number.isInteger(n) || n < 1 || n > 32) return;
    if (n === info.timeSignature[0] && d === info.timeSignature[1]) return;
    app.runEdit({ kind: 'timeSignature', ts: [n, d] });
  }
  function commitSectionName(el: HTMLInputElement) {
    const v = el.value.trim();
    if (!v) el.value = info?.section ?? '';
    else if (v !== info?.section) app.runEdit({ kind: 'renameSection', name: v });
  }
  function commitRepeat(el: HTMLInputElement) {
    const n = Number(el.value);
    if (!Number.isInteger(n) || n < 1 || n > 16) {
      el.value = String(info?.sectionRepeat ?? 1);
      return;
    }
    if (n !== info?.sectionRepeat) app.runEdit({ kind: 'sectionRepeat', times: n });
  }
  function commitMarker(el: HTMLInputElement) {
    const v = el.value.trim();
    if (v !== (info?.marker ?? '')) app.runEdit({ kind: 'barMarker', text: v || null });
  }
</script>

{#if info}
  <div class="inspector" role="group" aria-label="Beat properties">
    <label>
      Chord
      <input
        class="chord"
        maxlength="24"
        placeholder="Em7"
        value={info.chord ?? ''}
        onchange={(e) => commitText('chord', e.currentTarget)}
        onkeydown={onKey}
      />
    </label>
    {#if !info.drums && !info.keys}
    <span class="field" role="group" aria-label="Pick direction">
      Pick
      {#each PICKS as p (p.label)}
        <button
          class:on={info.pick === p.v}
          title={p.name}
          aria-label={p.name}
          aria-pressed={info.pick === p.v}
          disabled={rest && p.v !== undefined}
          onmousedown={keep}
          onclick={() => set({ pick: p.v })}>{p.label}</button
        >
      {/each}
    </span>
    <span class="field" role="group" aria-label="Tremolo picking">
      Tremolo
      {#each TREMOLOS as t (t ?? 0)}
        <button
          class:on={info.tremolo === t}
          title={t ? `Tremolo picking in ${t}ths` : 'No tremolo picking'}
          aria-label={t ? `Tremolo ${t}` : 'No tremolo'}
          aria-pressed={info.tremolo === t}
          disabled={rest && t !== undefined}
          onmousedown={keep}
          onclick={() => set({ tremolo: t })}>{t ?? '–'}</button
        >
      {/each}
    </span>
    {/if}
    <label>
      Dynamic
      <select value={info.dynamic ?? ''} onchange={(e) => {
          set({ dynamic: (e.currentTarget.value || undefined) as BeatProps['dynamic'] });
          e.currentTarget.blur();
        }}>
        <option value="">–</option>
        {#each DYNAMICS as d (d)}
          <option value={d}>{d}</option>
        {/each}
      </select>
    </label>
    <label class="grow">
      Text
      <input
        maxlength="200"
        placeholder="Text above the beat"
        value={info.text ?? ''}
        onchange={(e) => commitText('text', e.currentTarget)}
        onkeydown={onKey}
      />
    </label>
    {#if info.shared}
      <span class="shared">{info.shared}</span>
    {/if}
  </div>
  <div class="inspector" role="group" aria-label="Bar properties">
    <span class="title">Bar {info.bar} · {info.section} {info.sectionBar}/{info.sectionBars}</span>
    <label>
      Tempo
      <input
        class="num"
        type="number"
        min="20"
        max="400"
        placeholder={String(info.tempo)}
        title="Tempo change on this bar (empty: keep {info.tempo} BPM)"
        value={info.tempoChange ?? ''}
        onchange={(e) => commitTempo(e.currentTarget)}
        onkeydown={onKey}
      />
    </label>
    <span class="field" role="group" aria-label="Time signature">
      Time
      <input
        class="num"
        type="number"
        min="1"
        max="32"
        aria-label="Beats per bar"
        value={info.timeSignature[0]}
        onchange={(e) => commitMeter(Number(e.currentTarget.value), info.timeSignature[1])}
        onkeydown={onKey}
      />
      /
      <select
        aria-label="Beat unit"
        value={info.timeSignature[1]}
        onchange={(e) => {
          commitMeter(info.timeSignature[0], Number(e.currentTarget.value));
          e.currentTarget.blur();
        }}
      >
        {#each DENOMINATORS as d (d)}
          <option value={d}>{d}</option>
        {/each}
      </select>
    </span>
    <label class="grow">
      Marker
      <input
        maxlength="120"
        placeholder="Marker text"
        value={info.marker ?? ''}
        onchange={(e) => commitMarker(e.currentTarget)}
        onkeydown={onKey}
      />
    </label>
    <span class="field" role="group" aria-label="Bar actions">
      <button title="Insert an empty bar before this one (Ctrl+Insert)" onmousedown={keep} onclick={() => app.runEdit({ kind: 'insertBar', where: 'before' })}
        >Insert before</button
      >
      <button
        title="Insert an empty bar after this one (Ctrl+Shift+Insert)"
        onmousedown={keep}
        onclick={() => app.runEdit({ kind: 'insertBar', where: 'after' })}>Insert after</button
      >
      <button title="Copy this bar after it" onmousedown={keep} onclick={() => app.runEdit({ kind: 'duplicateBar' })}>Duplicate</button>
      <button
        title="Delete this bar (Ctrl+Delete)"
        disabled={info.sectionBars === 1}
        onmousedown={keep}
        onclick={() => app.runEdit({ kind: 'deleteBar' })}>Delete</button
      >
    </span>
  </div>
  <div class="inspector" role="group" aria-label="Section properties">
    <span class="title">Section {info.entry}/{info.entries}</span>
    <label>
      Name
      <input
        maxlength="40"
        aria-label="Section name"
        value={info.section}
        onchange={(e) => commitSectionName(e.currentTarget)}
        onkeydown={onKey}
      />
    </label>
    <label>
      Repeat
      <input
        class="num"
        type="number"
        min="1"
        max="16"
        title="Times the section plays in a row, with repeat signs"
        value={info.sectionRepeat}
        onchange={(e) => commitRepeat(e.currentTarget)}
        onkeydown={onKey}
      />
    </label>
    {#if info.sectionPlays > 1}
      <span class="plays">Plays {info.sectionPlays}× in the song</span>
    {/if}
    <span class="field actions" role="group" aria-label="Section actions">
      <button title="Move this section earlier" aria-label="Move section earlier" disabled={info.entry === 1} onmousedown={keep} onclick={() => app.runEdit({ kind: 'moveSection', dir: -1 })}
        ><CaretLeft size={12} /></button
      >
      <button
        title="Move this section later"
        aria-label="Move section later"
        disabled={info.entry === info.entries}
        onmousedown={keep}
        onclick={() => app.runEdit({ kind: 'moveSection', dir: 1 })}><CaretRight size={12} /></button
      >
      <button title="Add a new 4-bar section after this one" onmousedown={keep} onclick={() => app.runEdit({ kind: 'addSection' })}>Add</button>
      <button title="Play this section again right after (the same bars)" onmousedown={keep} onclick={() => app.runEdit({ kind: 'playSectionAgain' })}
        >Play again</button
      >
      <button title="Copy this section after it, as a new section" onmousedown={keep} onclick={() => app.runEdit({ kind: 'duplicateSection', mode: 'after' })}
        >Duplicate</button
      >
      {#if info.sectionPlays > 1}
        <button
          title="Give this place its own copy, so edits here don't change the other times it plays"
          onmousedown={keep}
          onclick={() => app.runEdit({ kind: 'duplicateSection', mode: 'unique' })}>Make unique</button
        >
      {/if}
      <button
        title={info.sectionPlays > 1 ? 'Take this place out of the song (the section stays where else it plays)' : 'Delete this section'}
        disabled={info.entries === 1}
        onmousedown={keep}
        onclick={() => app.runEdit({ kind: 'removeSection' })}>Remove</button
      >
    </span>
  </div>
{/if}

<style>
  .inspector {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 14px;
    padding: 5px 10px;
    border-bottom: 1px solid var(--line);
    background: var(--frame);
    font-size: 13px;
    color: var(--dim);
  }
  label,
  .field {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .field button {
    min-width: 26px;
    padding: 2px 6px;
  }
  input {
    width: 7em;
  }
  .grow {
    flex: 1 1 12em;
  }
  .grow input {
    flex: 1;
    width: auto;
    min-width: 8em;
  }
  .title {
    color: var(--ink);
    font-variant-numeric: tabular-nums;
  }
  input.num {
    width: 4.5em;
  }
  .plays {
    font-size: 12px;
  }
  .actions {
    margin-left: auto;
  }
  .shared {
    flex-basis: 100%;
    font-size: 12px;
  }
  @media (pointer: coarse) {
    .field button {
      min-width: 44px;
    }
  }
</style>
