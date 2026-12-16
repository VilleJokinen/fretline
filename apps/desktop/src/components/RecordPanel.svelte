<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import type { RecordSession } from '../recording/session.svelte.ts';
  import type { Take } from '../recording/takes.ts';
  import { OFFSET_RANGE } from '../recording/takes.ts';
  import { contextMenu } from '../menus/trigger.ts';
  import { synthRowMenu, takeMenu, type TakeMenuHost } from '../menus/recording.ts';
  import { readTuner } from '../recording/tuner.ts';
  import { bindingLabel, DEFAULT_SHORTCUTS, type Action } from '../shortcuts/shortcuts.ts';

  let { app, rec }: { app: App; rec: RecordSession } = $props();

  const key = (a: Action) => bindingLabel(app.settings.shortcuts[a] ?? DEFAULT_SHORTCUTS[a]);
  const busy = $derived(rec.status !== 'idle');
  const takes = $derived(rec.armed >= 0 ? rec.takesOf(rec.armed) : []);
  const active = $derived(rec.armed >= 0 ? rec.activeOf(rec.armed) : null);
  // Meter: peak in dBFS mapped to 0..1 over −60…0 dB.
  const db = $derived(rec.level.peak > 0 ? 20 * Math.log10(rec.level.peak) : -Infinity);
  const meter = $derived(Math.max(0, Math.min(1, (db + 60) / 60)));
  const clipping = $derived(rec.level.peak >= 0.99);
  const punchRange = $derived(rec.punchRange);
  // Tuner: cents against the nearest open string of the armed track when there is one, else the nearest note.
  const tune = $derived(rec.tunerHz ? readTuner(rec.tunerHz, rec.tunerStrings) : null);
  const tuneCents = $derived(tune ? (tune.string?.cents ?? tune.cents) : 0);
  const inTune = $derived(tune !== null && Math.abs(tuneCents) <= 3);
  const signed = (c: number) => {
    const r = Math.round(c);
    return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${Math.abs(r)}`;
  };

  const SENSITIVITY_LABELS = [
    ['strict', 'Strict', 'Fewest wrong notes; misses some quiet ones'],
    ['normal', 'Normal', 'Filters overtones, noise and ringing notes picked up again'],
    ['loose', 'Loose', 'Keeps more notes, including more wrong ones; for chord-heavy takes'],
  ] as const;

  let renaming = $state<string | null>(null);

  // Right-click menus (docs/23): the same commands as the row's buttons.
  const menuHost = (): TakeMenuHost => ({
    busy,
    exporting: !!rec.exporting,
    alignBlocker: rec.alignBlocker,
    aligning: !!rec.aligning,
    transcribeEnabled: rec.transcribeEnabled,
    transcribeBlocker: rec.transcribeBlocker,
    isDrums: rec.armedIsDrums,
    canReveal: rec.canReveal,
    exportedTo: rec.exportedTo,
    defaultOffset: rec.defaultOffset,
    offsetRange: OFFSET_RANGE,
    choose: (id) => void rec.choose(rec.armed, id),
    startRename: (id) => (renaming = id),
    nudge: (id, ms) => void rec.nudge(rec.armed, id, ms),
    autoAlign: (id) => void rec.autoAlign(rec.armed, id),
    transcribe: (id) => void rec.transcribe(rec.armed, id),
    useOffsetAsDefault: (id) => {
      const t = takes.find((x) => x.id === id);
      if (t) rec.useOffsetAsDefault(t);
    },
    exportTake: (id) => {
      const t = takes.find((x) => x.id === id);
      if (t) void rec.exportTake(rec.armed, t);
    },
    showExport: () => rec.showExport(),
    remove: (id) => void rec.remove(rec.armed, id),
  });
  const takeRowMenu = (t: Take) => ({
    state: app.contextMenu,
    label: t.name,
    items: () => takeMenu(menuHost(), { id: t.id, name: t.name, offsetMs: t.offsetMs, active: active?.id === t.id }),
  });
  const synthMenu = $derived({ state: app.contextMenu, label: 'Synth', items: () => synthRowMenu(menuHost(), !active) });

  function nudge(t: Take, delta: number) {
    void rec.nudge(rec.armed, t.id, t.offsetMs + delta);
  }
  function onOffsetKey(e: KeyboardEvent, t: Take) {
    const step = e.shiftKey ? 5 : 1;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') nudge(t, step);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') nudge(t, -step);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
  const fmt = (ms: number) => `${ms > 0 ? '+' : ''}${ms.toFixed(ms % 1 ? 1 : 0)} ms`;
  const dur = (ms: number) => {
    const s = Math.round(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
</script>

<aside class="rec" aria-label="Record">
  <header>
    <h2>Record</h2>
    <button class="ghost" onclick={() => app.toggleRecordPanel()} title="Hide ({key('recordPanel')}){busy ? ': recording goes on' : ''}" aria-label="Hide"
      >×</button
    >
  </header>

  {#if !rec.available}
    <p class="hint">Recording works on songs in your library. Built-in examples can't hold takes; import or create a song first.</p>
  {:else}
    <section>
      <label class="field">
        <span class="label">Input</span>
        <select
          value={app.settings.recording.device ?? ''}
          disabled={busy}
          onfocus={() => void rec.refreshDevices()}
          onchange={(e) => void rec.setDevice(e.currentTarget.value || null)}
        >
          <option value="">System default{rec.devices.find((d) => d.isDefault) ? ` (${rec.devices.find((d) => d.isDefault)!.name})` : ''}</option>
          {#each rec.devices as d (d.id)}<option value={d.id}>{d.name}</option>{/each}
          {#if app.settings.recording.device && !rec.devices.some((d) => d.id === app.settings.recording.device)}
            <option value={app.settings.recording.device}>Not connected</option>
          {/if}
        </select>
      </label>
      <div class="row">
        <label class="field grow">
          <span class="label">Channel</span>
          <select
            value={app.settings.recording.channel}
            disabled={busy}
            onchange={(e) => void rec.setDevice(app.settings.recording.device, e.currentTarget.value as 'mix' | 'left' | 'right')}
          >
            <option value="mix">Mix to mono</option>
            <option value="left">Left / input 1</option>
            <option value="right">Right / input 2</option>
          </select>
        </label>
        <span class="rate dim">{rec.input ? `${(rec.input.sampleRate / 1000).toFixed(1)} kHz · ${rec.input.channels} ch` : ''}</span>
      </div>
      <div class="meter" class:clip={clipping} role="meter" aria-label="Input level" aria-valuemin={-60} aria-valuemax={0} aria-valuenow={Math.max(-60, Math.round(db))}>
        <div class="bar" style:width="{meter * 100}%"></div>
      </div>
      {#if rec.inputError}<p class="warn">{rec.inputError}</p>{/if}
      {#if !rec.armedIsDrums}
      <div class="tuner" class:stale={rec.tunerStale} class:ok={inTune} data-testid="tuner" aria-live="polite">
        {#if tune}
          <span class="note">{tune.string ? tune.string.name : tune.note}</span>
          <div
            class="scale"
            role="meter"
            aria-label="Tuning"
            aria-valuemin={-50}
            aria-valuemax={50}
            aria-valuenow={Math.round(Math.max(-50, Math.min(50, tuneCents)))}
            aria-valuetext="{signed(tuneCents)} cents"
          >
            <span class="mid"></span>
            <span class="needle" style:left="{50 + Math.max(-50, Math.min(50, tuneCents))}%"></span>
          </div>
          <span class="cents">{signed(tuneCents)} ¢</span>
          <span class="sub dim">
            {#if tune.string}String {tune.string.number}{#if Math.abs(tune.string.cents) > 50}: hearing {tune.note}{/if} ·{/if}
            {tune.hz.toFixed(1)} Hz
          </span>
        {:else}
          <span class="sub dim">Tuner: play one open string</span>
        {/if}
      </div>
      {/if}
    </section>

    <section>
      <label class="field">
        <span class="label">Track</span>
        <select value={rec.armed} disabled={busy} onchange={(e) => (rec.armed = Number(e.currentTarget.value))}>
          {#each app.mixer as t (t.index)}
            <option value={t.index}>{t.name}{rec.activeOf(t.index) ? ' · take' : ''}</option>
          {/each}
        </select>
      </label>

      <div class="row actions">
        <button
          class="record"
          class:live={rec.status === 'recording'}
          disabled={rec.status === 'saving' || rec.status === 'starting' || (rec.status === 'idle' && !!rec.blocker)}
          onclick={() => void rec.toggleRecord()}
          title="{rec.status === 'recording' ? 'Stop' : 'Record'} ({key('record')})"
        >
          <span class="dot" aria-hidden="true"></span>
          {rec.status === 'recording' ? 'Stop' : rec.status === 'saving' ? 'Saving…' : rec.status === 'starting' ? 'Starting…' : 'Record'}
        </button>
        <span class="dim small">
          {#if rec.punch && punchRange}
            Bars {punchRange.first + 1}–{punchRange.last + 1}, with a bar before and after.
          {:else}
            From the cursor at 100 % speed{app.settings.practice.countIn ? ', after the count-in' : ''}.
          {/if}
        </span>
      </div>
      <label class="check small" title={punchRange ? '' : 'Set a loop range first ([ and ])'}>
        <input type="checkbox" bind:checked={rec.punch} disabled={busy || !punchRange} />
        Punch in on the loop{punchRange ? ` (bars ${punchRange.first + 1}–${punchRange.last + 1})` : ''}:
        {active ? `a new take from ${active.name} with that range replaced` : 'records just that range'}
      </label>
      {#if rec.status === 'idle' && rec.blocker}<p class="hint small">{rec.blocker}</p>{/if}
      {#if rec.message}<p class="msg small" role="status">{rec.message}</p>{/if}
      {#if rec.alignUndo && rec.status === 'idle'}
        <button class="link small" onclick={() => void rec.undoAlign()}>Undo Auto-align</button>
      {/if}
    </section>

    <section>
      <h3>Input latency</h3>
      <div class="row">
        <button
          class="calibrate"
          disabled={!!rec.calibrateBlocker}
          onclick={() => void rec.calibrate()}
          title={rec.calibrateBlocker ?? 'Play 8 clicks and measure how late this input hears them'}
        >{rec.calibrating ? 'Calibrating…' : 'Calibrate'}</button>
        <span class="dim small">
          {#if rec.calibration && rec.calibration.device === rec.deviceKey}
            Measured {fmt(rec.calibration.offsetMs)}, spread {rec.calibration.spreadMs.toFixed(1)} ms
          {:else}
            New takes start at {fmt(rec.defaultOffset)}
          {/if}
        </span>
      </div>
      {#if rec.pendingCalibration}
        <div class="row">
          <button class="link small" onclick={() => rec.applyCalibration()}>Use {fmt(rec.pendingCalibration.offsetMs)}</button>
          <button class="link small" onclick={() => rec.dismissCalibration()}>Keep {fmt(rec.defaultOffset)}</button>
        </div>
      {/if}
      <p class="hint small">
        Needs the output to reach the input: a cable from the interface's output to its input, or headphones next to the pickup. Sets the
        starting offset for new takes; each take's offset slider still overrides it.
      </p>
    </section>

    {#if rec.armed >= 0}
      <section>
        <h3>Takes</h3>
        {#if app.speed !== 1 && active}
          <p class="hint small">Takes play at 100 % speed only. At {Math.round(app.speed * 100)} % you hear the synth part.</p>
        {/if}
        <ul class="takes" role="radiogroup" aria-label="Active take">
          <li class:on={!active} use:contextMenu={synthMenu}>
            <label class="pick">
              <input type="radio" name="take" checked={!active} disabled={busy} onchange={() => void rec.choose(rec.armed, null)} />
              <span>Synth (no take)</span>
            </label>
          </li>
          {#each [...takes].reverse() as t (t.id)}
            <li class:on={active?.id === t.id} use:contextMenu={takeRowMenu(t)}>
              <div class="line">
                <label class="pick">
                  <input type="radio" name="take" checked={active?.id === t.id} disabled={busy} onchange={() => void rec.choose(rec.armed, t.id)} />
                  {#if renaming === t.id}
                    <!-- svelte-ignore a11y_autofocus -->
                    <input
                      class="name-edit"
                      value={t.name}
                      autofocus
                      onkeydown={(e) => {
                        e.stopPropagation();
                        if (e.key === 'Enter') e.currentTarget.blur();
                        if (e.key === 'Escape') renaming = null;
                      }}
                      onblur={(e) => {
                        if (renaming === t.id) void rec.rename(rec.armed, t.id, e.currentTarget.value);
                        renaming = null;
                      }}
                    />
                  {:else}
                    <span class="name" ondblclick={() => (renaming = t.id)} role="presentation" title="Double-click to rename">{t.name}</span>
                  {/if}
                </label>
                <span class="dim small">{dur(t.durationMs)}{t.punch ? ` · punch ${t.punch.from + 1}–${t.punch.to + 1}` : ''}</span>
                <button class="ghost tiny" disabled={busy || !!rec.exporting} onclick={() => void rec.exportTake(rec.armed, t)} title="Export this take as a WAV file, lined up with the song" aria-label="Export {t.name}">⤓</button>
                <button class="ghost tiny" disabled={busy} onclick={() => void rec.remove(rec.armed, t.id)} title="Delete this take" aria-label="Delete {t.name}">
                  <svg class="trash" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" /></svg>
                </button>
              </div>
              <div class="line offset">
                <span class="label">Offset</span>
                <button class="tiny" disabled={t.offsetMs <= OFFSET_RANGE[0]} onclick={(e) => nudge(t, e.shiftKey ? -5 : -1)} title="Earlier by 1 ms (Shift: 5 ms)" aria-label="Earlier">−</button>
                <input
                  type="range"
                  min={-100}
                  max={100}
                  step={0.5}
                  value={t.offsetMs}
                  oninput={(e) => void rec.nudge(rec.armed, t.id, Number(e.currentTarget.value))}
                  onkeydown={(e) => onOffsetKey(e, t)}
                  aria-label="{t.name} offset"
                  aria-valuetext={fmt(t.offsetMs)}
                />
                <button class="tiny" disabled={t.offsetMs >= OFFSET_RANGE[1]} onclick={(e) => nudge(t, e.shiftKey ? 5 : 1)} title="Later by 1 ms (Shift: 5 ms)" aria-label="Later">+</button>
                <span class="value">{fmt(t.offsetMs)}</span>
              </div>
              <div class="line">
                <button
                  class="link small"
                  disabled={!!rec.alignBlocker}
                  onclick={() => void rec.autoAlign(rec.armed, t.id)}
                  title={rec.alignBlocker ?? 'Find the notes in this take and move its offset so they sit on the tab’s grid. The audio is not changed.'}
                  >{rec.aligning === t.id ? 'Aligning…' : 'Auto-align'}</button
                >
                {#if rec.transcribeEnabled && !rec.armedIsDrums}
                <button
                  class="link small"
                  disabled={!!rec.transcribeBlocker}
                  onclick={() => void rec.transcribe(rec.armed, t.id)}
                  title={rec.transcribeBlocker ??
                    'Make a new song with a rough draft tab of what you played in this take. Works best on single notes and a clean patch; distorted chords come out with many wrong notes.'}
                  >{rec.transcribing === t.id ? 'Transcribing…' : 'Transcribe to tab'}</button
                >
                {/if}
                {#if t.offsetMs !== rec.defaultOffset}
                  <button class="link small" onclick={() => rec.useOffsetAsDefault(t)} title="New takes on this input start with this offset">Use for new takes</button>
                {/if}
              </div>
              {#if rec.transcribeEnabled && rec.transcription?.takeId === t.id}
                {@const tr = rec.transcription}
                {@const sens = app.settings.recording.transcribeSensitivity}
                <div class="transcribe">
                  <div class="row">
                    <span class="label" id="sens-{t.id}">Sensitivity</span>
                    <div class="segmented" role="group" aria-labelledby="sens-{t.id}">
                      {#each SENSITIVITY_LABELS as [v, l, tip] (v)}
                        <button class="tiny" class:on={sens === v} aria-pressed={sens === v} title={tip} onclick={() => rec.setTranscribeOptions({ sensitivity: v })}
                          >{l} <span class="dim">{tr.counts[v]}</span></button
                        >
                      {/each}
                    </div>
                  </div>
                  {#if rec.hasGuide(tr.index)}
                    <label class="check small inline" title="Notes that match the track's tab are kept even when faint, and keep its strings; other notes need a clearer attack."
                      ><input type="checkbox" checked={app.settings.recording.transcribeGuide} onchange={(e) => rec.setTranscribeOptions({ guide: e.currentTarget.checked })} /> Use the
                      tab as a guide</label
                    >
                  {/if}
                  {#if tr.shift}
                    {@const n = Math.abs(tr.shift)}
                    <label
                      class="check small inline"
                      title="The notes in this take match the tab best {n} semitone{n === 1 ? '' : 's'} {tr.shift < 0 ? 'lower' : 'higher'}. The draft gets that tuning and keeps the tab's frets."
                      ><input type="checkbox" checked={tr.useShift} onchange={(e) => rec.setTranscribeOptions({ useShift: e.currentTarget.checked })} />
                      Sounds {n} semitone{n === 1 ? '' : 's'} {tr.shift < 0 ? 'lower' : 'higher'} than the tab ({tr.shift < 0 ? 'tuned down' : 'capo'}?): transcribe for that tuning</label
                    >
                  {/if}
                  <div class="row">
                    <span class="small dim grow">{tr.counts[sens]} notes</span>
                    <button class="link small" onclick={() => rec.cancelTranscription()}>Cancel</button>
                    <button class="tiny" disabled={!tr.counts[sens]} onclick={() => void rec.createTranscription()}>Create draft</button>
                  </div>
                </div>
              {/if}
              {#if t.overruns}<p class="warn small">{t.overruns} samples were lost while recording; timing after the gap is off.</p>{/if}
            </li>
          {/each}
        </ul>
        <p class="hint small">
          The active take plays instead of the synth part; the track's mute, solo and volume apply to it. If it sounds late, move the offset
          earlier (−), or let Auto-align match it to the tab. The input latency is the same for every take on one device.
          {#if rec.transcribeEnabled}
            Transcribe to tab shows how many notes each sensitivity finds, then makes a new song with a rough draft of what you played: record on a clean patch for the best result.
          {/if}
        </p>
      </section>
    {/if}

    <section>
      <h3>Export WAV</h3>
      <div class="row">
        <label class="check small inline"><input type="checkbox" bind:checked={rec.exportTracks} disabled={!!rec.exporting} /> Each track</label>
        <label class="check small inline"><input type="checkbox" bind:checked={rec.exportMix} disabled={!!rec.exporting} /> Mix</label>
        <button
          class="export"
          disabled={!!rec.exporting || busy || (!rec.exportTracks && !rec.exportMix)}
          onclick={() => void rec.exportWav()}
          title="48 kHz 24-bit WAVs that start at the song's start, to Downloads/Fretline">Export</button
        >
      </div>
      {#if rec.exporting}<p class="small dim" role="status">{rec.exporting}</p>{/if}
      {#if rec.exportedTo && rec.canReveal && !rec.exporting}
        <p class="small">
          <button class="link small" onclick={() => rec.showExport()}>Show folder</button>
        </p>
      {/if}
      <p class="hint small">
        Tracks that aren't muted: your active take, or the synth part. Every file starts at the song's start and has the same length, so they
        line up in a DAW.
      </p>
    </section>
  {/if}
</aside>

<style>
  .rec {
    min-height: 0;
    min-width: 0;
    overflow-y: auto;
    padding: 12px 14px;
    box-sizing: border-box;
    background: var(--surface);
    border-left: 1px solid var(--border);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  h2 {
    margin: 0;
    font-size: 16px;
  }
  h3 {
    margin: 0 0 6px;
    font-size: 13px;
  }
  section {
    margin-top: 14px;
  }
  .label {
    display: block;
    color: var(--text-dim);
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .field {
    display: block;
    margin-bottom: 8px;
  }
  .field select {
    width: 100%;
    margin-top: 3px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .grow {
    flex: 1;
  }
  .rate {
    font-size: 12px;
    white-space: nowrap;
  }
  .dim {
    color: var(--text-dim);
  }
  .small {
    font-size: 12px;
  }
  .hint {
    color: var(--text-dim);
    font-size: 13px;
  }
  .warn {
    color: var(--danger);
    font-size: 12px;
    margin: 6px 0 0;
  }
  .msg {
    margin: 8px 0 0;
  }
  .meter {
    height: 8px;
    border-radius: 4px;
    background: var(--surface2);
    overflow: hidden;
  }
  .meter .bar {
    height: 100%;
    background: var(--accent);
    transition: width 60ms linear;
  }
  .meter.clip .bar {
    background: var(--danger);
  }
  .tuner {
    display: grid;
    grid-template-columns: 44px 1fr 52px;
    grid-template-rows: auto auto;
    align-items: center;
    column-gap: 8px;
    margin-top: 10px;
    min-height: 40px;
  }
  .tuner.stale {
    opacity: 0.45;
  }
  .tuner .note {
    grid-row: span 2;
    font-size: 22px;
    font-weight: 600;
    text-align: center;
  }
  .tuner .scale {
    position: relative;
    height: 14px;
    border-radius: 7px;
    background: var(--surface2);
  }
  .tuner .mid {
    position: absolute;
    left: 50%;
    top: 0;
    bottom: 0;
    width: 2px;
    margin-left: -1px;
    background: var(--border);
  }
  .tuner .needle {
    position: absolute;
    top: -2px;
    bottom: -2px;
    width: 4px;
    margin-left: -2px;
    border-radius: 2px;
    background: var(--accent);
    transition: left 80ms linear;
  }
  .tuner.ok .needle,
  .tuner.ok .note {
    background: var(--good);
  }
  .tuner.ok .note {
    background: none;
    color: var(--good);
  }
  .tuner .cents {
    font-family: var(--mono);
    font-size: 12px;
    text-align: right;
  }
  .tuner .sub {
    grid-column: 2 / span 2;
    font-size: 12px;
  }
  .tuner > .sub:only-child {
    grid-column: 1 / -1;
  }
  .actions {
    margin-top: 4px;
  }
  .record {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 104px;
    justify-content: center;
    font-weight: 600;
  }
  .record .dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--danger);
  }
  .record.live {
    border-color: var(--danger);
    background: color-mix(in srgb, var(--danger) 22%, var(--surface2));
  }
  .record.live .dot {
    border-radius: 2px;
    animation: blink 1s steps(2, start) infinite;
  }
  @keyframes blink {
    to {
      visibility: hidden;
    }
  }
  .takes {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .takes li {
    padding: 8px 10px;
    margin-bottom: 6px;
    border-radius: 8px;
    background: var(--surface2);
    border: 1px solid transparent;
  }
  .takes li.on {
    border-color: var(--accent);
  }
  .line {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .pick {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1;
    min-width: 0;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name-edit {
    flex: 1;
    min-width: 0;
  }
  .transcribe {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-top: 4px;
    padding: 6px 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
  }
  .segmented {
    display: inline-flex;
    border: 1px solid var(--border);
    border-radius: 6px;
    overflow: hidden;
  }
  .segmented button {
    border: 0;
    border-radius: 0;
    background: none;
    color: var(--text-dim);
  }
  .segmented button.on {
    background: color-mix(in srgb, var(--accent) 22%, var(--surface2));
    color: var(--text);
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .offset {
    margin-top: 6px;
  }
  .offset input[type='range'] {
    flex: 1;
    min-width: 0;
  }
  .offset .value {
    width: 64px;
    text-align: right;
    font-variant-numeric: tabular-nums;
    font-size: 12px;
  }
  .check {
    display: flex;
    gap: 6px;
    align-items: flex-start;
    margin-top: 8px;
  }
  .inline {
    margin-top: 0;
    align-items: center;
  }
  .export {
    margin-left: auto;
  }
  .tiny {
    padding: 1px 7px;
    font-size: 12px;
  }
  .trash {
    display: block;
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .link {
    background: none;
    border: none;
    padding: 2px 0;
    color: var(--accent);
    cursor: pointer;
  }
</style>
