<!-- The selected audio file in the side panel: where it lies, its tempo, and what of it is heard (docs/26). Its name is in the panel's head. -->
<script lang="ts">
  import { tick } from 'svelte';
  import { gridError } from '../../backing/align.ts';
  import { formatBytes, formatDuration, GAIN_RANGE, type Clip } from '../../backing/clips.ts';
  import { focusIfLost, sidePanel } from '../../platform/focus.ts';
  import Button from '../../ui/Button.svelte';
  import IconButton from '../../ui/IconButton.svelte';
  import HandTap from '../../ui/icons/HandTap.svelte';
  import Metronome from '../../ui/icons/Metronome.svelte';
  import Minus from '../../ui/icons/Minus.svelte';
  import Plus from '../../ui/icons/Plus.svelte';
  import Trash from '../../ui/icons/Trash.svelte';
  import Waveform from '../../ui/icons/Waveform.svelte';
  import Select from '../../ui/Select.svelte';
  import Slider from '../../ui/Slider.svelte';
  import Switch from '../../ui/Switch.svelte';
  import { signed, typedNumber } from './number.ts';
  import OwnField from './OwnField.svelte';
  import PanelButton from './PanelButton.svelte';
  import type { TracksView } from './tracks.svelte.ts';

  let { view, clip }: { view: TracksView; clip: Clip } = $props();
  const app = $derived(view.app);
  const backing = $derived(view.backing);
  const rec = $derived(app.rec);
  const tl = $derived(view.tl);
  const grid = $derived(tl ? gridError(clip, tl) : null);
  const off = $derived(!!grid && (Math.abs(grid.firstMs) > 10 || (grid.lastMs !== null && Math.abs(grid.lastMs) > 10)));
  const drift = $derived(grid && grid.lastMs !== null && Math.abs(grid.lastMs - grid.firstMs) > 20 ? Math.round(Math.abs(grid.lastMs - grid.firstMs)) : 0);

  /** Writes a number typed for a clip, which may not be the selected one any more. */
  const number = (patch: (n: number, c: Clip) => Partial<Clip>) => (id: string, text: string) => {
    const n = typedNumber(text);
    const c = backing.list.find((x) => x.id === id);
    if (c && !Number.isNaN(n)) backing.update(id, patch(n, c));
  };
  const nudge = (by: 1 | -1, e: MouseEvent | KeyboardEvent) => backing.update(clip.id, { offsetMs: clip.offsetMs + by * (e.shiftKey ? 10 : e.altKey ? 100 : 1) });

  // docs/27 M5: a clip becomes a take of a track (an audio file replacing the synth part).
  let picked = $state('');
  const target = $derived(rec?.recordable.includes(Number(picked || -1)) ? picked : String(rec?.recordable[0] ?? ''));
  let converting = $state(false);
  async function toTake() {
    if (!rec || target === '' || converting) return;
    converting = true;
    try {
      const { id, name } = clip;
      const index = Number(target);
      const a = await backing.takeAudio(id);
      if (!a) return app.notify(`${name} couldn't be decoded, so it can't become a take.`);
      const take = await rec.addTakeFrom(index, a.samples, a.startMs, name);
      if (!take) return;
      // Both would play otherwise.
      backing.update(id, { mute: true }, false);
      app.notify(`${name} is now a take of ${app.mixer[index]?.name ?? 'the track'} and plays instead of the synth. The clip is muted.`);
      view.selectTake(index, take.id);
    } finally {
      converting = false;
    }
  }
</script>

<p class="note">
  {clip.codec.toUpperCase()}, {(clip.sampleRate / 1000).toFixed(1)} kHz {clip.channels === 1 ? 'mono' : 'stereo'}, {formatDuration(clip.durationMs)}, {formatBytes(clip.bytes)}
</p>

<section aria-labelledby="clip-place">
  <h3 id="clip-place">Place</h3>
  <div class="row">
    <label for="clip-offset">Offset</label>
    <IconButton kind="quiet" icon={Minus} label="Earlier" keys="Shift 10, Alt 100 ms" onclick={(e) => nudge(-1, e)} />
    <span class="wide">
      <OwnField id="clip-offset" of={clip.id} value="{signed(clip.offsetMs)} ms" onfocus={(e) => e.currentTarget.select()} onstep={nudge} write={number((n) => ({ offsetMs: n }))} />
    </span>
    <IconButton kind="quiet" icon={Plus} label="Later" keys="Shift 10, Alt 100 ms" onclick={(e) => nudge(1, e)} />
  </div>
  <div class="acts">
    <PanelButton icon={Waveform} note="automatic" busy={backing.detecting === clip.id} busyWord="Finding the beat" onclick={() => void backing.autoDetect(clip.id)}>Find the beat</PanelButton>
    <PanelButton icon={Metronome} on={view.tool === 'mark'} onclick={view.toggleMark}>Mark first beat</PanelButton>
    <PanelButton icon={HandTap} disabled={!tl} onclick={() => (view.tapOpen = true)}>Tap along</PanelButton>
  </div>
  {#if view.tool === 'mark'}<p role="status">Click a hit in the waveform: it goes on the nearest {view.snap === 'half' ? 'half beat' : 'beat'}.</p>{/if}
  {#if grid}
    <p class:bad={off}>
      First beat <strong>{signed(Math.round(grid.firstMs), true)} ms</strong> from the grid{#if grid.lastMs !== null}, last beat <strong>{signed(Math.round(grid.lastMs), true)} ms</strong>{/if}.
      {#if drift && clip.fileBpm && tl?.bars[0]}
        It drifts {drift} ms over the song: the file is {clip.fileBpm} BPM, the tab {Math.round(tl.bars[0].tempo * 10) / 10}.
      {/if}
    </p>
  {/if}
  {#if clip.offsetMs !== 0}
    <div class="end"><Button kind="plain" size="small" onclick={() => (backing.update(clip.id, { offsetMs: 0 }), focusIfLost(sidePanel))}>Reset to the start</Button></div>
  {/if}
</section>

<section aria-labelledby="clip-speed">
  <h3 id="clip-speed">Speed</h3>
  <div class="row">
    <label for="clip-bpm">File’s BPM</label>
    <span class="short">
      <OwnField
        id="clip-bpm"
        inputmode="decimal"
        of={clip.id}
        value={clip.fileBpm ? String(clip.fileBpm) : ''}
        placeholder="?"
        write={(id, text) => {
          const n = text ? typedNumber(text) : 0;
          if (!Number.isNaN(n)) backing.update(id, { fileBpm: n > 0 ? n : undefined });
        }}
      />
    </span>
    <Button disabled={!clip.fileBpm} aria-label="Half the BPM" onclick={() => clip.fileBpm && backing.update(clip.id, { fileBpm: clip.fileBpm / 2 })}>½</Button>
    <Button disabled={!clip.fileBpm} aria-label="Twice the BPM" onclick={() => clip.fileBpm && backing.update(clip.id, { fileBpm: clip.fileBpm * 2 })}>2×</Button>
  </div>
  <p class="note">It plays as it was recorded, so it drifts if its tempo isn’t the tab’s. Stretching it to the tab comes later.</p>
</section>

<section aria-labelledby="clip-trim">
  <h3 id="clip-trim">Trim</h3>
  <div class="pair">
    <label for="clip-in">Start at, s</label>
    <label for="clip-out">End at, s</label>
    <label for="clip-fade">Fade, ms</label>
    <OwnField id="clip-in" inputmode="decimal" of={clip.id} value={(clip.trimInMs / 1000).toFixed(2)} write={number((n) => ({ trimInMs: n * 1000 }))} />
    <OwnField
      id="clip-out"
      inputmode="decimal"
      of={clip.id}
      value={((clip.durationMs - clip.trimOutMs) / 1000).toFixed(2)}
      write={number((n, c) => ({ trimOutMs: c.durationMs - n * 1000 }))}
    />
    <OwnField id="clip-fade" inputmode="numeric" of={clip.id} value={String(clip.fadeMs)} write={number((n) => ({ fadeMs: n }))} />
  </div>
  <div class="row level">
    <span class="word" aria-hidden="true">Level</span>
    <div class="grow">
      <Slider
        label="Level"
        min={GAIN_RANGE[0]}
        max={GAIN_RANGE[1]}
        step={0.5}
        normal={0}
        value={clip.gainDb}
        text={(v) => `${signed(v, true)} dB`}
        onchange={(gainDb) => backing.update(clip.id, { gainDb })}
      />
    </div>
  </div>
  <div class="switch"><Switch bind:checked={() => clip.repeat, (repeat) => backing.update(clip.id, { repeat })}>Repeat to fill the song</Switch></div>
  <p class="note">The loop on the ruler loops audio and tab together.</p>
</section>

{#if rec?.recordable.length}
  <section class="take">
    <Select
      label="Use as take of"
      value={target}
      options={rec.recordable.map((i) => ({ value: String(i), label: app.mixer[i]?.name ?? '' }))}
      onchange={(v) => (picked = v)}
    />
    <Button busy={converting} busyWord="Adding" disabled={rec.status !== 'idle'} onclick={() => void toTake()}>Add take</Button>
  </section>
{/if}

<div class="remove"><PanelButton kind="danger" icon={Trash} onclick={() => void backing.remove(clip.id).then(tick).then(() => focusIfLost(sidePanel))}>Remove clip</PanelButton></div>

<style>
  p {
    margin: 0;
    font-size: 13px;
  }
  .note {
    color: var(--dim);
  }
  .bad {
    color: var(--danger);
  }
  section {
    display: grid;
    gap: 10px;
    margin-top: 16px;
    padding-top: 14px;
    border-top: 1px solid var(--line);
  }
  h3 {
    margin: 0;
    font-size: 14px;
    font-weight: 700;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  label,
  .word {
    color: var(--dim);
  }
  .row > label {
    flex: 1;
  }
  .grow {
    flex: 1;
    min-width: 0;
  }
  .wide {
    width: 92px;
  }
  .short {
    width: 72px;
  }
  .row :global(input[type='text']) {
    text-align: center;
  }
  .acts {
    display: grid;
    gap: 6px;
  }
  .end {
    display: flex;
    justify-content: flex-end;
    margin: -6px -9px 0 0;
  }
  .pair {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 4px 8px;
    font-size: 13px;
  }
  .level {
    gap: 14px;
  }
  .switch :global(label) {
    min-height: 30px;
    color: var(--ink);
  }
  .take {
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: end;
  }
  .remove {
    margin-top: 12px;
  }
</style>
