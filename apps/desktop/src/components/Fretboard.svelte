<!--
  The fretboard under the tab: what plays now, filled, and what comes next, as an outline, in the colour of its part.
  On a card of its own under the page and the highway; under the strip on the same card; in Focus the neck alone.
-->
<script lang="ts">
  import { locate } from '@fretline/song-core';
  import { onMount } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { bindingLabel, DEFAULT_SHORTCUTS } from '../shortcuts/shortcuts.ts';
  import { drawFretboard, type FretboardColors, type NotePaint } from '../views/fretboardDraw.ts';
  import { barIndexAtMs } from '../player/timeline.ts';
  import { partLineVar, partVar } from '../theme/partColor.ts';
  import { onStringColor, stringColor, tabStringColor } from '../views/stringColors.ts';
  import { fretAtPoint, type FretRange } from '../views/fretboardGeometry.ts';
  import { beatsAt, rangeAt } from '../views/fretboardState.ts';
  import type { NoteTrack } from '../views/noteTrack.ts';
  import X from '../ui/icons/X.svelte';

  let { app }: { app: App } = $props();

  const key = $derived(bindingLabel(app.settings.shortcuts.fretboard ?? DEFAULT_SHORTCUTS.fretboard));

  /**
   * In Edit mode on a guitar or bass track the panel is an input (docs/20 item 10): it shows the
   * caret's beat over the whole neck, and a click puts that fret on that string at the caret.
   */
  const editTrack = $derived.by(() => {
    const song = app.editSong;
    const t = app.editing && song ? song.tracks[app.editTrack] : undefined;
    return t && (t.kind === 'guitar' || t.kind === 'bass') ? t : null;
  });
  const editBeat = $derived.by<NoteTrack | null>(() => {
    const t = editTrack;
    const song = app.editSong;
    const caret = app.editCaret;
    if (!t || !song || !caret) return null;
    let beat;
    try {
      beat = locate(song, caret).beat;
    } catch {
      return null; // caret briefly out of step with a new song
    }
    const notes = (beat.notes ?? []).map((n) => ({ string: n.s, fret: n.f === 'x' ? 0 : n.f, dead: n.f === 'x', tie: !!n.tie }));
    return { trackIndex: app.editTrack, strings: t.tuning?.length ?? (t.kind === 'bass' ? 4 : 6), beats: [{ ms: 0, durMs: 1, notes }] };
  });
  const editRange = $derived<FretRange>({ lo: 0, hi: editTrack?.frets ?? 24 });

  // First shown track with strings; drums and keys have no fretboard.
  const trackIndex = $derived(editTrack ? app.editTrack : (app.mixer.find((m) => m.shown && !m.isPercussion)?.index ?? -1));
  const track = $derived.by<NoteTrack | null>(() => {
    if (editBeat) return editBeat;
    void app.score; // a new score (load or edit) means new notes
    return trackIndex >= 0 && !app.editing ? (app.player?.noteTrack(trackIndex) ?? null) : null;
  });
  const trackName = $derived(app.mixer[trackIndex]?.name ?? '');

  let canvas = $state<HTMLCanvasElement>();
  let wrap = $state<HTMLDivElement>();
  let w = 0;
  let h = 0;
  let label = $state('');
  let drawn = '';
  let dirty = true;
  const byString = $derived(app.settings.display.tabStringColors);
  const ranges = new Map<number, FretRange>();
  let latency = 0;
  $effect(() => {
    latency = app.autoLatencyMs + app.settings.audio.latencyOffsetMs;
  });

  $effect(() => {
    void track;
    void [app.partColors, byString, app.editCaret];
    ranges.clear();
    dirty = true;
  });

  // A canvas keeps its own colours in a Windows contrast theme, where the page around it has the system's: it asks for them itself.
  const forced = matchMedia('(forced-colors: active)');
  const SYSTEM = {
    colors: { page: 'Canvas', fret: 'CanvasText', nut: 'CanvasText', string: 'CanvasText', dot: 'CanvasText', dim: 'CanvasText', ink: 'CanvasText' },
    // Now is filled, next is an outline. The colours of parts and strings would have to be read against any page.
    paint: (): NotePaint => ({ fill: 'Highlight', on: 'HighlightText', line: 'Highlight' }),
    strings: null,
  };

  /** The theme's colours, read when something is drawn. */
  function look(track: NoteTrack) {
    if (forced.matches) return SYSTEM;
    const cs = getComputedStyle(document.documentElement);
    const v = (n: string) => cs.getPropertyValue(n).trim();
    const colors: FretboardColors = {
      page: v('--page'),
      fret: v('--score-staff-line'),
      nut: v('--dim'),
      string: v('--faint'),
      dot: v('--key2'),
      dim: v('--dim'),
      ink: v('--ink'),
    };
    const theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    const tl = app.timeline;
    /** The part a beat is in; while writing, the caret's. */
    const part = (beat: number) => {
      const bar = editBeat ? tl?.bars.find((b) => b.masterBarIndex === app.editCaret?.bar) : tl?.bars[barIndexAtMs(tl, track.beats[beat]!.ms)];
      return app.partColors[bar?.sectionIndex ?? -1];
    };
    const paint = (note: { string: number }, beat: number): NotePaint =>
      byString
        ? { fill: stringColor(note.string), on: onStringColor(note.string), line: tabStringColor(note.string, theme) }
        : { fill: v(partVar(part(beat))), on: v('--on-paint'), line: v(partLineVar(part(beat))) };
    return { colors, paint, strings: byString ? (s: number) => tabStringColor(s, theme) : null };
  }

  function describe(t: NoteTrack, cur: number, next: number): string {
    const fmt = (i: number) =>
      t.beats[i]!.notes.map((n) => `string ${n.string} ${n.dead ? 'muted' : `fret ${n.fret}`}`).join(', ');
    const parts: string[] = [];
    if (cur >= 0) parts.push(`Now: ${fmt(cur)}`);
    if (next >= 0) parts.push(`Next: ${fmt(next)}`);
    return parts.join('. ') || 'No notes here';
  }

  function frame() {
    const t = track;
    const tl = app.timeline;
    if (canvas && t && tl && w > 0 && h > 0) {
      // Same latency compensation as the score cursor, so the notes light up when you hear them.
      const ms = app.clock.heard(latency);
      const { cur, next } = editBeat ? { cur: 0, next: -1 } : beatsAt(t, ms);
      const range = editBeat ? editRange : rangeAt(t, tl, ms, ranges);
      const theme = document.documentElement.dataset.theme ?? '';
      const flip = app.settings.display.fretboardFlip;
      // Only redraw when something changed: the beat pair, the fret window, or the box.
      const k = `${cur}|${next}|${range.lo}|${range.hi}|${flip}|${theme}|${w}x${h}`;
      if (dirty || k !== drawn) {
        drawn = k;
        dirty = false;
        const ctx = canvas.getContext('2d')!;
        ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
        drawFretboard(ctx, w, h, { track: t, range, cur, next, flip, allNumbers: !!editBeat, ...look(t) });
        label = describe(t, cur, next);
      }
    }
    raf = requestAnimationFrame(frame);
  }

  /** A click in Edit mode: the fret and string under the pointer go on the caret's beat. */
  function onClick(e: MouseEvent) {
    if (!editBeat || !canvas) return;
    const r = canvas.getBoundingClientRect();
    const hit = fretAtPoint(r.width, editRange, editBeat.strings, app.settings.display.fretboardFlip, e.clientX - r.left, e.clientY - r.top);
    if (hit) app.runEdit({ kind: 'fretAt', string: hit.string, fret: hit.fret });
  }
  // Buttons and the canvas must not take focus: the editor's keys go through the window handler.
  const keep = (e: MouseEvent) => e.preventDefault();

  let raf = 0;
  onMount(() => {
    const ro = new ResizeObserver(() => {
      if (!wrap || !canvas) return;
      const r = wrap.getBoundingClientRect();
      w = Math.floor(r.width);
      h = Math.floor(r.height);
      canvas.width = Math.round(w * devicePixelRatio);
      canvas.height = Math.round(h * devicePixelRatio);
      dirty = true;
    });
    if (wrap) ro.observe(wrap);
    // Another contrast theme, or one that is switched on: it says so by its light or dark side too.
    const queries = [forced, matchMedia('(prefers-color-scheme: dark)'), matchMedia('(prefers-contrast: more)')];
    const redraw = () => (dirty = true);
    for (const q of queries) q.addEventListener('change', redraw);
    raf = requestAnimationFrame(frame);
    return () => {
      ro.disconnect();
      for (const q of queries) q.removeEventListener('change', redraw);
      cancelAnimationFrame(raf);
    };
  });
</script>

<section class={['fretboard', { strip: app.view === 'horizontal', bare: app.practiceMode }]} aria-label="Fretboard">
  {#if !app.practiceMode}
    <header>
      <h2>
        Fretboard{trackName ? ` · ${trackName}` : ''}{#if editBeat}<span class="tip">{'. Click a fret to put it on the caret’s beat, again to remove it.'}</span>{/if}
      </h2>
      <button class="ghost" aria-pressed={app.settings.display.fretboardFlip} title="As you look down at your own guitar" onclick={() => app.updateSettings((s) => (s.display.fretboardFlip = !s.display.fretboardFlip))}
        >Lowest string at the top</button
      >
      <button class="ghost close" onclick={() => app.run('fretboard')} title="Close ({key})" aria-label="Close fretboard"><X size={16} /></button>
    </header>
  {/if}
  <div class="plot" bind:this={wrap}>
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions (the keyboard enters frets directly) -->
    <div class="img" class:input={!!editBeat} role="img" aria-label={label} hidden={!track} onmousedown={keep} onclick={onClick}>
      <canvas bind:this={canvas}></canvas>
    </div>
    {#if !track}
      <p class="empty">{trackIndex < 0 ? 'Show a guitar or bass track to see its fretboard.' : 'Nothing to show for this track.'}</p>
    {/if}
  </div>
</section>

<style>
  .fretboard {
    position: relative;
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    background: var(--page);
  }
  /* A card of its own: the window's colour shows between it and the tab's, whose lower corners are drawn here too. */
  :global(.app:not(.phone)) .fretboard:not(.strip, .bare) {
    margin-top: 10px;
  }
  :global(.app:not(.phone)) .fretboard:not(.strip, .bare)::before,
  :global(.app:not(.phone)) .fretboard:not(.strip, .bare)::after {
    content: '';
    position: absolute;
    z-index: 4;
    left: 0;
    right: 0;
    height: 14px;
    box-shadow: 0 0 0 14px var(--frame);
    pointer-events: none;
  }
  :global(.app:not(.phone)) .fretboard:not(.strip, .bare)::before {
    top: -24px;
    border-radius: 0 0 14px 14px;
    clip-path: inset(0 0 -10px);
  }
  :global(.app:not(.phone)) .fretboard:not(.strip, .bare)::after {
    top: 0;
    border-radius: 14px 14px 0 0;
    clip-path: inset(0);
  }
  :global(.app.phone) .fretboard {
    border-top: 1px solid var(--line);
  }
  header {
    display: flex;
    align-items: center;
    gap: 4px;
    min-height: 44px;
    padding: 2px 10px 0 18px;
  }
  h2 {
    flex: 1;
    margin: 0;
    color: var(--dim);
    font-size: 13.5px;
    font-weight: 500;
  }
  /* Under the strip the neck comes first, and the line under it leaves the view control its corner. */
  .strip {
    flex-direction: column-reverse;
    padding-top: 26px;
  }
  .bare {
    padding: 4px 0 8px;
  }
  :global(.app:not(.phone)) .strip:not(.bare) header {
    height: 72px;
    margin-right: 366px;
  }
  @media (max-height: 760px) {
    .strip {
      padding-top: 0;
    }
    :global(.app:not(.phone)) .strip:not(.bare) header {
      height: 60px;
    }
  }
  .strip h2 {
    flex: 0 1 auto;
    margin-right: 8px;
  }
  .plot {
    height: 166px;
    position: relative;
  }
  .img,
  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  .input {
    cursor: pointer;
  }
  .empty {
    margin: 0;
    padding: 24px 18px;
    color: var(--dim);
    font-size: 13.5px;
  }
  button {
    flex: none;
    height: 34px;
    padding: 0 10px;
    border-radius: 8px;
    color: var(--dim);
    font-size: 13.5px;
  }
  .close {
    display: grid;
    place-items: center;
    width: 34px;
    padding: 0;
  }
  button[aria-pressed='true'] {
    background: var(--key2);
    color: var(--ink);
  }
  @media (pointer: coarse) {
    button {
      height: 44px;
    }
    .close {
      width: 44px;
    }
  }
</style>
