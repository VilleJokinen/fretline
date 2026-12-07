<script lang="ts">
  import { DYNAMICS, type BeatProps } from '@fretline/song-core';
  import type { App } from '../app.svelte.ts';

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
{/if}

<style>
  .inspector {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 14px;
    padding: 5px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--surface);
    font-size: 13px;
    color: var(--text-dim);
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
  .shared {
    flex-basis: 100%;
    font-size: 12px;
  }
</style>
