<script lang="ts" module>
  export type SettingsSection =
    | 'general'
    | 'audio'
    | 'practice'
    | 'backup'
    | 'claude'
    | 'account'
    | 'sharing'
    | 'shortcuts'
    | 'updates'
    | 'help'
    | 'about';
  /** The dialog reopens on the section used last (for this run of the app). */
  let lastSection: SettingsSection = 'general';
</script>

<script lang="ts">
  import { GUITAR_TUNINGS, PROFILE_COLORS } from '@fretline/song-core';
  import { onDestroy } from 'svelte';
  import {
    claudeCodeCommand,
    claudeDesktopSnippet,
    outdatedAdvice,
    outdatedClients,
    serverState,
    type ConnectInfo,
    type ExtensionResult,
  } from '../runtime/connect.ts';
  import AboutSection from './AboutSection.svelte';
  import BackupSection from './BackupSection.svelte';
  import ExtensionHelp from './ExtensionHelp.svelte';
  import HelpSection from './HelpSection.svelte';
  import type { App } from '../app.svelte.ts';
  import { checkoutUrl, manageUrl, type Plan } from '../account/checkout.ts';
  import { DEFAULT_SYNC_SERVER } from '../shared/client.ts';
  import type { AdvanceRule, OnBad, OnTarget } from '../practice/speedTrainer.ts';
  import { DAILY_MINUTES_RANGE, LATENCY_RANGE, TRAINER_N_RANGE, TRAINER_PERCENT_RANGE, TRAINER_STEP_RANGE, type ExportFormat, type TrainerSettings } from '../settings/settings.ts';
  import { BUILTIN_SOUNDFONT, PACK, soundFontLabel } from '../player/soundfonts.ts';
  import { ACTION_GROUPS, ACTION_LABELS, ACTIONS, bindingLabel, bindingOf, DEFAULT_SHORTCUTS, type Action } from '../shortcuts/shortcuts.ts';
  import { PRODUCT_NAME } from '../product.ts';

  let { app }: { app: App } = $props();
  let dialog: HTMLDialogElement;
  let sfInput = $state<HTMLInputElement>();
  const hasPack = $derived(app.soundFontFiles.some((f) => f.name === PACK.file));
  const mb = (bytes: number) => (bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0);

  $effect(() => {
    if (app.settingsOpen) void app.rec?.loadDefaultExportFolder();
  });

  $effect(() => {
    if (app.settingsOpen && !dialog.open) dialog.showModal();
    if (!app.settingsOpen && dialog.open) dialog.close();
  });

  // ── Sections ───────────────────────────────────────────────────────────
  const ICONS: Record<SettingsSection, string> = {
    general: 'M4 6h16M4 12h16M4 18h10',
    audio: 'M11 5 6 9H3v6h3l5 4V5zM16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12',
    practice: 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
    backup: 'M12 3v12M7 10l5 5 5-5M4 17v3h16v-3',
    claude: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6',
    account: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
    sharing: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 19a6 6 0 0 1 12 0M16 6a3 3 0 0 1 0 5M18 14a5 5 0 0 1 3 5',
    shortcuts: 'M3 7h18v10H3zM7 11h1M11 11h1M15 11h1M8 14h8',
    updates: 'M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5',
    help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17h.01',
    about: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v6M12 7.5v.5',
  };
  const NAMES: Record<SettingsSection, string> = {
    general: 'General',
    audio: 'Audio',
    practice: 'Practice',
    backup: 'Backup',
    claude: 'Claude',
    account: 'Account',
    sharing: 'Sharing',
    shortcuts: 'Shortcuts',
    updates: 'Updates',
    help: 'Help',
    about: 'About',
  };
  const sections = $derived(
    (['general', 'audio', 'practice', 'backup', 'claude', 'account', 'sharing', 'shortcuts', 'updates', 'help', 'about'] as const).filter(
      // Claude stays listed in the browser build, to say why it can't connect there.
      (s) => (s !== 'updates' || app.updater) && (s !== 'backup' || app.backup),
    ),
  );
  let section = $state<SettingsSection>(lastSection);
  // Account forms (docs/28 §10).
  const account = $derived(app.account);
  const cloud = $derived(app.cloudBackup);
  const fmtBytes = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
  let accountEmail = $state('');
  let accountCode = $state('');
  let deleteCode = $state('');
  const fmtDate = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const plan = $derived.by(() => {
    const bands = account.bandsUntil && account.bandsUntil > Date.now() ? `Bands until ${fmtDate(account.bandsUntil)}` : '';
    return [account.pro ? 'Pro' : '', bands].filter(Boolean).join(' · ') || 'Free';
  });
  $effect(() => {
    if (current === 'account' && account.status === 'signedIn') void account.refresh(true);
  });
  // Buying and managing the plan (docs/31): the checkout opens in the browser; coming back to the
  // window fetches the new certificate.
  const bandsActive = $derived(account.bandsUntil !== null && account.bandsUntil > Date.now());
  function buy(p: Plan) {
    const id = account.accountId;
    if (id) void account.openPage(checkoutUrl(p, id));
  }
  function manage() {
    const id = account.accountId;
    if (id) void account.openPage(manageUrl(id), false);
  }
  const current = $derived(sections.includes(section) ? section : 'general');
  function go(s: SettingsSection) {
    if (s !== 'audio') closeCalibration();
    capturing = null;
    section = lastSection = s;
  }

  // ── Latency calibration: a click every beat and a flash drawn at
  //    (audio time − offset). Nudge the offset until they line up.
  let calibrationOpen = $state(false);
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
  function closeCalibration() {
    stopCalibration();
    calibrationOpen = false;
  }
  onDestroy(stopCalibration);
  const signed = (ms: number) => (ms > 0 ? `+${ms}` : `${ms}`);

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
  const key = (a: Action) => bindingLabel(app.settings.shortcuts[a] ?? DEFAULT_SHORTCUTS[a]);
  // The cheat sheet's groups, plus any labelled action they leave out.
  const grouped = new Set(ACTION_GROUPS.flatMap((g) => g.actions));
  const others = ACTIONS.filter((a) => labels[a] && !grouped.has(a));
  const GROUPS = others.length ? [...ACTION_GROUPS, { name: 'Other', actions: others }] : ACTION_GROUPS;
  let filter = $state('');
  const shownGroups = $derived.by(() => {
    const q = filter.trim().toLowerCase();
    return GROUPS.map((g) => ({
      name: g.name,
      actions: g.actions.filter((a) => labels[a] && (!q || labels[a]!.toLowerCase().includes(q) || key(a).toLowerCase().includes(q))),
    })).filter((g) => g.actions.length);
  });
  const customised = $derived(Object.keys(app.settings.shortcuts).length > 0);
  function resetShortcuts() {
    capturing = null;
    app.updateSettings((s) => (s.shortcuts = {}));
  }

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
  let extension = $state<ExtensionResult | null>(null);
  // Fetched on every open: which server versions Claude apps use changes while the app runs.
  $effect(() => {
    if (app.settingsOpen) void app.claude?.connectInfo().then((i) => (connect = i));
  });
  $effect(() => {
    if (app.settingsOpen && app.settingsPage) {
      go(app.settingsPage);
      app.settingsPage = null;
    }
  });
  const outdated = $derived(connect ? outdatedClients(connect) : []);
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
      if (what === 'extension') extension = await claude.openClaudeExtension();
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
    closeCalibration();
    capturing = null;
    app.settingsOpen = false;
  }
</script>

{#snippet toggle(label: string, checked: boolean, set: (v: boolean) => void, sub?: string)}
  <label class="row">
    <span class="text">
      <span class="lbl">{label}</span>
      {#if sub}<span class="sub">{sub}</span>{/if}
    </span>
    <input type="checkbox" role="switch" class="switch" {checked} onchange={(e) => set(e.currentTarget.checked)} />
  </label>
{/snippet}

{#snippet slider(label: string, value: number, min: number, max: number, step: number, shown: string, set: (v: number) => void, sub?: string)}
  <label class="row">
    <span class="text">
      <span class="lbl">{label}</span>
      {#if sub}<span class="sub">{sub}</span>{/if}
    </span>
    <span class="control">
      <input type="range" {min} {max} {step} {value} oninput={(e) => set(Number(e.currentTarget.value))} aria-label={label} />
      <output class="value">{shown}</output>
    </span>
  </label>
{/snippet}

<dialog bind:this={dialog} onclose={close} onkeydown={(e) => e.stopPropagation()} aria-labelledby="settings-title">
  <nav aria-label="Settings sections">
    <h2 id="settings-title">Settings</h2>
    {#each sections as s (s)}
      <button class="nav" class:on={current === s} aria-current={current === s ? 'page' : undefined} onclick={() => go(s)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[s]} /></svg>
        {NAMES[s]}
      </button>
    {/each}
    <div class="grow"></div>
    {#if connect}<span class="version">{PRODUCT_NAME} {connect.appVersion}</span>{/if}
  </nav>

  <div class="main">
    <header>
      <h3>{NAMES[current]}</h3>
      <button class="ghost close" onclick={close} aria-label="Close">×</button>
    </header>

    <div class="body" data-section={current}>
      {#if current === 'general'}
        <h4>Appearance</h4>
        <div class="row">
          <span class="lbl" id="theme-label">Theme</span>
          <div class="segmented" role="group" aria-labelledby="theme-label">
            {#each [['dark', 'Dark'], ['light', 'Light']] as const as [v, l] (v)}
              <button class:on={app.settings.theme === v} aria-pressed={app.settings.theme === v} onclick={() => app.setTheme(v)}>{l}</button>
            {/each}
          </div>
        </div>
        <div class="row">
          <span class="text">
            <span class="lbl" id="view-label">Default view</span>
            <span class="sub">How a song opens. The top bar switches it any time.</span>
          </span>
          <div class="segmented" role="group" aria-labelledby="view-label">
            {#each [['page', 'Page'], ['horizontal', 'Strip'], ['highway', 'Highway']] as const as [v, l] (v)}
              <button
                class:on={app.settings.display.defaultView === v}
                aria-pressed={app.settings.display.defaultView === v}
                onclick={() => app.updateSettings((s) => (s.display.defaultView = v))}>{l}</button
              >
            {/each}
          </div>
        </div>
        {@render toggle(
          'Reduced motion',
          app.settings.display.reducedMotion,
          (v) => app.updateSettings((s) => (s.display.reducedMotion = v)),
          'Follows playback a page at a time instead of scrolling continuously, and drops other animation. Follows your system setting too.',
        )}
        {#if app.rec}
          {@const rec = app.rec}
          {@const folder = app.settings.recording.exportFolder}
          <h4>Exports</h4>
          {#if rec.canPickFolder}
          <div class="row">
            <span class="text">
              <span class="lbl">Export folder</span>
              <span class="sub" title={folder ?? rec.defaultExportFolder ?? ''}>
                {folder ?? rec.defaultExportFolder ?? `Downloads\\${PRODUCT_NAME}`}{folder ? '' : ' (default)'}
              </span>
            </span>
            <span class="actions">
              <button onclick={() => void rec.chooseExportFolder()}>Choose…</button>
              {#if folder}<button onclick={() => rec.resetExportFolder()}>Reset</button>{/if}
            </span>
          </div>
          {/if}
          {#if rec.canFlac}
          <label class="row">
            <span class="text">
              <span class="lbl">Export format</span>
              <span class="sub">FLAC is lossless and about half the size. WAV opens everywhere.</span>
            </span>
            <select
              value={app.settings.recording.exportFormat}
              onchange={(e) => app.updateSettings((s) => (s.recording.exportFormat = e.currentTarget.value as ExportFormat))}
              aria-label="Export format"
            >
              <option value="wav">WAV (24-bit)</option>
              <option value="flac">FLAC (24-bit)</option>
            </select>
          </label>
          {/if}
        {/if}
        <h4>Views</h4>
        {@render toggle(
          'Fretboard panel',
          app.settings.display.fretboard,
          (v) => app.updateSettings((s) => (s.display.fretboard = v)),
          'Shows the current and next notes on a neck under the score (F).',
        )}
        {@render toggle(
          'String colours in the tab',
          app.settings.display.tabStringColors,
          (v) => app.updateSettings((s) => (s.display.tabStringColors = v)),
          'Fret numbers take the colour of their string, matching the fretboard and highway.',
        )}
        <h4>Editor</h4>
        {@render toggle(
          'Tab editor',
          app.settings.display.tabEditor,
          (v) => app.updateSettings((s) => (s.display.tabEditor = v)),
          `Adds an Edit button (E) and New song for ${PRODUCT_NAME} songs. Edits save automatically.`,
        )}
        {@render toggle(
          'Hear notes as you type them',
          app.settings.display.editorHearNotes,
          (v) => app.updateSettings((s) => (s.display.editorHearNotes = v)),
          'Plays the beat under the caret after you type a fret, hit or note, or step onto it with Alt+← →.',
        )}
        {@render toggle(
          'Key hints on a new song',
          app.settings.display.editorHint,
          (v) => app.updateSettings((s) => (s.display.editorHint = v)),
          'Shows the main editor keys above a song that has no notes yet.',
        )}
        <h4>Experimental</h4>
        {@render toggle(
          'Harmonize',
          app.settings.display.harmonize,
          (v) => app.updateSettings((s) => (s.display.harmonize = v)),
          'Adds Harmonize to the tab editor: writes a harmony line (thirds, fifths, …) for the bars you select, on a new or an existing track.',
        )}
        {@render toggle(
          'Transcribe takes to tab',
          app.settings.display.transcription,
          (v) => app.updateSettings((s) => (s.display.transcription = v)),
          'Adds Transcribe to tab on recorded takes. Rough drafts only; the results are often wrong.',
        )}
        <h4>Library</h4>
        {@render toggle('Show the demo songs', app.settings.library.showExamples, (v) =>
          app.updateSettings((s) => (s.library.showExamples = v)),
        )}
        {@render toggle(
          'Loop and speed tips',
          app.settings.display.practiceHint,
          (v) => app.updateSettings((s) => (s.display.practiceHint = v)),
          'Shows how to loop a part and slow it down above the score, until you have done it once or press Got it.',
        )}
        <h4>Developer</h4>
        {@render toggle(
          'Show test songs',
          app.settings.library.showTestSongs,
          (v) => app.updateSettings((s) => (s.library.showTestSongs = v)),
          'Lists the technique sheets the app is tested with (All Techniques, Minimal, Tuplets and Dots, …) among the demo songs.',
        )}
      {:else if current === 'audio'}
        <h4>Sounds</h4>
        <div class="sounds" role="radiogroup" aria-label="Sounds">
          <div class="sound" class:on={app.settings.audio.soundFont === BUILTIN_SOUNDFONT}>
            <label class="name">
              <input
                type="radio"
                name="soundfont"
                checked={app.settings.audio.soundFont === BUILTIN_SOUNDFONT}
                onchange={() => void app.setSoundFont(BUILTIN_SOUNDFONT)}
              />
              {soundFontLabel(BUILTIN_SOUNDFONT)} <span class="sub">· 1.3 MB</span>
            </label>
          </div>
          {#each app.soundFontFiles as f (f.name)}
            <div class="sound" class:on={app.settings.audio.soundFont === f.name}>
              <label class="name">
                <input type="radio" name="soundfont" checked={app.settings.audio.soundFont === f.name} onchange={() => void app.setSoundFont(f.name)} />
                {soundFontLabel(f.name)} <span class="sub">· {mb(f.size)} MB</span>
              </label>
              <button class="small" onclick={() => void app.removeSoundFont(f.name)} aria-label={`Remove ${soundFontLabel(f.name)}`}>Remove</button>
            </div>
          {/each}
          {#if app.soundFonts.downloadPack && !hasPack}
            <div class="sound">
              <span class="name"><span>Better sounds <span class="sub">· GeneralUser GS by S. Christian Collins · {PACK.sizeMb} MB</span></span></span>
              <button class="small" disabled={app.packProgress !== null} onclick={() => void app.downloadSoundPack()}>
                {app.packProgress !== null ? `Downloading… ${Math.round(app.packProgress * 100)} %` : `Download better sounds (${PACK.sizeMb} MB)`}
              </button>
            </div>
          {/if}
        </div>
        <div class="inline">
          <button onclick={() => sfInput?.click()}>Add a SoundFont…</button>
          <span class="sub">Any General MIDI .sf2 or .sf3. Every track's sound comes from it.</span>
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
        <h4>Mix</h4>
        {@render slider('Master volume', app.settings.audio.masterVolume, 0, 1, 0.05, `${Math.round(app.settings.audio.masterVolume * 100)} %`, (v) =>
          app.updateSettings((s) => (s.audio.masterVolume = v)),
        )}
        {@render slider(
          'Metronome volume',
          app.settings.audio.metronomeVolume,
          0.1,
          2,
          0.1,
          `${Math.round(app.settings.audio.metronomeVolume * 100)} %`,
          (v) => app.updateSettings((s) => (s.audio.metronomeVolume = v)),
        )}
        {@render slider(
          'Default reverb',
          app.settings.audio.reverb,
          0,
          1,
          0.05,
          app.settings.audio.reverb === 0 ? 'off' : `${Math.round(app.settings.audio.reverb * 100)} %`,
          (v) => app.updateSettings((s) => (s.audio.reverb = v)),
          'For songs that have no reverb of their own. Set a song\'s reverb, and each track\'s, in Tracks.',
        )}
        {@render toggle(
          'Compressor',
          app.settings.audio.compressor,
          (v) => app.updateSettings((s) => (s.audio.compressor = v)),
          'Evens out loud chords against quiet notes. Gentle, on the whole mix.',
        )}
        {@render toggle(
          'Muted guitar sound',
          app.settings.audio.mutedGuitar,
          (v) => app.updateSettings((s) => (s.audio.mutedGuitar = v)),
          'Palm-muted and dead notes use the muted-guitar sound instead of a shortened open note. Applies when the next song opens.',
        )}
        <h4>Experimental</h4>
        {@render toggle(
          'New audio engine (SpessaSynth)',
          app.settings.audio.experimentalEngine,
          (v) => app.updateSettings((s) => (s.audio.experimentalEngine = v)),
          `Per-track effects, such as the amp sim below. Restart ${PRODUCT_NAME} to switch.`,
        )}
        {#if app.settings.audio.experimentalEngine}
          {@render toggle(
            'Amp sim on distorted guitars',
            app.settings.audio.ampSim,
            (v) => app.updateSettings((s) => (s.audio.ampSim = v)),
            'Plays distortion and overdrive tracks as a clean guitar through an amp and cabinet.',
          )}
        {/if}
        <h4>Timing</h4>
        <div class="row">
          <span class="text">
            <span class="lbl">Latency offset</span>
            <span class="sub">
              Your audio device reports {app.autoLatencyMs} ms, which is already applied. Add more only if the cursor and the sound don't line up.
            </span>
          </span>
          <span class="control">
            <span class="value">{signed(app.settings.audio.latencyOffsetMs)} ms</span>
            <button onclick={() => (calibrationOpen ? closeCalibration() : (calibrationOpen = true))} aria-expanded={calibrationOpen}>
              {calibrationOpen ? 'Done' : 'Calibrate…'}
            </button>
          </span>
        </div>
        {#if calibrationOpen}
          <div class="card calibrate">
            <div class="flash" bind:this={flash}></div>
            <div>
              <p class="sub">Start the click, then move the slider until the flash lands on each click.</p>
              <div class="control">
                <input
                  type="range"
                  min={LATENCY_RANGE[0]}
                  max={LATENCY_RANGE[1]}
                  step="1"
                  value={app.settings.audio.latencyOffsetMs}
                  oninput={(e) => app.updateSettings((s) => (s.audio.latencyOffsetMs = Number(e.currentTarget.value)))}
                  aria-label="Extra latency offset"
                />
                <output class="value">{signed(app.settings.audio.latencyOffsetMs)} ms</output>
                <button onclick={() => (calibrating ? stopCalibration() : startCalibration())}>{calibrating ? 'Stop click' : 'Start click'}</button>
              </div>
            </div>
          </div>
        {/if}
      {:else if current === 'practice'}
        <h4>Looping</h4>
        <div class="row">
          <span class="lbl" id="countin-label">Count-in when looping</span>
          <div class="segmented" role="group" aria-labelledby="countin-label">
            {#each [['everyPass', 'Every pass'], ['firstPass', 'First pass only']] as const as [v, l] (v)}
              <button class:on={app.settings.practice.loopCountIn === v} aria-pressed={app.settings.practice.loopCountIn === v} onclick={() => app.setLoopCountIn(v)}
                >{l}</button
              >
            {/each}
          </div>
        </div>
        {@render toggle(
          'Grade loop passes',
          app.settings.practice.grading,
          (v) => app.updateSettings((s) => (s.practice.grading = v)),
          `Press ${key('gradeGood')} or ${key('gradeBad')} after each pass; the speed trainer uses the grades.`,
        )}
        {@render toggle('Stop returns to where playback started', app.settings.practice.returnToStart, (v) =>
          app.updateSettings((s) => (s.practice.returnToStart = v)),
        )}
        <label class="row">
          <span class="text">
            <span class="lbl">Daily goal</span>
            <span class="sub">Minutes a day, shown in the library. 0 turns it off.</span>
          </span>
          <span class="control">
            <input
              type="number"
              min={DAILY_MINUTES_RANGE[0]}
              max={DAILY_MINUTES_RANGE[1]}
              value={app.settings.practice.dailyMinutes}
              onchange={(e) => app.setDailyMinutes(Number(e.currentTarget.value) || 0)}
              aria-label="Daily goal (min, 0 = off)"
            />
            <span class="sub">min</span>
          </span>
        </label>
        <h4>Speed trainer defaults</h4>
        <p class="sub">Used when the song doesn't set its own start, target and step (Claude usually does).</p>
        <div class="card sentence">
          Start at
          <input type="number" min={TRAINER_PERCENT_RANGE[0]} max={TRAINER_PERCENT_RANGE[1]} value={tr.startPercent} onchange={(e) => setTrainer('startPercent', e)} aria-label="Start %" />
          % and climb to
          <input type="number" min={TRAINER_PERCENT_RANGE[0]} max={TRAINER_PERCENT_RANGE[1]} value={tr.targetPercent} onchange={(e) => setTrainer('targetPercent', e)} aria-label="Target %" />
          % in steps of
          <input type="number" min={TRAINER_STEP_RANGE[0]} max={TRAINER_STEP_RANGE[1]} value={tr.step} onchange={(e) => setTrainer('step', e)} aria-label="Step %" />
          %.<br />
          Speed up
          <select value={tr.advance} onchange={(e) => app.updateSettings((s) => (s.practice.trainer.advance = e.currentTarget.value as AdvanceRule))} aria-label="Speed up">
            <option value="afterNGood">after N good passes</option>
            <option value="everyN">every N passes</option>
            <option value="everyPass">every pass</option>
          </select>{#if tr.advance !== 'everyPass'}, N =
            <input type="number" min={TRAINER_N_RANGE[0]} max={TRAINER_N_RANGE[1]} value={tr.n} onchange={(e) => setTrainer('n', e)} aria-label="N" />{/if}.<br />
          On a bad pass
          <select value={tr.onBad} onchange={(e) => app.updateSettings((s) => (s.practice.trainer.onBad = e.currentTarget.value as OnBad))} aria-label="On a bad pass">
            <option value="hold">hold speed</option>
            <option value="stepBack">step back</option>
          </select>; at the target
          <select value={tr.onTarget} onchange={(e) => app.updateSettings((s) => (s.practice.trainer.onTarget = e.currentTarget.value as OnTarget))} aria-label="At target">
            <option value="keep">keep looping</option>
            <option value="push">push one step beyond</option>
            <option value="stop">stop</option>
          </select>.
        </div>
      {:else if current === 'backup' && app.backup}
        <BackupSection backup={app.backup} />
      {:else if current === 'claude' && !app.claude}
        <p class="sub">Claude can write songs straight into your {PRODUCT_NAME} library, read them back and drive playback.</p>
        <p class="warn-note">
          <strong>Not in the browser version.</strong> Claude talks to {PRODUCT_NAME} through a small server (MCP) running on your computer, and a web
          page can't start one or be reached by it. Connecting Claude needs the {PRODUCT_NAME} desktop app for Windows.
        </p>
        <p class="sub">
          Songs Claude wrote elsewhere still open here: export them as .fretline or Song JSON files and import them into the library.
        </p>
      {:else if current === 'claude'}
        <p class="sub">Let Claude write songs straight into your library. Pick the app you use.</p>
        {#if connect}
          {#each outdated as c (c.client)}
            <p class="warn">{outdatedAdvice(c, connect.appVersion)}</p>
          {/each}
          <div class="card app">
            <div class="text">
              <span class="lbl strong">Claude Desktop</span>
              <span class="sub">Installs the {PRODUCT_NAME} extension (under 1 MB). Claude Desktop asks you to confirm and runs it with its own Node.js.</span>
            </div>
            <button class="primary" onclick={() => claudeAction('extension')} disabled={busy !== null}>
              {busy === 'extension' ? 'Downloading…' : 'Install in Claude Desktop'}
            </button>
          </div>
          {#if extension && app.claude}
            <ExtensionHelp result={extension} claude={app.claude} />
          {/if}
          {#if connect.fretlineHome}
            <p class="warn">The extension uses the default library folder, not FRETLINE_HOME. Download the server below and use the manual config instead.</p>
          {/if}
          <div class="card">
            <div class="head">
              <span class="lbl strong">Claude Code and other apps</span>
              {#if server === 'current'}
                <span class="ok">● Server {connect.installedVersion} installed</span>
              {:else if server === 'outdated'}
                <span class="sub">Installed {connect.installedVersion}, app {connect.appVersion}</span>
              {/if}
            </div>
            {#if server !== 'current'}
              <p class="sub">Download the server (about 55 MB, it carries its own runtime), then run the command it shows in a terminal.</p>
              <div>
                <button onclick={() => claudeAction('server')} disabled={busy !== null}>
                  {busy === 'server' ? 'Downloading…' : server === 'outdated' ? 'Update server' : 'Download server'}
                </button>
              </div>
            {/if}
            {#if server !== 'missing'}
              <p class="sub">Run this once in a terminal:</p>
              <div class="snippet">
                <pre class="wrap">{claudeCodeCommand(connect)}</pre>
                <button onclick={() => copy('code', claudeCodeCommand(connect!))}>{copied === 'code' ? 'Copied' : 'Copy'}</button>
              </div>
            {/if}
          </div>
          {#if claudeError}
            <p class="warn">{claudeError}</p>
          {/if}
        {:else}
          <p class="sub">Connecting Claude needs the desktop app.</p>
        {/if}
        <h4>Songs</h4>
        <label class="row">
          <span class="text">
            <span class="lbl">Default tuning for new songs</span>
            <span class="sub">Claude uses it unless you ask for another.</span>
          </span>
          <select value={app.settings.claude.defaultTuning} onchange={(e) => app.updateSettings((s) => (s.claude.defaultTuning = e.currentTarget.value))}>
            {#each tunings as name (name)}
              <option value={name}>{name}</option>
            {/each}
          </select>
        </label>
        {@render toggle(
          'Review Claude’s edits to shared songs',
          app.settings.claude.reviewSharedEdits,
          (v) => app.updateSettings((s) => (s.claude.reviewSharedEdits = v)),
          'Claude’s changes wait as a draft you accept or discard before your bandmates get them. Your own songs aren’t affected.',
        )}
        {#if connect}
          <details>
            <summary>Advanced</summary>
            {#if server !== 'missing'}
              <p class="sub">
                <strong>Claude Desktop without the extension:</strong> add this to <code>claude_desktop_config.json</code> (Claude Desktop → Settings
                → Developer → Edit Config), merged into any existing <code>mcpServers</code>, then restart Claude Desktop.
              </p>
              <div class="snippet">
                <pre>{claudeDesktopSnippet(connect)}</pre>
                <button onclick={() => copy('desktop', claudeDesktopSnippet(connect!))}>{copied === 'desktop' ? 'Copied' : 'Copy'}</button>
              </div>
            {:else}
              <p class="sub">Download the server above to get a manual config for Claude Desktop.</p>
            {/if}
            <p class="sub">
              Library folder: <code>{connect.dataDir}</code>. Downloads come from the {PRODUCT_NAME} v{connect.appVersion} release on GitHub and are
              checked against its checksums.
            </p>
          </details>
        {/if}
      {:else if current === 'account'}
        {#if account.status === 'signedIn'}
          <h4>Signed in</h4>
          <div class="row">
            <span class="text">
              <span class="lbl">{account.email}</span>
              <span class="sub">Plan: {plan}</span>
            </span>
            <button onclick={() => void account.signOut()} disabled={account.busy}>Sign out</button>
          </div>
          <h4>Plan</h4>
          <p class="sub">
            {#if account.pro}Pro is yours on every computer you sign in on, and keeps working offline.{:else}Pro adds recording and takes, transcription, WAV
              export, and practice history and stats. One payment, yours to keep.{/if}
            {#if !bandsActive}Bands hosts your band's shared songs for the whole band, paid yearly.{/if}
          </p>
          <div class="actions">
            {#if !account.pro}
              <button class="primary" onclick={() => buy('pro')} disabled={account.busy || !account.accountId}>Get Pro</button>
            {/if}
            {#if !bandsActive}
              <button class={account.pro ? 'primary' : ''} onclick={() => buy('bands')} disabled={account.busy || !account.accountId}>Get Bands</button>
            {/if}
            {#if account.pro || account.bandsUntil !== null}
              <button onclick={manage} disabled={!account.accountId}>Manage subscription</button>
            {/if}
            <button onclick={() => void account.restore()} disabled={account.busy}>Restore purchase</button>
          </div>
          {#if account.awaitingPurchase}
            <p class="sub" role="status">Finish the purchase in your browser. The plan updates when you come back here.</p>
          {/if}
          {#if account.sessions.length}
            <h4>Signed-in devices</h4>
            {#each account.sessions as s (s.id)}
              <div class="row">
                <span class="text">
                  <span class="lbl">{s.label}{s.current ? ' (this one)' : ''}</span>
                  <span class="sub">Signed in {fmtDate(s.created)} · last used {fmtDate(s.lastUsed)}</span>
                </span>
              </div>
            {/each}
          {/if}
          <div class="actions">
            <button onclick={() => void app.shared.fromAccount().then((n) => n || app.notify('No shared songs to add.'))} disabled={account.busy}>
              Get my shared songs
            </button>
            <button onclick={() => void account.signOut(true)} disabled={account.busy}>Sign out everywhere</button>
            <button onclick={() => void account.downloadData()} disabled={account.busy}>Download my data</button>
          </div>
          <h4>Cloud backup</h4>
          {#if cloud.available || cloud.lastBackup}
            <div class="row">
              <span class="text">
                <span class="lbl">{cloud.lastBackup ? `Last backup ${new Date(cloud.lastBackup).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}` : 'Not backed up yet'}</span>
                <span class="sub">
                  Your own songs are backed up when they change{cloud.quota ? ` · ${fmtBytes(cloud.used)} of ${fmtBytes(cloud.quota)} used` : ''}.
                  Examples and shared songs are not.
                </span>
              </span>
            </div>
            <div class="actions">
              <button onclick={() => void cloud.backupNow()} disabled={cloud.busy || !cloud.available}>Back up now</button>
              <button onclick={() => void cloud.restore()} disabled={cloud.busy}>Restore</button>
            </div>
          {:else}
            <p class="sub">With Pro or Bands, your own songs are backed up to the server, so a new computer or a cleared browser gets them back.</p>
          {/if}
          {#if cloud.error}<p class="warn" role="alert">{cloud.error}</p>{/if}
          {#if cloud.notice}<p class="ok" role="status">{cloud.notice}</p>{/if}
          <h4>Delete account</h4>
          {#if bandsActive}
            <!-- The store bills Bands on its own: deleting the account here doesn't stop the renewal. -->
            <p class="warn">
              You have Bands until {fmtDate(account.bandsUntil!)}. Deleting your account doesn't cancel it with the store: cancel it first under
              <button class="link" onclick={manage}>Manage subscription</button>, or it renews.
            </p>
          {/if}
          {#if account.deleting}
            <p class="sub">
              Enter the code we mailed you to delete your account and everything the server keeps about it. Your songs on this device stay, and so does
              everything that works without an account.
            </p>
            <form
              class="inline"
              onsubmit={async (e) => {
                e.preventDefault();
                if (await account.confirmDelete(deleteCode)) deleteCode = '';
              }}
            >
              <input type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="6-digit code" aria-label="Delete code" bind:value={deleteCode} />
              <button class="danger" type="submit" disabled={account.busy || deleteCode.trim().length < 6}>Delete my account</button>
              <button type="button" onclick={() => account.cancelDelete()}>Cancel</button>
            </form>
          {:else}
            <div class="row">
              <span class="sub">Deletes your account and what the server keeps about it, including your backup. Songs on this device stay.</span>
              <button onclick={() => void account.startDelete()} disabled={account.busy}>Delete account…</button>
            </div>
          {/if}
        {:else}
          <p class="sub">
            Optional. An account is only needed for Pro and Bands. Everything else works without one. To get Pro or Bands, sign in first: the
            purchase is tied to your account, so it works on every computer you sign in on.
          </p>
          {#if !account.hasServer}
            <p class="sub">
              Sign-in isn't available in this version yet. If you run your own sync server, enter its address under
              <button class="link" onclick={() => go('sharing')}>Sharing</button>.
            </p>
          {:else if account.step === 'email'}
            <form
              class="inline"
              onsubmit={(e) => {
                e.preventDefault();
                void account.sendCode(accountEmail);
              }}
            >
              <input type="email" autocomplete="email" placeholder="you@example.com" aria-label="Email" bind:value={accountEmail} />
              <button class="primary" type="submit" disabled={account.busy || !accountEmail.trim()}>Send code</button>
            </form>
            <p class="sub">We mail you a 6-digit code. No password.</p>
          {:else}
            <form
              class="inline"
              onsubmit={async (e) => {
                e.preventDefault();
                if (await account.verify(accountCode)) accountCode = '';
              }}
            >
              <input type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="6-digit code" aria-label="Sign-in code" bind:value={accountCode} />
              <button class="primary" type="submit" disabled={account.busy || accountCode.trim().length < 6}>Sign in</button>
            </form>
            <div class="actions">
              <button onclick={() => void account.sendCode(account.pendingEmail)} disabled={account.busy}>Send a new code</button>
              <button onclick={() => account.cancelCode()}>Use another address</button>
            </div>
          {/if}
        {/if}
        {#if account.error}<p class="warn" role="alert">{account.error}</p>{/if}
        {#if account.notice}<p class="ok" role="status">{account.notice}</p>{/if}
        <h4>Privacy</h4>
        <p class="sub">
          The server keeps your email address, what you own, the devices you signed in on and, with Pro or Bands, the backup of your songs, in the EU. Sign-in mail is sent through Resend. Download your
          data or delete your account here at any time.
        </p>
      {:else if current === 'sharing'}
        <h4>You</h4>
        <label class="row">
          <span class="lbl">Your name</span>
          <input
            type="text"
            maxlength="40"
            placeholder="Shown to bandmates"
            value={app.settings.profile.name}
            onchange={(e) => app.updateSettings((s) => (s.profile.name = e.currentTarget.value))}
          />
        </label>
        <div class="row">
          <span class="lbl" id="profile-color-label">Colour</span>
          <div class="swatches" role="radiogroup" aria-labelledby="profile-color-label">
            {#each PROFILE_COLORS as c, i (c)}
              <label class="swatch" class:on={app.settings.profile.color === c} style:--swatch={c}>
                <input
                  type="radio"
                  name="profile-color"
                  aria-label={`Colour ${i + 1}`}
                  checked={app.settings.profile.color === c}
                  onchange={() => app.updateSettings((s) => (s.profile.color = c))}
                />
              </label>
            {/each}
          </div>
        </div>
        <p class="sub">Your name and colour show next to your changes and your caret in shared songs.</p>
        <h4>Shared songs</h4>
        <label class="row">
          <span class="lbl">Sync server</span>
          <input
            type="text"
            placeholder={DEFAULT_SYNC_SERVER || 'https://sync.example.com'}
            value={app.settings.sharing.server}
            onchange={(e) => app.updateSettings((s) => (s.sharing.server = e.currentTarget.value.trim()))}
          />
        </label>
        <p class="sub">
          {#if DEFAULT_SYNC_SERVER}Leave it empty to use the hosted server, or enter your own.{:else}The address of your sync server.{/if}
        </p>
        <!-- A server with accounts ignores the create token (docs/29 §2): hide it once signed in there. -->
        {#if account.status !== 'signedIn' || app.settings.sharing.createToken}
          <details class="own-server" open={!!app.settings.sharing.createToken}>
            <summary>Own server without accounts</summary>
            <label class="row">
              <span class="lbl">Create token</span>
              <input
                type="password"
                autocomplete="off"
                placeholder="Optional"
                value={app.settings.sharing.createToken}
                onchange={(e) => app.updateSettings((s) => (s.sharing.createToken = e.currentTarget.value))}
              />
            </label>
            <p class="sub">Only for a self-hosted server with no accounts that asks for a token when you make a song shared.</p>
          </details>
        {/if}
        <h4>Privacy</h4>
        <p class="sub">
          Shared songs, their takes and edit history are kept on the sync server you set above, in the EU, until the song’s owner deletes it. Your name and
          colour are shown to bandmates. Leaving a shared song takes you out of its band and all the band’s songs; when the owner removes a song, it goes for everyone with its takes and history.
          Personal songs never leave your device.
        </p>
      {:else if current === 'shortcuts'}
        <div class="inline">
          <input type="search" placeholder="Filter shortcuts" aria-label="Filter shortcuts" bind:value={filter} />
          <button onclick={resetShortcuts} disabled={!customised}>Reset all</button>
        </div>
        <p class="sub">Click a shortcut, then press the new key. Esc resets it to the default.</p>
        {#each shownGroups as g (g.name)}
          <h4>{g.name}</h4>
          <div class="keys">
            {#each g.actions as a (a)}
              <div class="keyrow">
                <span>{labels[a]}</span>
                <button
                  class="key"
                  class:capturing={capturing === a}
                  onclick={() => (capturing = a)}
                  onkeydown={(e) => capture(e, a)}
                  aria-label={capturing === a ? `${labels[a]}: press a key` : `${labels[a]}: ${key(a)}`}
                >
                  {capturing === a ? 'Press a key…' : key(a)}
                </button>
              </div>
            {/each}
          </div>
        {:else}
          <p class="sub">No shortcut matches “{filter}”.</p>
        {/each}
        <p class="sub foot">1–8 solo a track, Shift+1–8 mute it.</p>
      {:else if current === 'updates' && app.updater}
        <div class="card app">
          <div class="text">
            <span class="lbl strong">{PRODUCT_NAME} {connect?.appVersion ?? ''}</span>
            {#if app.updateError && !app.update}
              <span class="warn">{app.updateError}</span>
            {/if}
          </div>
          <button onclick={() => app.checkForUpdates(true)} disabled={app.updateStatus !== 'idle'}>
            {app.updateStatus === 'checking' ? 'Checking…' : 'Check now'}
          </button>
        </div>
        {@render toggle('Check for updates at startup', app.settings.updates.checkAtStartup, (v) =>
          app.updateSettings((s) => (s.updates.checkAtStartup = v)),
        )}
        <p class="sub">
          Updates come from {PRODUCT_NAME}'s GitHub releases and are installed only if they carry the release signature. A downloaded Claude server
          (MCP) is updated with the app; the Claude Desktop extension is not, so install it again from the new version.
        </p>
      {:else if current === 'help'}
        <HelpSection {app} />
      {:else if current === 'about'}
        <AboutSection />
      {/if}
    </div>
  </div>
</dialog>

<style>
  dialog {
    width: min(760px, 94vw);
    height: min(560px, 88vh);
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--surface);
    color: var(--text);
    overflow: hidden;
  }
  dialog[open] {
    display: flex;
  }
  dialog::backdrop {
    background: rgb(0 0 0 / 0.5);
  }
  nav {
    width: 184px;
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 14px 10px;
    background: var(--bg);
    border-right: 1px solid var(--border);
  }
  h2 {
    margin: 2px 10px 12px;
    font-size: 15px;
  }
  .nav {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 7px 10px;
    text-align: left;
    background: none;
    border-color: transparent;
    color: var(--text-dim);
  }
  .nav:hover:not(:disabled) {
    background: var(--surface2);
    color: var(--text);
  }
  .nav.on {
    background: var(--surface2);
    color: var(--text);
    border-color: transparent;
    box-shadow: inset 2px 0 0 var(--accent);
  }
  .nav svg {
    width: 16px;
    height: 16px;
    flex: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .grow {
    flex: 1;
  }
  .version {
    padding: 0 10px;
    font-size: 12px;
    color: var(--text-dim);
  }
  .main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 12px 16px 10px 20px;
    border-bottom: 1px solid var(--border);
  }
  h3 {
    margin: 0;
    font-size: 16px;
  }
  .close {
    font-size: 16px;
    padding: 2px 9px;
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 14px 20px 20px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  h4 {
    margin: 14px 0 0;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--text-dim);
  }
  h4:first-child {
    margin-top: 0;
  }
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 16px;
    align-items: center;
    padding: 8px 0;
    border-bottom: 1px solid var(--border);
  }
  .text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .lbl.strong {
    font-weight: 600;
  }
  .actions {
    display: flex;
    gap: 6px;
    flex-shrink: 0;
  }
  .sub,
  p.sub {
    margin: 0;
    font-size: 12px;
    color: var(--text-dim);
  }
  .warn {
    margin: 0;
    font-size: 12px;
    color: var(--danger);
  }
  .warn-note {
    margin: 0;
    font-size: 13px;
    padding: 10px 12px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--surface2);
  }
  .ok {
    font-size: 12px;
    color: var(--good);
  }
  .control {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .control input[type='range'] {
    width: 170px;
  }
  .value {
    min-width: 48px;
    text-align: right;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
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
  .switch {
    appearance: none;
    position: relative;
    width: 34px;
    height: 20px;
    margin: 0;
    border-radius: 10px;
    border: 1px solid var(--control-border);
    background: var(--surface2);
    cursor: pointer;
  }
  .switch::after {
    content: '';
    position: absolute;
    top: 3px;
    left: 3px;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--text-dim);
    transition: left 0.12s;
  }
  .switch:checked {
    background: var(--accent);
    border-color: var(--accent);
  }
  .switch:checked::after {
    left: 17px;
    background: var(--accent-text);
  }
  .card {
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 10px 12px;
    background: var(--surface2);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .card.app {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }
  .card .head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 12px;
  }
  .primary {
    flex: none;
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-text);
    font-weight: 600;
  }
  .primary:hover:not(:disabled) {
    background: color-mix(in srgb, var(--accent) 85%, white);
  }
  .sounds {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .sound {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 7px 10px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--surface2);
    min-height: 40px;
  }
  .sound.on {
    border-color: var(--accent);
  }
  .sound input {
    accent-color: var(--accent);
    margin: 0;
  }
  .sound .name {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .sound label.name {
    cursor: pointer;
  }
  .swatches {
    display: flex;
    gap: 8px;
  }
  .swatch {
    position: relative;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: var(--swatch);
    border: 2px solid transparent;
    box-shadow: 0 0 0 1px var(--border);
    cursor: pointer;
  }
  .swatch.on {
    border-color: var(--surface);
    box-shadow: 0 0 0 2px var(--accent);
  }
  .swatch:has(input:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 3px;
  }
  .swatch input {
    position: absolute;
    inset: 0;
    opacity: 0;
    margin: 0;
    cursor: pointer;
  }
  .small {
    flex: none;
    padding: 2px 10px;
    font-size: 12px;
  }
  .inline {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-top: 4px;
  }
  .inline input[type='search'] {
    flex: 1;
  }
  .inline input[type='email'] {
    flex: 1;
  }
  .inline input[inputmode='numeric'] {
    width: 9em;
    letter-spacing: 0.15em;
  }
  .danger {
    color: var(--danger);
    border-color: var(--danger);
  }
  .link {
    padding: 0;
    border: none;
    background: none;
    color: var(--accent);
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }
  .calibrate {
    flex-direction: row;
    align-items: center;
    gap: 14px;
  }
  .calibrate > div:last-child {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .calibrate input[type='range'] {
    flex: 1;
    width: auto;
  }
  .flash {
    width: 44px;
    height: 44px;
    flex: none;
    border-radius: 8px;
    background: var(--accent);
    opacity: 0.08;
  }
  input[type='number'] {
    width: 64px;
  }
  .sentence {
    display: block;
    line-height: 2.4;
  }
  .sentence input[type='number'] {
    width: 58px;
    line-height: 1.4;
  }
  .sentence select {
    padding: 3px 6px;
    line-height: 1.4;
  }
  .snippet {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 8px;
    align-items: start;
  }
  .snippet pre {
    margin: 0;
    padding: 7px 9px;
    overflow-x: auto;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    font-family: var(--mono);
    font-size: 11px;
    user-select: text;
    white-space: pre;
  }
  .snippet pre.wrap {
    white-space: pre-wrap;
    word-break: break-all;
  }
  details {
    margin-top: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  details[open] > :not(summary) {
    margin-top: 8px;
  }
  summary {
    cursor: pointer;
    font-size: 13px;
    color: var(--text-dim);
  }
  code {
    font-family: var(--mono);
    font-size: 11px;
    word-break: break-all;
  }
  .keys {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: 24px;
  }
  .keyrow {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 3px 0;
    border-bottom: 1px solid var(--border);
    min-width: 0;
  }
  .keyrow span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .key {
    flex: none;
    min-width: 92px;
    padding: 2px 8px;
    font-family: var(--mono);
    font-size: 12px;
  }
  .key.capturing {
    border-color: var(--accent);
  }
  .foot {
    margin-top: 10px;
  }
  /* The 44 px touch minimum on rows must not let this scrolling column squash them into each other. */
  .body > :global(*) {
    flex-shrink: 0;
  }
  /* Small screens: the dialog is the screen. */
  @media (max-width: 699px), (max-height: 500px) {
    dialog {
      width: 100vw;
      height: 100dvh;
      max-width: 100vw;
      max-height: 100dvh;
      margin: 0;
      border: 0;
      border-radius: 0;
    }
    .keys {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  @media (max-height: 500px) {
    nav {
      overflow-y: auto;
    }
    .nav {
      flex: none;
    }
  }
  /* Too narrow for a sidebar: the sections become a scrolling tab strip. */
  @media (max-width: 699px) {
    dialog[open] {
      flex-direction: column;
    }
    nav {
      width: auto;
      flex-direction: row;
      overflow-x: auto;
      overflow-y: hidden;
      padding: 8px;
      border-right: 0;
      border-bottom: 1px solid var(--border);
    }
    h2,
    nav .grow,
    .version {
      display: none;
    }
    .nav {
      flex: none;
      width: auto;
      white-space: nowrap;
    }
    .nav.on {
      box-shadow: inset 0 -2px 0 var(--accent);
    }
    .main {
      min-height: 0;
    }
    header {
      padding: 8px 8px 8px 14px;
    }
    .body {
      padding: 12px 14px 20px;
    }
    .row:not(:has(.switch)) {
      grid-template-columns: minmax(0, 1fr);
      gap: 6px;
    }
    .control input[type='range'] {
      flex: 1;
      width: auto;
      min-width: 0;
    }
    .card.app,
    .card .head,
    .inline {
      flex-wrap: wrap;
    }
    .calibrate {
      flex-direction: column;
      align-items: stretch;
    }
  }
</style>
