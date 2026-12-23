<script lang="ts">
  /**
   * The Tracks view's inspector for one recorded take (docs/27 M2): which take plays, name, offset,
   * Auto-align, Transcribe to tab, export and delete. What the Record panel's take rows did.
   */
  import type { App } from '../app.svelte.ts';
  import type { RecordSession } from '../recording/session.svelte.ts';
  import { OFFSET_RANGE, type Take } from '../recording/takes.ts';
  import DeleteTake from './DeleteTake.svelte';

  let {
    app,
    rec,
    index,
    take,
    canUndo,
    onUndo,
    onChange,
    onChoose,
  }: {
    app: App;
    rec: RecordSession;
    index: number;
    take: Take;
    canUndo: boolean;
    onUndo: () => void;
    onChange: (key: 'offsetMs' | 'name') => void;
    onChoose: (id: string | null) => void;
  } = $props();

  const SENSITIVITY_LABELS = [
    ['strict', 'Strict', 'Fewest wrong notes; misses some quiet ones'],
    ['normal', 'Normal', 'Filters overtones, noise and ringing notes picked up again'],
    ['loose', 'Loose', 'Keeps more notes, including more wrong ones; for chord-heavy takes'],
  ] as const;

  const busy = $derived(rec.status !== 'idle');
  const playing = $derived(rec.activeOf(index)?.id === take.id);
  const track = $derived(app.mixer[index]);
  const isDrums = $derived(!!track?.isPercussion);
  const fmt = (ms: number) => `${ms > 0 ? '+' : ''}${ms.toFixed(ms % 1 ? 1 : 0)} ms`;
  const dur = (ms: number) => {
    const s = Math.round(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };

  function setOffset(ms: number) {
    const v = Math.min(OFFSET_RANGE[1], Math.max(OFFSET_RANGE[0], ms));
    if (v === take.offsetMs) return;
    onChange('offsetMs');
    void rec.nudge(index, take.id, v);
  }
  function rename(name: string) {
    if (!name.trim() || name === take.name) return;
    onChange('name');
    void rec.rename(index, take.id, name);
  }

  // docs/27 M5: a take becomes a free backing clip (e.g. to keep it while recording the track again).
  let copying = $state(false);
  async function toClips() {
    const b = app.backing;
    if (!b || copying) return;
    copying = true;
    try {
      const wav = await rec.takeWav(take.id);
      if (!wav) return app.notify(`${take.name}'s audio isn't here, so it can't be copied.`);
      const at = take.startMs + take.offsetMs;
      const name = `${take.name}.wav`;
      // Back to the synth first: the import selects the new clip, which closes this inspector.
      if (playing) onChoose(null);
      await b.importSource({ file: new Blob([wav.slice().buffer], { type: 'audio/wav' }), name }, at);
    } finally {
      copying = false;
    }
  }
</script>

<div class="panels take-inspector" aria-label="Take {take.name}">
  <div class="panel">
    <h3>
      Take · <input class="take-name" type="text" value={take.name} aria-label="Take name" disabled={busy} onchange={(e) => rename(e.currentTarget.value)} />
      <span class="dim">{track?.name}</span>
    </h3>
    <p class="small dim">
      {dur(take.durationMs)}{take.device ? ` · ${take.device}` : ''}{take.punch ? ` · punch-in bars ${take.punch.from + 1}–${take.punch.to + 1}` : ''}{take.by ? ` · recorded by ${take.by}` : ''}
    </p>
    <div class="row">
      {#if playing}
        <button class="on" disabled={busy} onclick={() => onChoose(null)} title="Play the synth (the tab) instead">Plays instead of the synth</button>
      {:else}
        <button disabled={busy} onclick={() => onChoose(take.id)} title="Play this take instead of the synth">Play this take</button>
      {/if}
      <button disabled={busy || !!rec.exporting} onclick={() => void rec.exportTake(index, take)} title="Export this take as a WAV file, lined up with the song">Export</button>
      {#if app.backing?.available}
        <button
          disabled={busy || copying}
          title="Add this take to the backing clips, where it plays at the same place. If it was playing, the track goes back to the synth so it doesn't play twice."
          onclick={() => void toClips()}>{copying ? 'Copying…' : 'Copy to clips'}</button
        >
      {/if}
      {#key take.id}
        <DeleteTake
          name={take.name}
          everyone={rec.deletesForEveryone(take)}
          disabled={busy}
          onDelete={() => void rec.remove(index, take.id)}
        />
      {/key}
    </div>
    {#if app.speed !== 1 && playing}
      <p class="small dim">Takes play at 100 % speed only. At {Math.round(app.speed * 100)} % you hear the synth part.</p>
    {/if}
    {#if take.overruns}<p class="small bad">{take.overruns} samples were lost while recording; timing after the gap is off.</p>{/if}
  </div>

  <div class="panel">
    <h3>Timing</h3>
    <div class="row">
      <label for="take-offset">Offset</label>
      <button class="nudge" disabled={take.offsetMs <= OFFSET_RANGE[0]} onclick={(e) => setOffset(take.offsetMs - (e.shiftKey ? 5 : 1))} title="Earlier by 1 ms (Shift: 5 ms)" aria-label="Earlier"
        >−</button
      >
      <input
        id="take-offset"
        type="range"
        min={OFFSET_RANGE[0]}
        max={OFFSET_RANGE[1]}
        step={0.5}
        value={take.offsetMs}
        aria-valuetext={fmt(take.offsetMs)}
        oninput={(e) => setOffset(Number(e.currentTarget.value))}
      />
      <button class="nudge" disabled={take.offsetMs >= OFFSET_RANGE[1]} onclick={(e) => setOffset(take.offsetMs + (e.shiftKey ? 5 : 1))} title="Later by 1 ms (Shift: 5 ms)" aria-label="Later"
        >+</button
      >
      <span class="mono">{fmt(take.offsetMs)}</span>
    </div>
    <div class="row">
      <button
        disabled={!!rec.alignBlocker}
        onclick={() => void rec.autoAlign(index, take.id)}
        title={rec.alignBlocker ?? 'Find the notes in this take and move its offset so they sit on the tab’s grid. The audio is not changed.'}
        >{rec.aligning === take.id ? 'Aligning…' : 'Auto-align'}</button
      >
      {#if take.offsetMs !== rec.defaultOffset}
        <button class="ghost" onclick={() => rec.useOffsetAsDefault(take)} title="New takes on this input start with this offset">Use for new takes</button>
      {/if}
      {#if rec.alignUndo?.id === take.id && rec.status === 'idle'}
        <button class="ghost" onclick={() => void rec.undoAlign()}>Undo Auto-align</button>
      {:else}
        <button class="ghost" disabled={!canUndo} onclick={onUndo} title="Undo the last take change made here (Ctrl+Z)">Undo</button>
      {/if}
    </div>
  </div>

  {#if rec.transcribeEnabled && !isDrums}
    <div class="panel">
      <h3>To tab <span class="dim">(Experimental)</span></h3>
      {#if rec.transcription?.takeId === take.id}
        {@const tr = rec.transcription}
        {@const sens = app.settings.recording.transcribeSensitivity}
        <div class="row" role="group" aria-label="Sensitivity">
          {#each SENSITIVITY_LABELS as [v, l, tip] (v)}
            <button class="nudge" class:on={sens === v} aria-pressed={sens === v} title={tip} onclick={() => rec.setTranscribeOptions({ sensitivity: v })}
              >{l} <span class="dim">{tr.counts[v]}</span></button
            >
          {/each}
        </div>
        {#if rec.hasGuide(tr.index)}
          <label class="small"
            ><input type="checkbox" checked={app.settings.recording.transcribeGuide} onchange={(e) => rec.setTranscribeOptions({ guide: e.currentTarget.checked })} /> Use the tab as a
            guide</label
          >
        {/if}
        {#if tr.shift}
          {@const n = Math.abs(tr.shift)}
          <label class="small"
            ><input type="checkbox" checked={tr.useShift} onchange={(e) => rec.setTranscribeOptions({ useShift: e.currentTarget.checked })} />
            Sounds {n} semitone{n === 1 ? '' : 's'} {tr.shift < 0 ? 'lower' : 'higher'} than the tab: transcribe for that tuning</label
          >
        {/if}
        <div class="row">
          <span class="small dim">{tr.counts[sens]} notes</span>
          <button class="ghost" onclick={() => rec.cancelTranscription()}>Cancel</button>
          <button disabled={!tr.counts[sens]} onclick={() => void rec.createTranscription()}>Create draft</button>
        </div>
      {:else}
        <button
          disabled={!!rec.transcribeBlocker}
          onclick={() => void rec.transcribe(index, take.id)}
          title={rec.transcribeBlocker ?? 'Make a new song with a rough draft tab of what you played in this take.'}
          >{rec.transcribing === take.id ? 'Transcribing…' : 'Transcribe to tab'}</button
        >
      {/if}
    </div>
  {/if}
</div>

<style>
  .panels {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  }
  .panel {
    padding: 10px 14px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  h3 {
    margin: 0;
    font-size: 13px;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .take-name {
    width: 140px;
  }
  .nudge {
    padding: 2px 8px;
    font-size: 12px;
  }
  input[type='range'] {
    width: 140px;
  }
  .small {
    font-size: 12px;
    margin: 0;
  }
  .dim {
    color: var(--text-dim);
    font-weight: 400;
  }
  .bad {
    color: var(--danger);
  }
  .danger {
    color: var(--danger);
  }
  .mono {
    font-family: var(--mono);
    font-size: 12px;
  }
</style>
