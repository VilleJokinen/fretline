<script lang="ts">
  import type { App } from '../app.svelte.ts';
  import { bindingLabel, DEFAULT_SHORTCUTS } from '../shortcuts/shortcuts.ts';
  import { TONE_GROUPS, toneLabel, toneOfProgram } from '../player/tones.ts';
  import type { InstrumentName } from '@fretline/song-core';
  import { contextMenu } from '../menus/trigger.ts';
  import { trackMenu } from '../menus/recording.ts';

  let { app }: { app: App } = $props();

  let box = $state<HTMLElement>();
  const mine = $derived(app.mixer.filter((t) => t.mine).map((t) => t.name));
  const muted = $derived(app.mixer.filter((t) => t.mute).length);
  const soloed = $derived(app.mixer.filter((t) => t.solo).length);
  // Something other than plain playback is going on: say so on the closed button.
  const changed = $derived(muted > 0 || soloed > 0 || app.myPartMuted);

  const panText = (p: number) => (Math.abs(p) < 0.025 ? 'centre' : `${Math.round(Math.abs(p) * 100)} % ${p < 0 ? 'left' : 'right'}`);
  const panShort = (p: number) => (Math.abs(p) < 0.025 ? 'C' : `${p < 0 ? 'L' : 'R'}${Math.round(Math.abs(p) * 100)}`);
  const pct = (v: number) => `${Math.round(v * 100)} %`;
  const songReverb = $derived(app.reverbAmount);
  const reverbNote = (i: number) =>
    app.trackReverbWorks(i)
      ? ''
      : ' Playback: synth tracks share one reverb on the standard engine (Settings > Audio > Experimental engine plays it per track). Export uses it.';

  // Right-click menu (docs/23): the same commands as the row's buttons.
  const rowMenu = (i: number) => ({
    state: app.contextMenu,
    label: app.mixer[i]?.name ?? 'Track',
    items: () => {
      const t = app.mixer[i];
      if (!t) return [];
      return trackMenu({
        index: i,
        name: t.name,
        mute: t.mute,
        solo: t.solo,
        mine: t.mine,
        shown: t.shown,
        isPercussion: t.isPercussion,
        program: t.program,
        pan: t.pan,
        soloKey: i < 8 ? String(i + 1) : undefined,
        muteKey: i < 8 ? `Shift+${i + 1}` : undefined,
        toggleSolo: () => app.toggleSolo(i),
        toggleMute: () => app.toggleMute(i),
        toggleMine: () => app.updateTrack(i, { mine: !t.mine }),
        toggleShown: () => app.updateTrack(i, { shown: !t.shown }),
        setTone: (tone) => void app.setTone(i, tone),
        centrePan: () => app.updateTrack(i, { pan: 0 }),
        openTrackSetup: app.settings.display.tabEditor ? () => (app.trackSetupOpen = true) : undefined,
      });
    },
  });

  function onWindowDown(e: PointerEvent) {
    if (app.tracksOpen && box && !box.contains(e.target as Node)) app.tracksOpen = false;
  }
</script>

<svelte:window onpointerdown={onWindowDown} />

{#if app.mixer.length}
  <div class="tracks" bind:this={box}>
    <button
      class:on={app.tracksOpen || changed}
      aria-expanded={app.tracksOpen}
      aria-haspopup="true"
      onclick={() => (app.tracksOpen = !app.tracksOpen)}
      title="Tracks: sound, mute, solo, volume, pan, reverb ({bindingLabel(app.settings.shortcuts.toggleMixer ?? DEFAULT_SHORTCUTS.toggleMixer)})"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" /></svg>
      <span class="long">Tracks · {app.mixer.length}</span><span class="sr">Tracks</span>
    </button>
    {#if app.tracksOpen}
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions: Esc closes the popover without reaching the player's Esc (stop). -->
      <div
        class="pop"
        role="group"
        aria-label="Tracks"
        onkeydown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            app.tracksOpen = false;
          }
        }}
      >
        <div class="head">
          <strong>Tracks</strong>
          <span class="dim">{mine.length ? `You play: ${mine.join(', ')}` : 'Star the part you play'}</span>
          <button class="ghost close" onclick={() => (app.tracksOpen = false)} aria-label="Close">×</button>
        </div>
        <div class="songmix">
          <label for="song-reverb">Song reverb</label>
          <input
            id="song-reverb"
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={songReverb}
            oninput={(e) => app.setSongReverb(Number(e.currentTarget.value))}
            aria-valuetext={songReverb === 0 ? 'off' : pct(songReverb)}
            title="Reverb for this song, saved with it"
          />
          <span class="dim val">{songReverb === 0 ? 'off' : pct(songReverb)}</span>
          {#if app.songReverb !== null}
            <button class="ghost link" onclick={() => app.setSongReverb(null)} title="Use the default reverb from Settings ({pct(app.settings.audio.reverb)})">Use default</button>
          {:else}
            <span class="dim">default from Settings</span>
          {/if}
        </div>
        <div class="grid">
          <span class="colhead"></span><span class="colhead"></span><span class="colhead"></span><span class="colhead"></span><span class="colhead"></span><span class="colhead"></span>
          <span class="colhead dim">Volume</span><span class="colhead dim">Pan</span><span class="colhead dim">Reverb</span>
          {#each app.mixer as t, i (t.index)}
            <div class="trk" use:contextMenu={rowMenu(i)}>
            <button
              class="star ghost"
              class:mine={t.mine}
              aria-pressed={t.mine}
              onclick={() => app.updateTrack(i, { mine: !t.mine })}
              title="My part: play along mutes it"
              aria-label="{t.name} is my part">{t.mine ? '★' : '☆'}</button
            >
            <span class="name" class:muted={t.mute || (app.myPartMuted && t.mine)}>
              <span class="label" title={t.name}>{i < 8 ? `${i + 1} ` : ''}{t.name}</span>
              {#if app.rec?.replaced.has(t.index)}<span class="take" title="Your recorded take plays instead of the synth">Take</span>{/if}
            </span>
            {#if t.isPercussion}
              <span class="tone dim" title="Drum kit">Drums</span>
            {:else}
              {@const preset = toneOfProgram(t.program)}
              <select
                class="tone"
                value={preset ?? 'original'}
                onchange={(e) => {
                  const v = e.currentTarget.value;
                  if (v !== 'original') void app.setTone(i, v as InstrumentName);
                }}
                aria-label="{t.name} sound"
                title="Sound: {toneLabel(t.program)}"
              >
                {#if !preset}<option value="original">{toneLabel(t.program)}</option>{/if}
                {#each TONE_GROUPS as g (g.label)}
                  <optgroup label={g.label}>
                    {#each g.tones as tone (tone.name)}<option value={tone.name}>{tone.label}</option>{/each}
                  </optgroup>
                {/each}
              </select>
            {/if}
            <button class="tiny" class:on={t.solo} aria-pressed={t.solo} onclick={() => app.toggleSolo(i)} title="Solo ({i + 1})" aria-label="Solo {t.name}">S</button>
            <button class="tiny" class:on={t.mute} aria-pressed={t.mute} onclick={() => app.toggleMute(i)} title="Mute (Shift+{i + 1})" aria-label="Mute {t.name}">M</button>
            <button class="tiny" class:on={t.shown} aria-pressed={t.shown} onclick={() => app.updateTrack(i, { shown: !t.shown })} title="Show in score" aria-label="Show {t.name} in score">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
            </button>
            <input
              class="vol"
              type="range"
              min="0"
              max="1.5"
              step="0.05"
              value={t.volume}
              oninput={(e) => app.updateTrack(i, { volume: Number(e.currentTarget.value) })}
              aria-label="{t.name} volume"
              aria-valuetext="{Math.round(t.volume * 100)} %"
              title="Volume {Math.round(t.volume * 100)} %"
            />
            <span class="mini pl" aria-hidden="true">Pan</span>
            <input
              class="pan"
              type="range"
              min="-1"
              max="1"
              step="0.05"
              value={t.pan}
              oninput={(e) => app.updateTrack(i, { pan: Number(e.currentTarget.value) })}
              ondblclick={() => app.updateTrack(i, { pan: 0 })}
              aria-label="{t.name} pan"
              aria-valuetext={panText(t.pan)}
              title="Pan {panShort(t.pan)} (double-click: centre)"
            />
            <span class="mini rl" aria-hidden="true">Reverb</span>
            <input
              class="rev"
              class:dimmed={!app.trackReverbWorks(t.index)}
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={t.reverb}
              oninput={(e) => app.updateTrack(i, { reverb: Number(e.currentTarget.value) })}
              aria-label="{t.name} reverb"
              aria-valuetext={pct(t.reverb)}
              title="Reverb {pct(t.reverb)} of the song's reverb.{reverbNote(t.index)}"
            />
            </div>
          {/each}
        </div>
        <p class="dim foot">★ marks your part; play along mutes it. 1–8 solo, Shift+1–8 mute. Sound, pan and reverb are kept with the song.</p>
      </div>
    {/if}
  </div>
{/if}

<style>
  /* The badge sits beside the name, not inside it: a long name shrinks, the badge never clips. */
  .take {
    flex: none;
    padding: 1px 6px;
    border-radius: 4px;
    font-size: 10px;
    line-height: 14px;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    white-space: nowrap;
    background: color-mix(in srgb, var(--danger) 25%, transparent);
  }
  .tracks {
    position: relative;
  }
  .tracks > button {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  svg {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
    display: block;
  }
  .pop {
    position: absolute;
    right: 0;
    bottom: calc(100% + 8px);
    z-index: 25;
    width: 640px;
    max-width: calc(100vw - 24px);
    box-sizing: border-box;
    padding: 10px;
    background: var(--surface);
    border: 1px solid var(--control-border);
    border-radius: 10px;
    box-shadow: 0 12px 32px rgb(0 0 0 / 0.45);
  }
  .head {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
    padding: 2px 4px 8px;
  }
  .dim {
    font-size: 12px;
    color: var(--text-dim);
  }
  .grid {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) 128px auto auto auto 72px 56px 56px;
    gap: 6px;
    align-items: center;
    max-height: 50vh;
    overflow-x: hidden;
    overflow-y: auto;
  }
  .name {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .name .label {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .name.muted .label {
    color: var(--text-dim);
    text-decoration: line-through;
  }
  .tone {
    width: 128px;
    min-width: 0;
    height: 26px;
    font-size: 12px;
  }
  span.tone {
    display: flex;
    align-items: center;
    padding-left: 6px;
  }
  .star {
    padding: 0 4px;
    color: var(--text-dim);
  }
  .star.mine {
    color: var(--accent);
  }
  .tiny {
    width: 28px;
    height: 26px;
    padding: 0;
    display: grid;
    place-items: center;
    font-size: 12px;
  }
  .tiny svg {
    width: 14px;
    height: 14px;
  }
  input[type='range'] {
    width: 100%;
    min-width: 0;
    margin: 0;
  }
  input.dimmed {
    opacity: 0.5;
  }
  .colhead {
    font-size: 11px;
    text-align: center;
  }
  .mini {
    display: none;
    font-size: 11px;
    color: var(--text-dim);
  }
  .songmix label {
    white-space: nowrap;
  }
  .songmix {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 4px 8px;
    font-size: 13px;
  }
  .songmix input {
    width: 140px;
  }
  .songmix .val {
    min-width: 3.5em;
  }
  .link {
    padding: 0 4px;
    font-size: 12px;
    text-decoration: underline;
  }
  .foot {
    margin: 8px 4px 0;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
.trk {
    display: contents;
  }
  .close {
    display: none;
  }
  /* Narrow or touch: a sheet at the bottom of the screen instead of a popover on the button. */
  @media (max-width: 1099px), (pointer: coarse) {
    .pop {
      position: fixed;
      left: 8px;
      right: 8px;
      bottom: 8px;
      width: auto;
      max-width: 640px;
      max-height: calc(100dvh - 16px);
      margin: 0 auto;
      overflow-y: auto;
    }
    .head {
      align-items: center;
    }
    .close {
      display: block;
    }
    .grid {
      max-height: none;
      grid-template-columns: auto minmax(0, 1fr) 128px auto auto auto minmax(56px, 88px) minmax(48px, 64px) minmax(48px, 64px);
    }
  }
  /* Two lines per track: name and buttons, then sound and volume. */
  @media (max-width: 599px) {
    .grid {
      display: block;
    }
    .trk {
      display: grid;
      grid-template-columns: auto repeat(2, minmax(0, 1fr)) auto auto auto;
      grid-template-areas:
        'star name name solo mute show'
        'tone tone tone vol vol vol'
        'pl pan pan rl rev rev';
      gap: 6px;
      align-items: center;
      padding: 6px 0;
      border-top: 1px solid var(--border);
    }
    .star {
      grid-area: star;
    }
    .name {
      grid-area: name;
    }
    .tone {
      grid-area: tone;
      width: 100%;
    }
    .vol {
      grid-area: vol;
    }
    .pan {
      grid-area: pan;
    }
    .rev {
      grid-area: rev;
    }
    .colhead {
      display: none;
    }
    .mini {
      display: block;
    }
    .pl {
      grid-area: pl;
    }
    .rl {
      grid-area: rl;
    }
    .tiny:nth-of-type(2) {
      grid-area: solo;
    }
    .tiny:nth-of-type(3) {
      grid-area: mute;
    }
    .tiny:nth-of-type(4) {
      grid-area: show;
    }
    .foot {
      display: none;
    }
  }
  :global(.app.phone) .tracks {
    display: contents;
  }
  :global(.app.phone) .tracks > button {
    display: none;
  }
  @media (max-width: 1180px) {
    .long {
      display: none;
    }
  }
  @media (min-width: 1181px) {
    .sr {
      display: none;
    }
  }
</style>
