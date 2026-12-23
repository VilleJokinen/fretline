<script lang="ts">
  /** Recording input, track, punch-in, latency and WAV export: the Tracks view's Input popover (docs/27 M3, was the Record panel). */
  import type { App } from '../app.svelte.ts';
  import type { RecordSession } from '../recording/session.svelte.ts';
  import { readTuner } from '../recording/tuner.ts';
  import { CLIP } from '../recording/inputTest.ts';
  import { untrack } from 'svelte';
  import { bindingLabel, DEFAULT_SHORTCUTS, type Action } from '../shortcuts/shortcuts.ts';
  import { PRODUCT_NAME } from '../product.ts';

  let { app, rec, onClose }: { app: App; rec: RecordSession; onClose: () => void } = $props();

  const key = (a: Action) => bindingLabel(app.settings.shortcuts[a] ?? DEFAULT_SHORTCUTS[a]);
  const busy = $derived(rec.status !== 'idle');
  const active = $derived(rec.armed >= 0 ? rec.activeOf(rec.armed) : null);
  // Meter: peak in dBFS mapped to 0..1 over −60…0 dB.
  const db = $derived(rec.level.peak > 0 ? 20 * Math.log10(rec.level.peak) : -Infinity);
  const meter = $derived(Math.max(0, Math.min(1, (db + 60) / 60)));
  const clipping = $derived(rec.level.peak >= CLIP);
  // Peak hold: the loudest recent peak stays marked for 1.5 s.
  let hold = $state({ db: -Infinity, at: 0 });
  $effect(() => {
    const d = db;
    untrack(() => {
      const now = performance.now();
      if (d >= hold.db || now - hold.at > 1500) hold = { db: d, at: now };
    });
  });
  const holdPos = $derived(Math.max(0, Math.min(1, (hold.db + 60) / 60)));
  const dbText = (d: number) => (d === -Infinity || d < -59.5 ? '−∞' : `${d < 0 ? '−' : ''}${Math.abs(d).toFixed(0)}`);
  const inputs = $derived(rec.input?.channels ?? 0);
  const channel = $derived(app.settings.recording.channel);
  const perInput = $derived(rec.level.channels ?? []);
  const label = (n: number) => (inputs === 2 ? `Input ${n} (${n === 1 ? 'left' : 'right'})` : `Input ${n}`);
  // Seconds left in the current test step, refreshed with the meter.
  const testLeft = $derived.by(() => {
    void rec.level;
    const t = rec.inputTest;
    return t && t.step !== 'done' ? Math.max(0, Math.ceil((t.endsAt - performance.now()) / 1000)) : 0;
  });
  const punchRange = $derived(rec.punchRange);
  // Tuner: cents against the nearest open string of the armed track when there is one, else the nearest note.
  const tune = $derived(rec.tunerHz ? readTuner(rec.tunerHz, rec.tunerStrings) : null);
  const tuneCents = $derived(tune ? (tune.string?.cents ?? tune.cents) : 0);
  const inTune = $derived(tune !== null && Math.abs(tuneCents) <= 3);
  const signed = (c: number) => {
    const r = Math.round(c);
    return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${Math.abs(r)}`;
  };

  const fmt = (ms: number) => `${ms > 0 ? '+' : ''}${ms.toFixed(ms % 1 ? 1 : 0)} ms`;
</script>

<div class="rec" role="dialog" aria-label="Recording input" data-own-keys>
  <header>
    <h2>Recording</h2>
    <button class="ghost" onclick={onClose} aria-label="Close">×</button>
  </header>

  {#if !rec.available}
    <p class="hint">Demo songs can't hold recordings. Import or create a song first, or make a copy of this one from its ⋮ menu in the library.</p>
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
            <option value={app.settings.recording.device}>{app.settings.recording.deviceName ?? 'Saved input'} (not connected)</option>
          {/if}
        </select>
      </label>
      <div class="row">
        <label class="field grow">
          <span class="label">Channel</span>
          <select
            value={String(channel)}
            disabled={busy}
            onchange={(e) => void rec.setChannel(e.currentTarget.value === 'mix' ? 'mix' : Number(e.currentTarget.value))}
          >
            <option value="mix">{inputs === 1 ? 'Input 1' : 'All inputs mixed'}</option>
            {#if inputs > 1}
              {#each Array.from({ length: Math.min(inputs, 64) }, (_, i) => i + 1) as n (n)}<option value={String(n)}>{label(n)}</option>{/each}
            {/if}
            {#if channel !== 'mix' && channel > Math.max(inputs, 1)}<option value={String(channel)}>Input {channel} (not on this device)</option>{/if}
          </select>
        </label>
        <span class="rate dim">{rec.input ? `${(rec.input.sampleRate / 1000).toFixed(1)} kHz · ${rec.input.channels} ch` : ''}</span>
      </div>
      <div class="row meter-row">
        <div class="meter" class:clip={clipping} role="meter" aria-label="Input level" aria-valuemin={-60} aria-valuemax={0} aria-valuenow={Math.max(-60, Math.round(db))} aria-valuetext="{dbText(db)} dB">
          <div class="bar" style:width="{meter * 100}%"></div>
          {#if hold.db > -60}<span class="hold" style:left="{holdPos * 100}%"></span>{/if}
          <span class="tick" style:left="80%" title="−12 dB"></span>
          <span class="tick" style:left="90%" title="−6 dB"></span>
        </div>
        <span class="db dim" aria-hidden="true">{dbText(hold.db)} dB</span>
        <button
          class="clip-light"
          class:on={rec.clipped}
          onclick={() => (rec.clipped = false)}
          title={rec.clipped ? 'The input clipped: turn the gain down. Click to clear.' : 'Lights up when the input clips'}
          aria-label={rec.clipped ? 'Clipped: click to clear' : 'Clip light, off'}
        >CLIP</button>
      </div>
      {#if inputs > 1 && perInput.length > 1}
        <div class="inputs" role="group" aria-label="Level of each input">
          {#each perInput as p, i (i)}
            {@const d = p > 0 ? 20 * Math.log10(p) : -Infinity}
            <button
              class="in"
              class:picked={channel === i + 1}
              class:hot={p >= CLIP}
              disabled={busy}
              onclick={() => void rec.setChannel(i + 1)}
              title="Record from {label(i + 1)}"
              aria-label="Record from {label(i + 1)}, level {dbText(d)} dB"
            >
              <span class="vbar"><span style:height="{Math.max(0, Math.min(1, (d + 60) / 60)) * 100}%"></span></span>
              <span class="n">{i + 1}</span>
            </button>
          {/each}
        </div>
      {/if}
      <div class="test" aria-live="polite">
        {#if rec.inputTest === null}
          <button class="ghost small" disabled={busy || !rec.input || rec.calibrating} onclick={() => rec.testInput()}>Test your input</button>
        {:else if rec.inputTest.step === 'quiet'}
          <p class="small"><strong>1/2 Don’t play</strong>: listening to the noise… {testLeft} s</p>
          <button class="ghost small" onclick={() => rec.cancelTest()}>Cancel</button>
        {:else if rec.inputTest.step === 'play'}
          <p class="small"><strong>2/2 Play hard now</strong>: strum and pick as loud as you ever will… {testLeft} s</p>
          <button class="ghost small" onclick={() => rec.cancelTest()}>Cancel</button>
        {:else if rec.inputTest.step === 'done'}
          {@const r = rec.inputTest.result}
          <p class="small result" class:ok={r.verdict === 'good'} data-testid="input-test-result"><strong>{r.title}</strong> {r.detail}</p>
          <div class="row">
            {#if r.suggest}<button class="small" onclick={() => void rec.setChannel(r.suggest!)}>Use input {r.suggest}</button>{/if}
            <button class="ghost small" onclick={() => rec.testInput()}>Test again</button>
            <button class="ghost small" onclick={() => rec.cancelTest()}>Done</button>
          </div>
        {/if}
      </div>
      {#if rec.inputError}<p class="warn" role="alert">{rec.inputError}{#if rec.reconnecting}<span class="dim"> Trying again…</span>{/if}</p>{/if}
      {#each rec.inputNotes as note (note)}<p class="warn">{note}</p>{/each}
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
          class:still={app.reducedMotion}
          disabled={rec.status === 'saving' || rec.status === 'starting' || (rec.status === 'idle' && !!rec.blocker)}
          onclick={() => void app.toggleRecording()}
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
    </section>

    <section>
      <h3>Input latency</h3>
      <div class="row">
        <button
          class="calibrate"
          disabled={!!rec.calibrateBlocker}
          onclick={() => void rec.calibrate()}
          title={rec.calibrateBlocker ?? 'Play 10 clicks and measure how late this input hears them'}
        >{rec.calibrating ? 'Calibrating…' : 'Calibrate'}</button>
        <span class="dim small">
          {#if rec.calibration && rec.calibration.device === rec.deviceKey}
            Measured {fmt(rec.calibration.offsetMs)}, spread {rec.calibration.spreadMs.toFixed(1)} ms ({rec.calibration.used} of {rec.calibration.total} clicks)
          {:else if rec.storedCalibration && rec.storedCalibration.offsetMs === rec.defaultOffset}
            New takes start at {fmt(rec.defaultOffset)}, calibrated {new Date(rec.storedCalibration.at).toLocaleDateString()}
          {:else}
            New takes start at {fmt(rec.defaultOffset)}{rec.storedCalibration ? '' : ' (not calibrated)'}
          {/if}
        </span>
      </div>
      {#if rec.pendingCalibration}
        <div class="row">
          <button class="link small" onclick={() => rec.applyCalibration()}>Use {fmt(rec.pendingCalibration.offsetMs)}</button>
          <button class="link small" onclick={() => rec.dismissCalibration()}>Keep {fmt(rec.defaultOffset)}</button>
        </div>
      {/if}
      <details class="hint small">
        <summary>How to calibrate</summary>
        <ol>
          <li>Play {PRODUCT_NAME} through the same interface you record with (it's the Windows output device), at a normal volume.</li>
          <li>Connect the interface's output to its input with a cable. No cable: hold the headphones against the guitar's pickup, guitar volume up.</li>
          <li>Press Calibrate and keep quiet for 6 seconds while 10 clicks play.</li>
          <li>Run it twice: the two results should agree within 1 ms. A spread over 2 ms means the path is noisy; a cable fixes that.</li>
        </ol>
        It sets the starting offset for new takes on this input; each take's offset slider still overrides it. Calibrate again after changing
        the interface's buffer size or sample rate.
      </details>
      {#if app.inBrowser}
        <p class="hint small" data-testid="browser-recording-note">
          In the browser, recording goes through the browser's own audio path: expect more delay than the desktop app (calibrate, and the
          offset takes care of it), and no choice of audio driver or buffer size. On a Mac, the input and its sample rate are set in
          Audio MIDI Setup.
        </p>
      {/if}
    </section>

    <section>
      <h3>Export {rec.exportExt.toUpperCase()}</h3>
      <div class="row">
        <label class="check small inline"><input type="checkbox" bind:checked={rec.exportTracks} disabled={!!rec.exporting} /> Each track</label>
        <label class="check small inline"><input type="checkbox" bind:checked={rec.exportMix} disabled={!!rec.exporting} /> Mix</label>
        <button
          class="export"
          disabled={!!rec.exporting || busy || (!rec.exportTracks && !rec.exportMix)}
          onclick={() => void rec.exportWav()}
          title="48 kHz 24-bit {rec.exportExt.toUpperCase()} files that start at the song's start">Export</button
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
</div>

<style>
  .rec {
    position: absolute;
    top: 44px;
    right: 12px;
    z-index: 30;
    width: 340px;
    max-height: calc(100% - 56px);
    overflow-y: auto;
    padding: 12px 14px;
    box-sizing: border-box;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: 0 12px 32px rgb(0 0 0 / 40%);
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
  .meter-row {
    gap: 8px;
  }
  .meter {
    position: relative;
    flex: 1;
    height: 10px;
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
  .meter .hold,
  .meter .tick {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    margin-left: -1px;
  }
  .meter .hold {
    background: var(--text);
  }
  .meter .tick {
    background: var(--border);
    opacity: 0.8;
  }
  .db {
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    min-width: 42px;
    text-align: right;
  }
  .clip-light {
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.04em;
    padding: 2px 6px;
    border-radius: 4px;
    border: 1px solid var(--border);
    background: transparent;
    color: var(--text-dim);
  }
  .clip-light.on {
    background: var(--danger);
    border-color: var(--danger);
    color: #fff;
  }
  .inputs {
    display: flex;
    gap: 4px;
    margin-top: 6px;
    flex-wrap: wrap;
  }
  .inputs .in {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 2px 3px;
    border: 1px solid transparent;
    border-radius: 4px;
    background: transparent;
    color: var(--text-dim);
    font-size: 10px;
  }
  .inputs .in.picked {
    border-color: var(--accent);
    color: var(--text);
  }
  .inputs .vbar {
    display: flex;
    align-items: flex-end;
    width: 8px;
    height: 28px;
    border-radius: 2px;
    background: var(--surface2);
    overflow: hidden;
  }
  .inputs .vbar span {
    width: 100%;
    background: var(--accent);
  }
  .inputs .in.hot .vbar span {
    background: var(--danger);
  }
  .test {
    margin-top: 8px;
  }
  .test p {
    margin: 0 0 6px;
  }
  .test .result {
    color: var(--warning, var(--danger));
  }
  .test .result.ok {
    color: var(--text);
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
  /* Still a square: it says recording without blinking. */
  .record.still.live .dot {
    animation: none;
  }
  @keyframes blink {
    to {
      visibility: hidden;
    }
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
  .link {
    background: none;
    border: none;
    padding: 2px 0;
    color: var(--accent);
    cursor: pointer;
  }
</style>
