<script lang="ts">
  import { GUITAR_TUNINGS } from '@fretline/song-core';
  import { onDestroy } from 'svelte';
  import { claudeCodeCommand, claudeDesktopSnippet, serverState, type ConnectInfo } from '../runtime/connect.ts';
  import type { App } from '../app.svelte.ts';
  import type { AdvanceRule, OnBad, OnTarget } from '../practice/speedTrainer.ts';
  import { DAILY_MINUTES_RANGE, LATENCY_RANGE, TRAINER_N_RANGE, TRAINER_PERCENT_RANGE, TRAINER_STEP_RANGE, type TrainerSettings } from '../settings/settings.ts';
  import { BUILTIN_SOUNDFONT, PACK, soundFontLabel } from '../player/soundfonts.ts';
  import { ACTION_LABELS, ACTIONS, bindingLabel, bindingOf, DEFAULT_SHORTCUTS, type Action } from '../shortcuts/shortcuts.ts';

  let { app }: { app: App } = $props();
  let dialog: HTMLDialogElement;
  let sfInput: HTMLInputElement;
  const hasPack = $derived(app.soundFontFiles.some((f) => f.name === PACK.file));
  const mb = (bytes: number) => (bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0);

  $effect(() => {
    if (app.settingsOpen && !dialog.open) dialog.showModal();
    if (!app.settingsOpen && dialog.open) dialog.close();
  });

  // ── Latency calibration: a click every beat and a flash drawn at
  //    (audio time − offset). Nudge the offset until they line up.
  let calibrating = $state(false);
  let flash: HTMLDivElement | undefined = $state();
  let ctx: AudioContext | null = null;
  let raf = 0;
  let timer = 0;
  const BEAT = 0.5; // 120 BPM

  function startCalibration() {
    ctx = new AudioContext();
    const start = ctx.currentTime + 0.2;
    let next = 0;
    const schedule = () => {
      if (!ctx) return;
      while (start + next * BEAT < ctx.currentTime + 0.3) {
        const t = start + next * BEAT;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = next % 4 === 0 ? 1500 : 1000;
        gain.gain.setValueAtTime(0.5, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.06);
        next++;
      }
    };
    timer = window.setInterval(schedule, 50);
    schedule();
    const draw = () => {
      raf = requestAnimationFrame(draw);
      if (!ctx || !flash) return;
      const latency = (ctx.outputLatency || 0) + (ctx.baseLatency || 0) + app.settings.audio.latencyOffsetMs / 1000;
      const shown = ctx.currentTime - latency - start;
      const phase = shown < 0 ? 1 : (shown % BEAT) / BEAT;
      flash.style.opacity = phase < 0.12 ? '1' : '0.08';
    };
    draw();
    calibrating = true;
  }

  function stopCalibration() {
    clearInterval(timer);
    cancelAnimationFrame(raf);
    void ctx?.close();
    ctx = null;
    calibrating = false;
  }
  onDestroy(stopCalibration);

  // ── Shortcut remapping ─────────────────────────────────────────────────
  let capturing = $state<Action | null>(null);
  function capture(e: KeyboardEvent, action: Action) {
    if (capturing !== action) return;
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const binding = e.code === 'Escape' ? null : bindingOf(e);
    app.updateSettings((s) => {
      if (binding === null || binding === DEFAULT_SHORTCUTS[action]) delete s.shortcuts[action];
      else s.shortcuts[action] = binding;
    });
    capturing = null;
  }

  const labels = ACTION_LABELS;
  const listed = ACTIONS.filter((a) => labels[a]);
  const key = (a: Action) => bindingLabel(app.settings.shortcuts[a] ?? DEFAULT_SHORTCUTS[a]);

  // ── Speed trainer ──────────────────────────────────────────────────────
  const tr = $derived(app.settings.practice.trainer);
  type NumericTrainerKey = 'startPercent' | 'targetPercent' | 'step' | 'n';
  function setTrainer(k: NumericTrainerKey, e: Event) {
    const v = Number((e.currentTarget as HTMLInputElement).value);
    if (!Number.isFinite(v)) return;
    // mergeSettings clamps and rounds.
    app.updateSettings((s) => ((s.practice.trainer as TrainerSettings)[k] = v));
  }

  // ── Connect to Claude ──────────────────────────────────────────────────
  let connect = $state<ConnectInfo | null>(null);
  let copied = $state<string | null>(null);
  let busy = $state<'extension' | 'server' | null>(null);
  let claudeError = $state<string | null>(null);
  $effect(() => {
    if (app.settingsOpen && !connect) void app.claude?.connectInfo().then((i) => (connect = i));
  });
  const server = $derived(connect ? serverState(connect) : 'missing');
  const tunings = $derived(
    Object.keys(GUITAR_TUNINGS).includes(app.settings.claude.defaultTuning)
      ? Object.keys(GUITAR_TUNINGS)
      : [app.settings.claude.defaultTuning, ...Object.keys(GUITAR_TUNINGS)],
  );
  async function claudeAction(what: 'extension' | 'server') {
    const claude = app.claude;
    if (!claude || busy) return;
    busy = what;
    claudeError = null;
    try {
      if (what === 'extension') await claude.openClaudeExtension();
      else connect = await claude.installServer();
    } catch (e) {
      claudeError = String(e);
    } finally {
      busy = null;
    }
  }
  async function copy(what: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      copied = what;
      setTimeout(() => (copied = copied === what ? null : copied), 1500);
    } catch {
      app.notify('Copy failed; select the text and copy it by hand.');
    }
  }

  function close() {
    stopCalibration();
    capturing = null;
    app.settingsOpen = false;
  }
</script>

<dialog bind:this={dialog} onclose={close} onkeydown={(e) => e.stopPropagation()}>
  <header>
    <h2>Settings</h2>
    <button class="ghost" onclick={close} aria-label="Close">×</button>
  </header>

  <section>
    <h3>Display</h3>
    <label>
      Theme
      <select value={app.settings.theme} onchange={(e) => app.setTheme(e.currentTarget.value as 'dark' | 'light')}>
        <option value="dark">Dark</option>
        <option value="light">Light</option>
      </select>
    </label>
    <label>
      Default view
      <select
        value={app.settings.display.defaultView}
        onchange={(e) => app.updateSettings((s) => (s.display.defaultView = e.currentTarget.value as 'page' | 'horizontal'))}
      >
        <option value="page">Page</option>
        <option value="horizontal">Horizontal</option>
      </select>
    </label>
    <label class="check">
      <input
        type="checkbox"
        checked={app.settings.display.reducedMotion}
        onchange={(e) => app.updateSettings((s) => (s.display.reducedMotion = e.currentTarget.checked))}
      />
      Reduced motion (no smooth scrolling)
    </label>
    <label class="check">
      <input
        type="checkbox"
        checked={app.settings.library.showExamples}
        onchange={(e) => app.updateSettings((s) => (s.library.showExamples = e.currentTarget.checked))}
      />
      Show the example songs in the library
    </label>
  </section>

  <section>
    <h3>Audio</h3>
    <label>
      Sounds
      <select value={app.settings.audio.soundFont} onchange={(e) => void app.setSoundFont(e.currentTarget.value)} aria-label="Sounds">
        <option value={BUILTIN_SOUNDFONT}>{soundFontLabel(BUILTIN_SOUNDFONT)}, 1.3 MB</option>
        {#each app.soundFontFiles as f (f.name)}
          <option value={f.name}>{soundFontLabel(f.name)}, {mb(f.size)} MB</option>
        {/each}
      </select>
    </label>
    <div class="buttons">
      {#if app.soundFonts.downloadPack && !hasPack}
        <button disabled={app.packProgress !== null} onclick={() => void app.downloadSoundPack()}>
          {app.packProgress !== null ? `Downloading… ${Math.round(app.packProgress * 100)} %` : `Download better sounds (${PACK.sizeMb} MB)`}
        </button>
      {/if}
      <button onclick={() => sfInput.click()}>Add a SoundFont…</button>
      {#if app.settings.audio.soundFont !== BUILTIN_SOUNDFONT}
        <button onclick={() => void app.removeSoundFont(app.settings.audio.soundFont)}>Remove this one</button>
      {/if}
      <input
        type="file"
        accept=".sf2,.sf3"
        hidden
        bind:this={sfInput}
        onchange={(e) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (f) void app.addSoundFont(f);
        }}
      />
    </div>
    <p class="hint">
      The better sounds are GeneralUser GS by S. Christian Collins: fuller guitars, basses and drums. Any General MIDI SoundFont (.sf2 or
      .sf3) works too; every track's sound comes from it.
    </p>
    <label>
      Master volume: {Math.round(app.settings.audio.masterVolume * 100)} %
      <input
        type="range"
        min="0"
        max="1"
        step="0.05"
        value={app.settings.audio.masterVolume}
        oninput={(e) => app.updateSettings((s) => (s.audio.masterVolume = Number(e.currentTarget.value)))}
      />
    </label>
    <label>
      Reverb: {app.settings.audio.reverb === 0 ? 'off' : `${Math.round(app.settings.audio.reverb * 100)} %`}
      <input
        type="range"
        min="0"
        max="1"
        step="0.05"
        value={app.settings.audio.reverb}
        oninput={(e) => app.updateSettings((s) => (s.audio.reverb = Number(e.currentTarget.value)))}
        aria-label="Reverb"
      />
    </label>
    <label>
      Metronome volume: {Math.round(app.settings.audio.metronomeVolume * 100)} %
      <input
        type="range"
        min="0.1"
        max="2"
        step="0.1"
        value={app.settings.audio.metronomeVolume}
        oninput={(e) => app.updateSettings((s) => (s.audio.metronomeVolume = Number(e.currentTarget.value)))}
      />
    </label>
    <label>
      Extra latency offset: {app.settings.audio.latencyOffsetMs} ms
      <input
        type="range"
        min={LATENCY_RANGE[0]}
        max={LATENCY_RANGE[1]}
        step="1"
        value={app.settings.audio.latencyOffsetMs}
        oninput={(e) => app.updateSettings((s) => (s.audio.latencyOffsetMs = Number(e.currentTarget.value)))}
      />
    </label>
    <div class="calibrate">
      <div class="flash" bind:this={flash}></div>
      <p>
        Your audio device reports {app.autoLatencyMs} ms of output latency, which is already applied. This slider adds to it. Start the click,
        then move the slider until the flash lands on each click.
      </p>
      <button onclick={() => (calibrating ? stopCalibration() : startCalibration())}>{calibrating ? 'Stop click' : 'Start click'}</button>
    </div>
  </section>

  <section>
    <h3>Practice</h3>
    <label>
      Count-in when looping
      <select
        value={app.settings.practice.loopCountIn}
        onchange={(e) => app.setLoopCountIn(e.currentTarget.value as 'firstPass' | 'everyPass')}
      >
        <option value="everyPass">Before every pass</option>
        <option value="firstPass">First pass only</option>
      </select>
    </label>
    <label class="check">
      <input
        type="checkbox"
        checked={app.settings.practice.returnToStart}
        onchange={(e) => app.updateSettings((s) => (s.practice.returnToStart = e.currentTarget.checked))}
      />
      Stop returns to where playback started
    </label>
    <label class="check">
      <input
        type="checkbox"
        checked={app.settings.practice.grading}
        onchange={(e) => app.updateSettings((s) => (s.practice.grading = e.currentTarget.checked))}
      />
      Grade loop passes with {key('gradeGood')} / {key('gradeBad')}
    </label>
    <label>
      Daily goal (min, 0 = off)
      <input
        type="number"
        min={DAILY_MINUTES_RANGE[0]}
        max={DAILY_MINUTES_RANGE[1]}
        value={app.settings.practice.dailyMinutes}
        onchange={(e) => app.setDailyMinutes(Number(e.currentTarget.value) || 0)}
      />
    </label>
    <h4>Speed trainer</h4>
    <p class="hint">Start, target and step come from the song when Claude set them; these are the defaults otherwise.</p>
    <label>
      Start %
      <input type="number" min={TRAINER_PERCENT_RANGE[0]} max={TRAINER_PERCENT_RANGE[1]} value={tr.startPercent} onchange={(e) => setTrainer('startPercent', e)} />
    </label>
    <label>
      Target %
      <input type="number" min={TRAINER_PERCENT_RANGE[0]} max={TRAINER_PERCENT_RANGE[1]} value={tr.targetPercent} onchange={(e) => setTrainer('targetPercent', e)} />
    </label>
    <label>
      Step %
      <input type="number" min={TRAINER_STEP_RANGE[0]} max={TRAINER_STEP_RANGE[1]} value={tr.step} onchange={(e) => setTrainer('step', e)} />
    </label>
    <label>
      Speed up
      <select value={tr.advance} onchange={(e) => app.updateSettings((s) => (s.practice.trainer.advance = e.currentTarget.value as AdvanceRule))}>
        <option value="afterNGood">After N good passes</option>
        <option value="everyN">Every N passes</option>
        <option value="everyPass">Every pass</option>
      </select>
    </label>
    {#if tr.advance !== 'everyPass'}
      <label>
        N
        <input type="number" min={TRAINER_N_RANGE[0]} max={TRAINER_N_RANGE[1]} value={tr.n} onchange={(e) => setTrainer('n', e)} />
      </label>
    {/if}
    <label>
      On a bad pass
      <select value={tr.onBad} onchange={(e) => app.updateSettings((s) => (s.practice.trainer.onBad = e.currentTarget.value as OnBad))}>
        <option value="hold">Hold speed</option>
        <option value="stepBack">Step back</option>
      </select>
    </label>
    <label>
      At target
      <select value={tr.onTarget} onchange={(e) => app.updateSettings((s) => (s.practice.trainer.onTarget = e.currentTarget.value as OnTarget))}>
        <option value="keep">Keep looping</option>
        <option value="push">Push one step beyond</option>
        <option value="stop">Stop</option>
      </select>
    </label>
  </section>

  <section>
    <h3>Claude</h3>
    <label>
      Default tuning for new songs
      <select
        value={app.settings.claude.defaultTuning}
        onchange={(e) => app.updateSettings((s) => (s.claude.defaultTuning = e.currentTarget.value))}
      >
        {#each tunings as name (name)}
          <option value={name}>{name}</option>
        {/each}
      </select>
    </label>
    {#if connect}
      <p class="hint">
        <strong>Claude Desktop:</strong> installs the Fretline extension (under 1 MB). Claude Desktop asks you to confirm and runs it with
        its own Node.js, so nothing else is needed.
      </p>
      <div>
        <button onclick={() => claudeAction('extension')} disabled={busy !== null}>
          {busy === 'extension' ? 'Downloading…' : 'Install in Claude Desktop'}
        </button>
      </div>
      {#if connect.fretlineHome}
        <p class="warn">
          The extension uses the default library folder, not FRETLINE_HOME. Download the server below and use the manual config instead.
        </p>
      {/if}
      <p class="hint">
        <strong>Claude Code</strong> and other clients: download the server (about 55 MB, it carries its own runtime), then run the
        command in a terminal.
      </p>
      {#if server !== 'current'}
        <div>
          <button onclick={() => claudeAction('server')} disabled={busy !== null}>
            {busy === 'server' ? 'Downloading…' : server === 'outdated' ? 'Update server' : 'Download server'}
          </button>
          {#if server === 'outdated'}
            <span class="hint">Installed {connect.installedVersion}, app {connect.appVersion}.</span>
          {/if}
        </div>
      {/if}
      {#if server !== 'missing'}
        <div class="snippet">
          <pre class="wrap">{claudeCodeCommand(connect)}</pre>
          <button onclick={() => copy('code', claudeCodeCommand(connect!))}>{copied === 'code' ? 'Copied' : 'Copy'}</button>
        </div>
        <details>
          <summary class="hint">Claude Desktop without the extension</summary>
          <p class="hint">
            Add this to <code>claude_desktop_config.json</code> (Claude Desktop → Settings → Developer → Edit Config), merged into any
            existing <code>mcpServers</code>, then restart Claude Desktop.
          </p>
          <div class="snippet">
            <pre>{claudeDesktopSnippet(connect)}</pre>
            <button onclick={() => copy('desktop', claudeDesktopSnippet(connect!))}>{copied === 'desktop' ? 'Copied' : 'Copy'}</button>
          </div>
        </details>
      {/if}
      {#if claudeError}
        <p class="warn">{claudeError}</p>
      {/if}
      <p class="hint">
        Library folder: <code>{connect.dataDir}</code>. Downloads come from the Fretline v{connect.appVersion}
        release on GitHub and are checked against its checksums.
      </p>
    {:else}
      <p class="hint">Connecting Claude needs the desktop app.</p>
    {/if}
  </section>

  {#if app.updater}
    <section>
      <h3>Updates</h3>
      <label class="check">
        <input
          type="checkbox"
          checked={app.settings.updates.checkAtStartup}
          onchange={(e) => app.updateSettings((s) => (s.updates.checkAtStartup = e.currentTarget.checked))}
        />
        Check for updates at startup
      </label>
      <div>
        <button onclick={() => app.checkForUpdates(true)} disabled={app.updateStatus !== 'idle'}>
          {app.updateStatus === 'checking' ? 'Checking…' : 'Check now'}
        </button>
        {#if connect}
          <span class="hint">Version {connect.appVersion}</span>
        {/if}
      </div>
      {#if app.updateError && !app.update}
        <p class="warn">{app.updateError}</p>
      {/if}
      <p class="hint">
        Updates come from Fretline's GitHub releases and are installed only if they carry the release signature. A downloaded Claude
        server (MCP) is updated with the app; the Claude Desktop extension is not, so install it again from the new version.
      </p>
    </section>
  {/if}

  <section>
    <h3>Shortcuts</h3>
    <p class="hint">Click a shortcut, then press the new key. Esc resets it to the default.</p>
    <div class="keys">
      {#each listed as a (a)}
        <span>{labels[a]}</span>
        <button
          class="key"
          class:capturing={capturing === a}
          onclick={() => (capturing = a)}
          onkeydown={(e) => capture(e, a)}
          aria-label={capturing === a ? `${labels[a]}: press a key` : `${labels[a]}: ${key(a)}`}
        >
          {capturing === a ? 'Press a key…' : bindingLabel(app.settings.shortcuts[a] ?? DEFAULT_SHORTCUTS[a])}
        </button>
      {/each}
    </div>
    <p class="hint">1–8 solo a track, Shift+1–8 mute it.</p>
  </section>
</dialog>

<style>
  dialog {
    width: min(560px, 92vw);
    max-height: 86vh;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--surface);
    color: var(--text);
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.5);
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border);
    position: sticky;
    top: 0;
    background: var(--surface);
  }
  h2 {
    margin: 0;
    font-size: 16px;
  }
  h3 {
    margin: 0 0 8px;
    font-size: 13px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-dim);
  }
  section {
    padding: 12px 16px;
    border-bottom: 1px solid var(--border);
    display: grid;
    gap: 10px;
  }
  label {
    display: grid;
    grid-template-columns: 1fr 1.2fr;
    align-items: center;
    gap: 12px;
  }
  label.check {
    display: flex;
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  h4 {
    margin: 6px 0 0;
    font-size: 13px;
  }
  .calibrate {
    display: grid;
    grid-template-columns: 48px 1fr auto;
    gap: 12px;
    align-items: center;
  }
  .calibrate p,
  .hint {
    margin: 0;
    font-size: 12px;
    color: var(--text-dim);
  }
  .warn {
    margin: 0;
    font-size: 12px;
    color: var(--danger);
  }
  .snippet {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 8px;
    align-items: start;
  }
  .snippet pre {
    margin: 0;
    padding: 8px;
    overflow-x: auto;
    border: 1px solid var(--border);
    border-radius: 6px;
    font-family: var(--mono);
    font-size: 11px;
    user-select: text;
    white-space: pre;
  }
  .snippet pre.wrap {
    white-space: pre-wrap;
    word-break: break-all;
  }
  code {
    font-family: var(--mono);
    font-size: 11px;
    word-break: break-all;
  }
  .flash {
    width: 48px;
    height: 48px;
    border-radius: 8px;
    background: var(--accent);
    opacity: 0.08;
  }
  .keys {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 4px 12px;
    align-items: center;
  }
  .key {
    min-width: 110px;
    font-family: var(--mono);
    font-size: 12px;
  }
  .key.capturing {
    border-color: var(--accent);
  }
</style>
