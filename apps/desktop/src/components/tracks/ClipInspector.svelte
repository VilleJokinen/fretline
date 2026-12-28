<!-- The selected audio clip under the lanes: lining it up, its tempo, trim and level (docs/26). In a low window its parts are tabs. -->
<script lang="ts">
  import { gridError } from '../../backing/align.ts';
  import { formatBytes, formatDuration, GAIN_RANGE, type Clip } from '../../backing/clips.ts';
  import type { TracksView } from './tracks.svelte.ts';

  let { view, clip }: { view: TracksView; clip: Clip } = $props();
  const app = $derived(view.app);
  const backing = $derived(view.backing);
  const tl = $derived(view.tl);
  const NUDGES = [-100, -10, -1, 1, 10, 100];

  // docs/27 M5: a clip becomes a take of a track (an audio file replacing the synth part).
  let takeTarget = $state(-1);
  let converting = $state(false);
  async function clipToTake(c: Clip) {
    const rec = app.rec;
    const index = rec?.recordable.includes(takeTarget) ? takeTarget : rec?.recordable[0];
    if (!rec || index === undefined || converting) return;
    converting = true;
    try {
      const a = await backing.takeAudio(c.id);
      if (!a) return app.notify(`${c.name} couldn't be decoded, so it can't become a take.`);
      const take = await rec.addTakeFrom(index, a.samples, a.startMs, c.name);
      if (!take) return;
      // Both would play otherwise.
      backing.update(c.id, { mute: true }, false);
      app.notify(`${c.name} is now a take of ${app.mixer[index]?.name ?? 'the track'} and plays instead of the synth. The clip is muted.`);
      view.selectTake(index, take.id);
    } finally {
      converting = false;
    }
  }
  let compact = $state(false);
  let tab = $state<'align' | 'tempo' | 'trim'>('align');
  const grid = $derived(tl ? gridError(clip, tl) : null);
  const fmt = (ms: number) => `${ms > 0 ? '+' : ms < 0 ? '−' : ''}${Math.abs(Math.round(ms))} ms`;
  const setNum = (v: string, fn: (n: number) => void) => {
    const n = Number(v.replace(',', '.'));
    if (Number.isFinite(n)) fn(n);
  };
</script>

<svelte:window onresize={() => (compact = window.innerHeight < 760)} />

<div class="clip-inspector" class:compact={compact || app.smallScreen} {@attach () => void (compact = window.innerHeight < 760)}>
  {#if compact || app.smallScreen}
    <div class="tabs" role="tablist">
      <button role="tab" class:on={tab === 'align'} aria-selected={tab === 'align'} onclick={() => (tab = 'align')}>Alignment</button>
      <button role="tab" class:on={tab === 'tempo'} aria-selected={tab === 'tempo'} onclick={() => (tab = 'tempo')}>Tempo</button>
      <button role="tab" class:on={tab === 'trim'} aria-selected={tab === 'trim'} onclick={() => (tab = 'trim')}>Trim, loop, level</button>
    </div>
  {/if}
  <div class="panels">
    {#if !(compact || app.smallScreen) || tab === 'align'}
      <div class="panel">
        <h3>Alignment · <input class="clip-name" type="text" value={clip.name} aria-label="Clip name" onchange={(e) => backing.update(clip.id, { name: e.currentTarget.value })} /></h3>
        <div class="row">
          <label for="bt-offset">Offset</label>
          <input id="bt-offset" type="number" step="1" value={Math.round(clip.offsetMs * 10) / 10} onchange={(e) => setNum(e.currentTarget.value, (n) => backing.update(clip.id, { offsetMs: n }))} />
          <span>ms</span>
          {#each NUDGES as d (d)}
            <button class="nudge" onclick={() => backing.update(clip.id, { offsetMs: clip.offsetMs + d })}>{d > 0 ? `+${d}` : `−${-d}`}</button>
          {/each}
        </div>
        <div class="row">
          <button onclick={() => void backing.autoDetect(clip.id)} disabled={backing.detecting === clip.id} title="Find the first beat and the tempo, and put that beat on bar 1"
            >{backing.detecting === clip.id ? 'Finding the beat…' : 'Auto-detect'}</button
          >
          <button class:on={view.tool === 'mark'} onclick={view.toggleMark} title="Then click the first beat in the waveform">Mark first beat</button>
          <button onclick={() => (view.tapOpen = true)} disabled={!tl}>Tap along</button>
          <button onclick={() => backing.update(clip.id, { offsetMs: 0 })} disabled={clip.offsetMs === 0}>Reset</button>
          <button class="ghost danger" onclick={() => void backing.remove(clip.id)}>Remove clip</button>
        </div>
        {#if view.tool === 'mark'}<p class="small accent" role="status">Click a hit in the waveform: it goes on the nearest {view.snap === 'half' ? 'half beat' : 'beat'}.</p>{/if}
        {#if grid}
          <p class="small" class:bad={Math.abs(grid.firstMs) > 10 || (grid.lastMs !== null && Math.abs(grid.lastMs) > 10)}>
            First beat <strong>{fmt(grid.firstMs)}</strong> from the grid{#if grid.lastMs !== null}
              · last beat <strong>{fmt(grid.lastMs)}</strong>{/if}.
            {#if grid.lastMs !== null && Math.abs(grid.lastMs - grid.firstMs) > 20 && clip.fileBpm && tl?.bars[0]}
              Drift of {Math.round(Math.abs(grid.lastMs - grid.firstMs))} ms over the song: the file is {clip.fileBpm} BPM, the tab {Math.round(tl.bars[0].tempo * 10) / 10}.
              Stretching the audio to the tab comes in a later version.
            {/if}
          </p>
        {/if}
        <p class="dim small">
          The file's first sample plays at {(clip.offsetMs / 1000).toFixed(3)} s. Arrow keys nudge 1 ms (Shift 10, Alt 100). {clip.codec.toUpperCase()}
          {(clip.sampleRate / 1000).toFixed(1)} kHz {clip.channels === 1 ? 'mono' : 'stereo'} · {formatDuration(clip.durationMs)} · {formatBytes(clip.bytes)}
        </p>
      </div>
    {/if}
    {#if !(compact || app.smallScreen) || tab === 'tempo'}
      <div class="panel">
        <h3>Tempo</h3>
        <div class="row">
          <label for="bt-bpm">File tempo</label>
          <input
            id="bt-bpm"
            type="number"
            step="0.1"
            min="20"
            max="400"
            value={clip.fileBpm ?? ''}
            placeholder="?"
            onchange={(e) => setNum(e.currentTarget.value, (n) => backing.update(clip.id, { fileBpm: n > 0 ? n : undefined }))}
          />
          <span class="dim">BPM</span>
          <button class="nudge" disabled={!clip.fileBpm} onclick={() => clip.fileBpm && backing.update(clip.id, { fileBpm: clip.fileBpm / 2 })}>½×</button>
          <button class="nudge" disabled={!clip.fileBpm} onclick={() => clip.fileBpm && backing.update(clip.id, { fileBpm: clip.fileBpm * 2 })}>2×</button>
        </div>
        <div class="mode on"><strong>Just offset</strong><span>Play the file as recorded. Drifts if its tempo differs from the tab's.</span></div>
        <div class="mode off" aria-disabled="true">
          <strong>Stretch audio to the tab <em>(later)</em></strong><span>Pitch stays, the file follows the tab's tempo and the speed slider.</span>
        </div>
      </div>
    {/if}
    {#if !(compact || app.smallScreen) || tab === 'trim'}
      <div class="panel">
        <h3>Trim, loop, level</h3>
        <div class="row">
          <label for="bt-in">Start at</label>
          <input id="bt-in" type="number" step="0.01" min="0" value={(clip.trimInMs / 1000).toFixed(2)} onchange={(e) => setNum(e.currentTarget.value, (n) => backing.update(clip.id, { trimInMs: n * 1000 }))} />
          <span>s</span>
          <label for="bt-out">End at</label>
          <input
            id="bt-out"
            type="number"
            step="0.01"
            min="0"
            value={((clip.durationMs - clip.trimOutMs) / 1000).toFixed(2)}
            onchange={(e) => setNum(e.currentTarget.value, (n) => backing.update(clip.id, { trimOutMs: clip.durationMs - n * 1000 }))}
          />
          <span>s</span>
        </div>
        <div class="row">
          <label for="bt-fade">Fade</label>
          <input id="bt-fade" type="number" step="10" min="0" value={clip.fadeMs} onchange={(e) => setNum(e.currentTarget.value, (n) => backing.update(clip.id, { fadeMs: n }))} />
          <span>ms in/out</span>
        </div>
        <div class="row">
          <label for="bt-gain">Gain</label>
          <input id="bt-gain" type="range" min={GAIN_RANGE[0]} max={GAIN_RANGE[1]} step="0.5" value={clip.gainDb} oninput={(e) => backing.update(clip.id, { gainDb: Number(e.currentTarget.value) })} />
          <span>{clip.gainDb > 0 ? '+' : ''}{clip.gainDb} dB</span>
        </div>
        <label class="check"><input type="checkbox" checked={clip.repeat} onchange={(e) => backing.update(clip.id, { repeat: e.currentTarget.checked })} /> Repeat file to fill the song</label>
        <p class="dim small">The loop range on the ruler loops audio and tab together.</p>
        {#if app.rec?.recordable.length}
          <div class="row">
            <label for="bt-take">Use as take of</label>
            <select id="bt-take" value={app.rec.recordable.includes(takeTarget) ? takeTarget : app.rec.recordable[0]} onchange={(e) => (takeTarget = Number(e.currentTarget.value))}>
              {#each app.rec.recordable as i (i)}<option value={i}>{app.mixer[i]?.name}</option>{/each}
            </select>
            <button
              disabled={converting || app.rec.status !== 'idle'}
              title="Add this clip (trimmed, with its gain) as a take of the track: it plays instead of the synth part, and you can nudge, auto-align or transcribe it"
              onclick={() => void clipToTake(clip)}>{converting ? 'Adding…' : 'Add take'}</button
            >
          </div>
        {/if}
      </div>
    {/if}
  </div>
</div>

<style>
  .dim {
    color: var(--dim);
  }
  .accent {
    color: var(--ink);
  }
  .bad {
    color: var(--danger);
  }
  .mode {
    border-radius: 9px;
    background: var(--key);
    padding: 7px 11px;
    display: flex;
    flex-direction: column;
    font-size: 12px;
  }
  .mode span {
    color: var(--dim);
  }
  .mode.on {
    --dim: var(--ink);
    background: var(--key2);
  }
  .mode.off {
    opacity: 0.6;
  }
  .panels {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
  }
  .panel {
    padding: 10px 14px;
    border-right: 1px solid var(--line);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .panel:last-child {
    border-right: none;
  }
  h3 {
    margin: 0;
    font-size: 13px;
    color: var(--dim);
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .clip-name {
    text-transform: none;
    letter-spacing: 0;
    font-size: 12px;
    padding: 2px 6px;
    min-width: 0;
    flex: 1;
    max-width: 260px;
  }
  .panel .row {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .panel input[type='number'] {
    width: 84px;
    font-family: var(--mono);
  }
  .panel label {
    color: var(--dim);
  }
  .nudge {
    padding: 2px 7px;
    font-family: var(--mono);
    font-size: 12px;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--ink) !important;
  }
  .small {
    font-size: 12px;
    margin: 0;
  }
  .tabs {
    display: flex;
    gap: 4px;
    padding: 6px 12px 0;
  }
  .compact .panel {
    padding: 8px 12px;
    gap: 6px;
  }
</style>
