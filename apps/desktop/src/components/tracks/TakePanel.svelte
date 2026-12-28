<!-- The selected take in the side panel: whether it plays, its timing, and what can be made of it. Its name is in the panel's head. -->
<script lang="ts">
  import { tick } from 'svelte';
  import { OFFSET_RANGE, type Take } from '../../recording/takes.ts';
  import { takeLength, takeWhen } from '../../recording/takeText.ts';
  import type { RecordSession } from '../../recording/session.svelte.ts';
  import { focusIfLost, sidePanel } from '../../platform/focus.ts';
  import Button from '../../ui/Button.svelte';
  import ChoiceBar from '../../ui/ChoiceBar.svelte';
  import IconButton from '../../ui/IconButton.svelte';
  import AlignLeft from '../../ui/icons/AlignLeft.svelte';
  import Copy from '../../ui/icons/Copy.svelte';
  import Export from '../../ui/icons/Export.svelte';
  import Minus from '../../ui/icons/Minus.svelte';
  import MusicNotesPlus from '../../ui/icons/MusicNotesPlus.svelte';
  import Plus from '../../ui/icons/Plus.svelte';
  import Trash from '../../ui/icons/Trash.svelte';
  import Switch from '../../ui/Switch.svelte';
  import DeleteTake from '../DeleteTake.svelte';
  import { signed, typedNumber } from './number.ts';
  import OwnField from './OwnField.svelte';
  import PanelButton from './PanelButton.svelte';
  import type { TracksView } from './tracks.svelte.ts';

  let { view, rec, index, take }: { view: TracksView; rec: RecordSession; index: number; take: Take } = $props();
  const app = $derived(view.app);
  const busy = $derived(view.recBusy);
  const playing = $derived(rec.activeOf(index)?.id === take.id);
  const track = $derived(app.mixer[index]);
  const facts = $derived(
    [
      track?.name,
      takeWhen(take),
      takeLength(take.durationMs),
      take.punch && `bars ${take.punch.from + 1}–${take.punch.to + 1} replaced`,
      take.device,
      take.by && `recorded by ${take.by === app.shared.myId ? 'you' : app.shared.who(take.by).name}`,
    ]
      .filter(Boolean)
      .join(', '),
  );
  const nudge = (by: 1 | -1, e: MouseEvent | KeyboardEvent) => view.setTakeOffset(take.id, take.offsetMs + by * (e.shiftKey ? 5 : 1));

  const SENSITIVITY = [
    ['strict', 'Strict', 'Fewest wrong notes; misses some quiet ones'],
    ['normal', 'Normal', 'Filters overtones, noise and ringing notes picked up again'],
    ['loose', 'Loose', 'Keeps more notes, including more wrong ones; for chord-heavy takes'],
  ] as const;
  const preview = $derived(rec.transcription?.takeId === take.id ? rec.transcription : null);
  const chosen = $derived(app.settings.recording.transcribeSensitivity);

  // docs/27 M5: a take becomes a free backing clip (e.g. to keep it while recording the track again).
  let copying = $state(false);
  async function toClips() {
    if (copying) return;
    copying = true;
    try {
      const { id, name } = take;
      const at = take.startMs + take.offsetMs;
      const wav = await rec.takeWav(id);
      if (!wav) return app.notify(`${name}'s audio isn't here, so it can't be copied.`);
      // Back to the synth first: the import selects the new clip.
      if (rec.activeOf(index)?.id === id) view.chooseTake(index, null);
      await view.backing.importSource({ file: new Blob([wav.slice().buffer], { type: 'audio/wav' }), name: `${name}.wav` }, at);
    } finally {
      copying = false;
    }
  }

  function remove() {
    void rec.remove(index, take.id).then(tick).then(() => focusIfLost(sidePanel));
  }
</script>

<p class="facts">{facts}</p>
<div class="switch-row">
  <Switch disabled={busy} bind:checked={() => playing, (on) => view.chooseTake(index, on ? take.id : null)}>Play this take</Switch>
</div>
{#if app.speed !== 1 && playing}
  <p class="note">Takes play at 100 % speed only. At {Math.round(app.speed * 100)} % you hear the synth part.</p>
{/if}
{#if take.overruns}<p class="note bad">{take.overruns} samples were lost while recording; timing after the gap is off.</p>{/if}

<div class="timing" role="group" aria-label="Timing">
  <span class="label">Timing</span>
  <IconButton kind="quiet" icon={Minus} label="Earlier" keys="Shift 5 ms" disabled={take.offsetMs <= OFFSET_RANGE[0]} onclick={(e) => nudge(-1, e)} />
  <span class="value">
    <OwnField
      of={take.id}
      value="{signed(take.offsetMs)} ms"
      aria-label="Timing in ms"
      role="spinbutton"
      aria-valuenow={take.offsetMs}
      aria-valuemin={OFFSET_RANGE[0]}
      aria-valuemax={OFFSET_RANGE[1]}
      aria-valuetext="{signed(take.offsetMs)} ms"
      inputmode="text"
      onfocus={(e) => e.currentTarget.select()}
      onstep={nudge}
      write={(id, text) => {
        const ms = typedNumber(text);
        if (!Number.isNaN(ms)) view.setTakeOffset(id, ms);
      }}
    />
  </span>
  <IconButton kind="quiet" icon={Plus} label="Later" keys="Shift 5 ms" disabled={take.offsetMs >= OFFSET_RANGE[1]} onclick={(e) => nudge(1, e)} />
</div>
{#if take.offsetMs !== rec.defaultOffset || rec.alignUndo?.id === take.id || view.canUndoTake}
  <div class="small">
    {#if rec.alignUndo?.id === take.id && !busy}
      <Button kind="plain" size="small" onclick={() => view.undoLineUp(take.id)}>Undo lining up</Button>
    {:else if view.canUndoTake}
      <Button kind="plain" size="small" onclick={view.undoTake}>Undo</Button>
    {/if}
    {#if take.offsetMs !== rec.defaultOffset}
      <Button kind="plain" size="small" onclick={() => rec.useOffsetAsDefault(take)}>Use this timing for new takes</Button>
    {/if}
  </div>
{/if}

<div class="acts">
  <PanelButton
    icon={AlignLeft}
    note="automatic"
    busy={rec.aligning === take.id}
    busyWord="Lining up"
    disabled={!!rec.alignBlocker && rec.aligning !== take.id}
    title={rec.alignBlocker ?? undefined}
    onclick={() => void view.lineUpTake(take.id)}>Line up with the tab</PanelButton
  >
  {#if rec.transcribeEnabled && !track?.isPercussion}
    {@const why = rec.whyNotAsTab(index)}
    {#if preview}
      <div class="draft" role="group" aria-label="Write it as tab">
        <ChoiceBar
          label="Sensitivity"
          value={chosen}
          options={SENSITIVITY.map(([value, word, title]) => ({ value, label: `${word} ${preview.counts[value]}`, title }))}
          onchange={(sensitivity) => rec.setTranscribeOptions({ sensitivity })}
        />
        {#if rec.hasGuide(preview.index)}
          <Switch checked={app.settings.recording.transcribeGuide} onchange={(guide) => rec.setTranscribeOptions({ guide })}>Use the tab as a guide</Switch>
        {/if}
        {#if preview.shift}
          {@const n = Math.abs(preview.shift)}
          <Switch checked={preview.useShift} onchange={(useShift) => rec.setTranscribeOptions({ useShift })}
            >It sounds {n} semitone{n === 1 ? '' : 's'} {preview.shift < 0 ? 'lower' : 'higher'} than the tab: write it for that tuning</Switch
          >
        {/if}
        <div class="end">
          <span class="note">{preview.counts[chosen]} notes</span>
          <Button kind="plain" size="small" onclick={() => (rec.cancelTranscription(), focusIfLost(sidePanel))}>Cancel</Button>
          <Button kind="main" size="small" disabled={!preview.counts[chosen]} onclick={() => void rec.createTranscription()}>Create draft</Button>
        </div>
      </div>
    {:else}
      <PanelButton
        icon={MusicNotesPlus}
        note="draft"
        busy={rec.transcribing === take.id}
        busyWord="Finding the notes"
        disabled={!!why && rec.transcribing !== take.id}
        title={why ?? undefined}
        onclick={() => void rec.transcribe(index, take.id)}>Write it as tab</PanelButton
      >
    {/if}
  {/if}
  <PanelButton icon={Export} disabled={busy || !!rec.exporting} onclick={() => void rec.exportTake(index, take)}>Export as {rec.exportExt.toUpperCase()}</PanelButton>
  {#if view.backing.available}
    <PanelButton icon={Copy} note="as audio" busy={copying} busyWord="Copying" disabled={busy} onclick={() => void toClips()}>Copy to clips</PanelButton>
  {/if}
  {#key take.id}
    <div class="delete"><DeleteTake icon={Trash} class="danger" name={take.name} everyone={rec.deletesForEveryone(take)} disabled={busy} onDelete={remove} /></div>
  {/key}
</div>

<style>
  p {
    margin: 0;
  }
  .facts,
  .note {
    color: var(--dim);
  }
  .note {
    font-size: 13px;
  }
  .bad {
    color: var(--danger);
  }
  p.note {
    margin-top: 6px;
  }
  .switch-row {
    margin-top: 14px;
  }
  .switch-row :global(label) {
    min-height: 36px;
    font-weight: 600;
  }
  .timing {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 6px;
  }
  .label {
    flex: 1;
    color: var(--dim);
  }
  .value {
    width: 76px;
  }
  /* It reads as text until it is pointed at or typed in. */
  .value :global(input) {
    padding: 0 2px;
    border-color: transparent;
    background: none;
    font-weight: 700;
    text-align: center;
  }
  .value :global(input:is(:hover, :focus)) {
    border-color: var(--field);
  }
  .small {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0 4px;
    margin: 4px -9px 0 0;
  }
  .acts {
    display: grid;
    gap: 6px;
    margin-top: 18px;
    padding-top: 18px;
    border-top: 1px solid var(--line);
  }
  .draft {
    display: grid;
    gap: 12px;
    padding: 12px 14px;
    border-radius: 12px;
    background: var(--key);
  }
  .draft :global(.segmented) {
    display: flex;
    background: var(--page);
  }
  .draft :global(.segmented button) {
    flex: 1;
    padding: 0 4px;
    font-size: 13px;
  }
  .end {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .end .note {
    flex: 1;
  }
  .delete {
    display: flex;
    align-items: center;
    min-height: 40px;
  }
  .delete :global(button.danger:not(.ask button)) {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 9px;
    height: 40px;
    padding: 0 14px;
    border-radius: 10px;
  }
</style>
