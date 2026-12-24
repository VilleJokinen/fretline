<script lang="ts">
  import { locate } from '@fretline/song-core';
  import { onMount } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { bindingLabel, DEFAULT_SHORTCUTS } from '../shortcuts/shortcuts.ts';
  import { drawFretboard, fretAtPoint, type FretboardColors } from '../views/fretboardDraw.ts';
  import type { FretRange } from '../views/fretboardGeometry.ts';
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
  const ranges = new Map<number, FretRange>();
  let latency = 0;
  $effect(() => {
    latency = app.autoLatencyMs + app.settings.audio.latencyOffsetMs;
  });

  $effect(() => {
    void track;
    void app.settings.display.fretboardFlip;
    ranges.clear();
    dirty = true;
  });

  function colors(): FretboardColors {
    const cs = getComputedStyle(document.documentElement);
    const v = (n: string) => cs.getPropertyValue(n).trim();
    return { bg: v('--frame'), line: v('--line'), text: v('--ink'), dim: v('--dim') };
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
      const ms = Math.max(0, app.clock.now() - (app.clock.isPlaying ? latency : 0));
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
        drawFretboard(ctx, w, h, { track: t, range, cur, next, flip, colors: colors() });
        label = describe(t, cur, next);
      }
    }
    raf = requestAnimationFrame(frame);
  }

  /** A click in Edit mode: the fret and string under the pointer go on the caret's beat. */
  function onClick(e: MouseEvent) {
    if (!editBeat || !canvas) return;
    const r = canvas.getBoundingClientRect();
    const hit = fretAtPoint(r.width, r.height, editRange, editBeat.strings, app.settings.display.fretboardFlip, e.clientX - r.left, e.clientY - r.top);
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
    raf = requestAnimationFrame(frame);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
    };
  });
</script>

<section class="fretboard" aria-label="Fretboard">
  <header>
    <h2>
      Fretboard{trackName ? ` · ${trackName}` : ''}{#if editBeat}<span class="tip">{' · click a fret to put it on the caret’s beat, again to remove it'}</span>{/if}
    </h2>
    <button
      class="ghost"
      aria-pressed={app.settings.display.fretboardFlip}
      onclick={() => app.updateSettings((s) => (s.display.fretboardFlip = !s.display.fretboardFlip))}
      title="Lowest string on top, as you look down at the guitar">Player's view</button
    >
    <button class="ghost" onclick={() => app.run('fretboard')} title="Close ({key})" aria-label="Close fretboard"><X size={14} /></button>
  </header>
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
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--line);
    background: var(--frame);
  }
  header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 2px 8px 0 12px;
  }
  h2 {
    margin: 0;
    flex: 1;
    font-size: 12px;
    font-weight: 600;
    color: var(--dim);
  }
  .plot {
    height: 150px;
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
  .tip {
    font-weight: 400;
  }
  .empty {
    margin: 0;
    padding: 24px 12px;
    color: var(--dim);
    font-size: 13px;
  }
  button[aria-pressed='true'] {
    background: var(--key);
    color: var(--ink);
  }
</style>
