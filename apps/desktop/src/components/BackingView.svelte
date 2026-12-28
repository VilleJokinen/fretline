<script lang="ts">
  /**
   * The Backing tracks view (docs/26, B3): one timeline with the tab's tracks, active takes and
   * imported audio clips, a beat grid over every lane, and an inspector for the selected clip.
   */
  import { onMount, untrack } from 'svelte';
  import type { App, MixerTrack } from '../app.svelte.ts';
  import type { BackingSession } from '../backing/session.svelte.ts';
  import { BACKING_EXTS, clipSpan, formatBytes, formatDuration, GAIN_RANGE, playedLength, type Clip } from '../backing/clips.ts';
  import { computePeaks, type Peaks } from '../backing/backend.ts';
  import { fitZoom, gridLines, LEAD_MS, msToX, peakRange, xToMs, ZOOM_RANGE, type Scale } from '../backing/scale.ts';
  import { msToTick, sectionLabel } from '../player/timeline.ts';
  import { OFFSET_RANGE, TAKE_RATE, type Take } from '../recording/takes.ts';
  import { contextMenu } from '../menus/trigger.ts';
  import { takeMenu, type TakeMenuHost } from '../menus/recording.ts';
  import BackingImport from './BackingImport.svelte';
  import TapAlong from './TapAlong.svelte';
  import TakeInspector from './TakeInspector.svelte';
  import { isProblem } from '../recording/messages.ts';
  import { NARROW_WIDTH } from '../platform/screen.ts';
  import RecordInput from './RecordInput.svelte';
  import { partVar } from '../theme/partColor.ts';
  import { FONT, TRACK_COLORS } from '../theme/theme.ts';
  import { gridError, snapOffset, type SnapMode } from '../backing/align.ts';
  import ArrowClockwise from '../ui/icons/ArrowClockwise.svelte';
  import ArrowCounterClockwise from '../ui/icons/ArrowCounterClockwise.svelte';
  import RecordDot from '../ui/icons/Record.svelte';
  import Stop from '../ui/icons/Stop.svelte';

  let { app, backing }: { app: App; backing: BackingSession } = $props();

  let inputOpen = $state(false);
  // In a small window the side panel lies where Input… opens: the one opened last is there.
  const covers = () => window.innerWidth < NARROW_WIDTH;
  function toggleInput() {
    inputOpen = !inputOpen;
    if (inputOpen && covers()) app.closePanel();
  }
  $effect(() => {
    if (app.panel && covers()) inputOpen = false;
  });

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
      selectTake(index, take.id);
    } finally {
      converting = false;
    }
  }
  const recBusy = $derived(!!app.rec && app.rec.status !== 'idle');
  const armedName = $derived(app.rec ? (app.mixer[app.rec.armed]?.name ?? null) : null);

  const RULER_H = 46;
  const TAB_H = 44;
  const TAKE_H = 48;
  const CLIP_H = 64;
  const NUDGES = [-100, -10, -1, 1, 10, 100];

  type Lane =
    | { kind: 'tab'; key: string; track: MixerTrack; color: string; h: number }
    | { kind: 'take'; key: string; track: MixerTrack; take: Take; active: boolean; color: string; h: number }
    | { kind: 'clip'; key: string; clip: Clip; color: string; h: number };

  const tl = $derived(app.timeline);
  const totalMs = $derived(tl?.totalMs ?? 0);

  const lanes = $derived.by((): Lane[] => {
    const out: Lane[] = [];
    // Every song track (docs/27): its tab lane, then its takes, newest first.
    for (const t of app.mixer) {
      const color = TRACK_COLORS[t.index % TRACK_COLORS.length]!;
      out.push({ kind: 'tab', key: `tab${t.index}`, track: t, color, h: TAB_H });
      const active = app.rec?.activeOf(t.index) ?? null;
      const takes = [...(app.rec?.takesOf(t.index) ?? [])].reverse();
      // Collapsed: the take that plays (the newest when the synth plays) and the selected one, so none is out of reach.
      const shown = new Set([active?.id ?? takes[0]?.id, selTake?.index === t.index ? selTake.id : undefined]);
      for (const take of expanded[t.index] ? takes : takes.filter((x) => shown.has(x.id)))
        out.push({ kind: 'take', key: `take${take.id}`, track: t, take, active: take.id === active?.id, color, h: TAKE_H });
    }
    backing.list.forEach((clip, i) => out.push({ kind: 'clip', key: `clip${clip.id}`, clip, color: TRACK_COLORS[(i + 2) % TRACK_COLORS.length]!, h: CLIP_H }));
    return out;
  });
  /** Tracks whose every take is listed, not only the one that plays. */
  let expanded = $state<Record<number, boolean>>({});
  /** The selected take (the inspector shows it); a clip selection clears it and the other way round. */
  let selTake = $state<{ index: number; id: string } | null>(null);
  const takeSel = $derived(selTake ? (app.rec?.takesOf(selTake.index).find((t) => t.id === selTake!.id) ?? null) : null);
  function selectTake(index: number, id: string) {
    backing.select(null);
    selTake = { index, id };
  }
  $effect(() => {
    if (backing.selected) selTake = null;
  });

  // Undo for take changes made here (which take plays, offset, name). Ctrl+Z undoes these while a take is
  // selected, clip changes otherwise. Changes of one kind to one take within 1.5 s are one step.
  type TakeStep = { index: number; id: string; key: string; at: number; active?: string | null; offsetMs?: number; name?: string };
  let takeUndo = $state<TakeStep[]>([]);
  function remember(index: number, id: string, key: 'active' | 'offsetMs' | 'name') {
    const rec = app.rec;
    if (!rec) return;
    const now = performance.now();
    const last = takeUndo.at(-1);
    if (last && last.id === id && last.key === key && now - last.at < 1500) {
      last.at = now;
      return;
    }
    const take = rec.takesOf(index).find((t) => t.id === id);
    const step: TakeStep = { index, id, key, at: now };
    if (key === 'active') step.active = rec.activeOf(index)?.id ?? null;
    if (key === 'offsetMs') step.offsetMs = take?.offsetMs ?? 0;
    if (key === 'name') step.name = take?.name ?? '';
    takeUndo = [...takeUndo.slice(-99), step];
  }
  function undoTake() {
    const rec = app.rec;
    const step = takeUndo.at(-1);
    if (!rec || !step) return;
    takeUndo = takeUndo.slice(0, -1);
    if (step.key === 'active') void rec.choose(step.index, step.active ?? null);
    else if (step.key === 'offsetMs') void rec.nudge(step.index, step.id, step.offsetMs ?? 0);
    else if (step.key === 'name') void rec.rename(step.index, step.id, step.name ?? '');
  }
  function chooseTake(index: number, id: string | null) {
    const rec = app.rec;
    if (!rec || (rec.activeOf(index)?.id ?? null) === id) return;
    remember(index, id ?? rec.activeOf(index)!.id, 'active');
    void rec.choose(index, id);
  }
  // Right-click menu on a take (docs/23), the same commands as the inspector.
  function takeHost(index: number): TakeMenuHost {
    const rec = app.rec!;
    const find = (id: string) => rec.takesOf(index).find((x) => x.id === id);
    return {
      busy: rec.status !== 'idle',
      exporting: !!rec.exporting,
      alignBlocker: rec.alignBlocker,
      aligning: !!rec.aligning,
      transcribeEnabled: rec.transcribeEnabled,
      transcribeBlocker: rec.transcribeBlocker,
      isDrums: !!app.mixer[index]?.isPercussion,
      canReveal: rec.canReveal,
      exportedTo: rec.exportedTo,
      defaultOffset: rec.defaultOffset,
      offsetRange: OFFSET_RANGE,
      choose: (id) => chooseTake(index, id),
      startRename: (id) => selectTake(index, id),
      nudge: (id, ms) => {
        remember(index, id, 'offsetMs');
        void rec.nudge(index, id, ms);
      },
      autoAlign: (id) => {
        remember(index, id, 'offsetMs');
        void rec.autoAlign(index, id);
      },
      transcribe: (id) => void rec.transcribe(index, id),
      useOffsetAsDefault: (id) => {
        const t = find(id);
        if (t) rec.useOffsetAsDefault(t);
      },
      exportTake: (id) => {
        const t = find(id);
        if (t) void rec.exportTake(index, t);
      },
      showExport: () => rec.showExport(),
      remove: (id) => {
        if (selTake?.id === id) selTake = null;
        void rec.remove(index, id);
      },
    };
  }
  const takeCtx = (index: number, t: Take) => ({
    state: app.contextMenu,
    label: t.name,
    items: () => () => takeMenu(takeHost(index), { id: t.id, name: t.name, offsetMs: t.offsetMs, active: app.rec?.activeOf(index)?.id === t.id, everyone: app.rec?.deletesForEveryone(t) }),
  });
  const takeLength = (ms: number) => {
    const s = Math.round(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  const takeWhen = (t: Take) => {
    const d = t.createdAt ? new Date(t.createdAt) : null;
    return d && !Number.isNaN(d.getTime()) ? d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  };
  const lanesH = $derived(lanes.reduce((s, l) => s + l.h, 0));
  const laneTop = (i: number) => RULER_H + lanes.slice(0, i).reduce((s, l) => s + l.h, 0);

  // ── Zoom and scroll ──────────────────────────────────────────────────
  let scroller = $state<HTMLDivElement>();
  let viewW = $state(800);
  let scrollLeft = $state(0);
  let pxPerMs = $state(0.05);
  let fitted = false;
  const scale: Scale = $derived({ pxPerMs });
  const contentW = $derived(Math.max(viewW, msToX(scale, Math.max(totalMs, ...backing.list.map((c) => clipSpan(c, totalMs).endMs))) + 200));

  function fit() {
    pxPerMs = fitZoom(totalMs, viewW);
    if (scroller) scroller.scrollLeft = 0;
  }
  $effect(() => {
    if (!fitted && totalMs > 0 && viewW > 0) {
      fitted = true;
      untrack(fit);
    }
  });
  // The zoom slider is logarithmic.
  const zoomPos = $derived(Math.log(pxPerMs / ZOOM_RANGE[0]) / Math.log(ZOOM_RANGE[1] / ZOOM_RANGE[0]));
  function setZoom(pos: number, anchorX = viewW / 2) {
    const ms = xToMs(scale, scrollLeft + anchorX);
    pxPerMs = ZOOM_RANGE[0] * Math.pow(ZOOM_RANGE[1] / ZOOM_RANGE[0], Math.min(1, Math.max(0, pos)));
    queueMicrotask(() => {
      if (scroller) scroller.scrollLeft = Math.max(0, msToX({ pxPerMs }, ms) - anchorX);
    });
  }
  function onWheel(e: WheelEvent) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const rect = scroller!.getBoundingClientRect();
    setZoom(zoomPos - e.deltaY * 0.0015, e.clientX - rect.left);
  }

  // ── Drawing ──────────────────────────────────────────────────────────
  let canvas = $state<HTMLCanvasElement>();
  const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  /** A theme colour at `share` %, over whatever is there. */
  const faded = (color: string, share: number) => `color-mix(in srgb, ${color} ${share}%, transparent)`;
  const takePeaks = new WeakMap<Float32Array, Peaks>();
  function peaksOfTake(id: string): Peaks | null {
    const s = app.rec?.samplesOf(id);
    if (!s) return null;
    let p = takePeaks.get(s);
    if (!p) takePeaks.set(s, (p = computePeaks([s])));
    return p;
  }
  // Note onsets per track, cached per render (rebuilding walks the whole score).
  let notesCache: { version: number; map: Map<number, number[]> } = { version: -1, map: new Map() };
  function onsets(track: number): number[] {
    if (notesCache.version !== app.renderVersion) notesCache = { version: app.renderVersion, map: new Map() };
    let ms = notesCache.map.get(track);
    if (!ms) {
      ms = app.player?.noteTrack(track)?.beats.map((b) => b.ms) ?? [];
      notesCache.map.set(track, ms);
    }
    return ms;
  }

  function drawWave(ctx: CanvasRenderingContext2D, p: Peaks, rate: number, color: string, top: number, h: number, x0: number, x1: number, fileMsAtX: (x: number) => number | null) {
    const mid = top + h / 2;
    const amp = h / 2 - 3;
    ctx.fillStyle = color;
    const msPerPx = 1 / pxPerMs;
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(viewW, x1); x++) {
      const f = fileMsAtX(x);
      if (f === null) continue;
      const r = peakRange(p, rate, f, f + msPerPx);
      if (!r) continue;
      const y0 = mid - r[1] * amp;
      const y1 = mid - r[0] * amp;
      ctx.fillRect(x, y0, 1, Math.max(1, y1 - y0));
    }
  }

  function draw() {
    const c = canvas;
    const t = tl;
    if (!c || !t) return;
    const dpr = window.devicePixelRatio || 1;
    const H = RULER_H + lanesH;
    c.width = Math.round(viewW * dpr);
    c.height = Math.round(H * dpr);
    c.style.width = `${viewW}px`;
    c.style.height = `${H}px`;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewW, H);
    const X = (ms: number) => msToX(scale, ms) - scrollLeft;
    const fromMs = xToMs(scale, scrollLeft);
    const toMs = xToMs(scale, scrollLeft + viewW);
    const text = css('--ink');
    const dim = css('--dim');
    const border = css('--line');
    const onPaint = css('--on-paint');
    const danger = css('--danger');
    ctx.font = `500 12px ${FONT}`;
    ctx.textBaseline = 'middle';

    // Before bar 1 and after the song end: shaded.
    ctx.fillStyle = faded(css('--frame'), 60);
    if (X(0) > 0) ctx.fillRect(0, RULER_H, X(0), lanesH);
    if (X(totalMs) < viewW) ctx.fillRect(X(totalMs), RULER_H, viewW - X(totalMs), lanesH);

    // Sections and the loop range in the ruler.
    for (const [i, s] of t.sections.entries()) {
      const a = t.bars[s.firstBar];
      const b = t.bars[s.lastBar];
      if (!a || !b || b.endMs < fromMs || a.startMs > toMs) continue;
      const x = X(a.startMs);
      const w = Math.max(2, X(b.endMs) - x - 3);
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x, 1, w, 17, 5);
      ctx.clip();
      ctx.fillStyle = css(partVar(app.partColors[i]));
      ctx.fillRect(x, 1, w, 17);
      ctx.fillStyle = onPaint;
      ctx.font = `700 12px ${FONT}`;
      ctx.fillText(sectionLabel(t, i), x + 7, 10);
      ctx.restore();
    }
    const loop = app.loop;
    if (loop) {
      const a = t.bars[loop.firstBar];
      const b = t.bars[loop.lastBar];
      if (a && b) {
        ctx.fillStyle = faded(text, loop.enabled ? 14 : 4);
        ctx.fillRect(X(a.startMs), 18, X(b.endMs) - X(a.startMs), H - 18);
        ctx.strokeStyle = text;
        ctx.lineWidth = loop.enabled ? 2 : 1;
        ctx.beginPath();
        ctx.moveTo(X(a.startMs), 18);
        ctx.lineTo(X(a.startMs), RULER_H);
        ctx.moveTo(X(b.endMs), 18);
        ctx.lineTo(X(b.endMs), RULER_H);
        ctx.stroke();
      }
    }

    // Grid over every lane; bar numbers in the ruler.
    for (const g of gridLines(t, scale, fromMs, toMs)) {
      const x = Math.round(X(g.ms)) + 0.5;
      ctx.strokeStyle = faded(text, g.bar ? 22 : 7);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, g.bar ? 18 : RULER_H);
      ctx.lineTo(x, H);
      ctx.stroke();
      if (g.bar && g.barIndex !== undefined) {
        ctx.fillStyle = dim;
        ctx.fillText(String(g.barIndex + 1), x + 3, 32);
      }
    }
    ctx.strokeStyle = border;
    ctx.beginPath();
    ctx.moveTo(0, RULER_H - 0.5);
    ctx.lineTo(viewW, RULER_H - 0.5);
    ctx.stroke();

    // Lanes.
    let top = RULER_H;
    for (const lane of lanes) {
      const h = lane.h;
      ctx.strokeStyle = border;
      ctx.beginPath();
      ctx.moveTo(0, top + h - 0.5);
      ctx.lineTo(viewW, top + h - 0.5);
      ctx.stroke();
      if (lane.kind === 'tab') {
        // One block per bar, a dot per note onset.
        ctx.fillStyle = faded(text, 5);
        for (const bar of t.bars) {
          if (bar.endMs < fromMs) continue;
          if (bar.startMs > toMs) break;
          ctx.fillRect(X(bar.startMs) + 1, top + 8, X(bar.endMs) - X(bar.startMs) - 2, h - 16);
        }
        ctx.fillStyle = lane.color;
        const ons = onsets(lane.track.index);
        let lastX = -10;
        for (const ms of ons) {
          if (ms < fromMs) continue;
          if (ms > toMs) break;
          const x = X(ms);
          if (x - lastX < 2) continue;
          lastX = x;
          ctx.fillRect(x - 1, top + h / 2 - 1.5, 3, 3);
        }
      } else if (lane.kind === 'take') {
        const take = lane.take;
        // Only the take that plays is decoded; the others show as blocks.
        const p = lane.active ? peaksOfTake(take.id) : null;
        const start = take.startMs + take.offsetMs;
        const x0 = X(start);
        const x1 = X(start + take.durationMs);
        ctx.fillStyle = `color-mix(in srgb, ${lane.active ? lane.color : dim} ${lane.active ? 14 : 10}%, transparent)`;
        ctx.fillRect(x0, top + 4, x1 - x0, h - 8);
        if (!lane.active) {
          ctx.strokeStyle = `color-mix(in srgb, ${dim} 45%, transparent)`;
          ctx.strokeRect(x0 + 0.5, top + 4.5, x1 - x0 - 1, h - 9);
        }
        if (selTake?.id === take.id) {
          ctx.strokeStyle = text;
          ctx.lineWidth = 2;
          ctx.strokeRect(x0 + 1, top + 5, x1 - x0 - 2, h - 10);
          ctx.lineWidth = 1;
        }
        if (p)
          drawWave(ctx, p, TAKE_RATE, lane.color, top + 4, h - 8, x0, x1, (x) => {
            const f = xToMs(scale, x + scrollLeft) - start;
            return f >= 0 && f < take.durationMs ? f : null;
          });
        ctx.fillStyle = text;
        ctx.fillText(`${take.name} · ${lane.track.name}${lane.active ? '' : ' (not playing)'}`, Math.max(x0, 0) + 6, top + 12);
      } else {
        const clip = lane.clip;
        const { startMs, endMs } = clipSpan(clip, totalMs);
        const x0 = X(startMs);
        const x1 = X(endMs);
        const sel = backing.selected === clip.id;
        ctx.fillStyle = `color-mix(in srgb, ${lane.color} ${sel ? 18 : 10}%, transparent)`;
        ctx.fillRect(x0, top + 4, x1 - x0, h - 8);
        const p = backing.peaksOf(clip.id);
        const len = playedLength(clip);
        if (p)
          drawWave(ctx, p, clip.sampleRate, clip.mute ? dim : lane.color, top + 6, h - 12, x0, x1, (x) => {
            const ms = xToMs(scale, x + scrollLeft);
            if (ms < startMs || ms >= endMs || len <= 0) return null;
            const into = ms - startMs;
            return clip.trimInMs + (clip.repeat ? into % len : into);
          });
        // The part before bar 1 isn't played: red hatching.
        if (startMs < 0 && x0 < X(0)) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(x0, top + 4, Math.min(X(0), x1) - x0, h - 8);
          ctx.clip();
          ctx.strokeStyle = `color-mix(in srgb, ${danger} 70%, transparent)`;
          for (let x = x0 - h; x < Math.min(X(0), x1); x += 6) {
            ctx.beginPath();
            ctx.moveTo(x, top + h - 4);
            ctx.lineTo(x + h, top + 4);
            ctx.stroke();
          }
          ctx.restore();
        }
        // Repeats: a faint line at each loop seam.
        if (clip.repeat && len > 0)
          for (let ms = startMs + len; ms < endMs; ms += len) {
            if (ms < fromMs) continue;
            if (ms > toMs) break;
            ctx.strokeStyle = faded(text, 35);
            ctx.setLineDash([2, 3]);
            ctx.beginPath();
            ctx.moveTo(X(ms) + 0.5, top + 4);
            ctx.lineTo(X(ms) + 0.5, top + h - 4);
            ctx.stroke();
            ctx.setLineDash([]);
          }
        if (!(clip.id in backing.loading) && !p && !backing.isLoaded(clip.id)) {
          ctx.fillStyle = dim;
          ctx.fillText('No waveform', Math.max(x0, 0) + 8, top + h / 2);
        }
      }
      top += h;
    }

    // Song end.
    const xe = Math.round(X(totalMs)) + 0.5;
    ctx.strokeStyle = dim;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(xe, 18);
    ctx.lineTo(xe, H);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = dim;
    ctx.fillText('song end', xe + 4, 40);
  }

  $effect(() => {
    // Everything draw() reads.
    void [canvas, tl, lanes, lanesH, pxPerMs, scrollLeft, viewW, app.loop, backing.version, backing.selected, backing.clips, backing.loading, app.renderVersion, selTake];
    for (const l of lanes) if (l.kind === 'take' && l.active) void app.rec?.samplesOf(l.take.id);
    untrack(draw);
  });

  // ── Playhead ─────────────────────────────────────────────────────────
  let playhead = $state<HTMLDivElement>();
  onMount(() => {
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (!playhead) return;
      // What is heard now: the visual clock minus the output latency, like the score cursor.
      const ms = app.clock.now() - (app.playing ? app.autoLatencyMs + app.settings.audio.latencyOffsetMs : 0);
      const x = msToX({ pxPerMs }, ms);
      playhead.style.transform = `translateX(${x}px)`;
      // Follow the playhead while playing, a page at a time.
      if (app.playing && scroller && (x < scroller.scrollLeft || x > scroller.scrollLeft + viewW - 40)) scroller.scrollLeft = Math.max(0, x - 80);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  });

  function onRulerClick(e: MouseEvent) {
    const t = tl;
    if (!t || !scroller) return;
    const rect = scroller.getBoundingClientRect();
    const ms = Math.max(0, Math.min(totalMs, xToMs(scale, e.clientX - rect.left + scroller.scrollLeft)));
    app.seekTick(msToTick(t, ms));
  }

  // ── Tools: move (drag with snap) and mark beat ─────────────────────────
  let tool = $state<'move' | 'mark'>('move');
  let snap = $state<SnapMode>('beat');
  let tapOpen = $state(false);
  let drag: { id: string; x0: number; offset0: number; moved: boolean } | null = null;

  function onClipDown(e: PointerEvent, c: Clip) {
    if (e.button !== 0) return;
    backing.select(c.id);
    if (tool === 'mark') {
      const rect = scroller!.getBoundingClientRect();
      const songMs = xToMs(scale, e.clientX - rect.left + scroller!.scrollLeft);
      void backing.markBeat(c.id, songMs - c.offsetMs, snap === 'half' ? 'half' : 'beat');
      tool = 'move';
      return;
    }
    drag = { id: c.id, x0: e.clientX, offset0: c.offsetMs, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function onClipMove(e: PointerEvent, c: Clip) {
    if (!drag || drag.id !== c.id) return;
    const dx = e.clientX - drag.x0;
    if (!drag.moved && Math.abs(dx) < 3) return;
    if (!drag.moved) backing.record(`${c.id}:drag:${drag.x0}`);
    drag.moved = true;
    const raw = drag.offset0 + dx / pxPerMs;
    // Alt drags freely, whatever the snap.
    const offsetMs = Math.round(snapOffset(c, raw, e.altKey ? 'off' : snap, tl) * 10) / 10;
    if (offsetMs !== c.offsetMs) backing.update(c.id, { offsetMs }, false);
  }
  function onClipUp() {
    drag = null;
  }

  // ── Clip boxes ───────────────────────────────────────────────────────
  function clipBox(c: Clip) {
    const { startMs, endMs } = clipSpan(c, totalMs);
    return { left: msToX(scale, startMs), width: Math.max(4, (endMs - startMs) * pxPerMs) };
  }

  // ── Inspector ────────────────────────────────────────────────────────
  const sel = $derived(backing.selectedClip);
  let compact = $state(false);
  let tab = $state<'align' | 'tempo' | 'trim'>('align');
  const grid = $derived(sel && tl ? gridError(sel, tl) : null);
  const fmt = (ms: number) => `${ms > 0 ? '+' : ms < 0 ? '−' : ''}${Math.abs(Math.round(ms))} ms`;
  const setNum = (v: string, fn: (n: number) => void) => {
    const n = Number(v.replace(',', '.'));
    if (Number.isFinite(n)) fn(n);
  };
  const panText = (p: number) => (Math.abs(p) < 0.025 ? 'C' : `${p < 0 ? 'L' : 'R'}${Math.round(Math.abs(p) * 100)}`);
  const silentBySpeed = $derived(app.speed !== 1 && backing.list.length > 0);
  // The desktop keeps files in the library folder; the browser build (no file picker of its own) in IndexedDB.
  const storedIn = $derived(
    !app.current ? '' : backing.backend.pickFile ? `${app.current.source === 'shared' ? 'shared' : 'library'}/${app.current.id}/backing` : 'this browser',
  );

  // ── Import ───────────────────────────────────────────────────────────
  let fileInput = $state<HTMLInputElement>();
  function chooseFile() {
    if (backing.backend.pickFile) void backing.pickAndImport();
    else fileInput?.click();
  }
  function onFileInput(e: Event) {
    const f = (e.target as HTMLInputElement).files?.[0];
    (e.target as HTMLInputElement).value = '';
    if (f) void backing.importSource({ file: f, name: f.name });
  }

  function onKey(e: KeyboardEvent) {
    const target = e.target as HTMLElement;
    if (target.closest('input, select, textarea')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      e.stopPropagation();
      if (takeSel && !e.shiftKey) undoTake();
      else if (e.shiftKey) backing.redo();
      else backing.undo();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      e.stopPropagation();
      backing.redo();
      return;
    }
    const c = backing.selectedClip;
    if (!c) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      e.stopPropagation();
      void backing.remove(c.id);
    } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && target.closest('.bt')) {
      e.preventDefault();
      e.stopPropagation();
      const step = e.shiftKey ? 10 : e.altKey ? 100 : 1;
      backing.update(c.id, { offsetMs: c.offsetMs + (e.key === 'ArrowLeft' ? -step : step) });
    }
  }
</script>

<svelte:window onresize={() => (compact = window.innerHeight < 760)} />

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section class="bt" class:compact={compact || app.smallScreen} aria-label="Backing tracks" onkeydown={onKey} {@attach () => void (compact = window.innerHeight < 760)}>
  <div class="toolbar">
    <button class="primary" onclick={chooseFile} disabled={!backing.available}>+ Import audio…</button>
    <span class="hint">or drop a file anywhere</span>
    <input bind:this={fileInput} type="file" hidden accept={BACKING_EXTS.map((e) => `.${e}`).join(',')} onchange={onFileInput} />
    <span class="sep"></span>
    <span class="cap">Tool</span>
    <div class="segmented" role="group" aria-label="Tool">
      <button class:on={tool === 'move'} aria-pressed={tool === 'move'} onclick={() => (tool = 'move')} title="Drag clips to move them">Move</button>
      <button
        class:on={tool === 'mark'}
        aria-pressed={tool === 'mark'}
        onclick={() => (tool = tool === 'mark' ? 'move' : 'mark')}
        title="Click a hit in a waveform: it jumps to the nearest beat line">Mark beat</button
      >
    </div>
    <label class="cap"
      >Snap
      <select bind:value={snap} aria-label="Snap">
        <option value="off">Off</option>
        <option value="beat">Beat</option>
        <option value="half">½ beat</option>
        <option value="10ms">10 ms</option>
      </select></label
    >
    <button class="ghost step" onclick={() => backing.undo()} disabled={!backing.canUndo} title="Undo (Ctrl+Z)" aria-label="Undo clip change"><ArrowCounterClockwise /></button>
    <button class="ghost step" onclick={() => backing.redo()} disabled={!backing.canRedo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo clip change"><ArrowClockwise /></button>
    <span class="sep"></span>
    <label class="zoom"
      >Zoom <input type="range" min="0" max="1" step="0.001" value={zoomPos} oninput={(e) => setZoom(Number(e.currentTarget.value))} aria-label="Zoom" /></label
    >
    <button onclick={fit}>Fit song</button>
    <span class="grow"></span>
    {#if app.rec}
      <button
        class="record"
        class:live={app.rec.status === 'recording'}
        disabled={app.rec.status === 'starting' || app.rec.status === 'saving' || (!recBusy && !armedName)}
        title={recBusy ? 'Stop recording (Shift+R)' : 'Record a take on the armed track (Shift+R)'}
        onclick={() => void app.toggleRecording()}
        >{#if app.rec.status === 'recording'}<Stop size={15} /> Stop{:else}<RecordDot size={15} /> Record{armedName ? ` ${armedName}` : ''}{/if}</button
      >
      <button class:on={inputOpen} aria-expanded={inputOpen} onclick={toggleInput} title="Input device, level, tuner, latency and export settings">Input…</button>
      <button
        onclick={() => void app.rec?.exportWav()}
        disabled={!!app.rec.exporting || !backing.list.length}
        title="Write every track, the backing tracks and a mix as {app.rec.exportExt.toUpperCase()} files{app.rec.canFlac ? ' (format in Settings → General)' : ''}">{app.rec.exporting ?? 'Export mix incl. backing…'}</button
      >
    {/if}
    {#if silentBySpeed}<span class="chip warn" role="status">Backing is silent below 100 % speed</span>{/if}
    {#if storedIn && backing.list.length}<span class="chip" title="Where the files are stored">Stored in {storedIn}</span>{/if}
    <button class="ghost" onclick={() => app.setMode('play')} title="Back to the score (Ctrl+1)">Back to Play</button>
  </div>

  {#if inputOpen && app.rec}<RecordInput {app} rec={app.rec} onClose={() => (inputOpen = false)} />{/if}
  {#if backing.message}<p class="msg" role="status">{backing.message}</p>{/if}
  {#if app.rec?.message && !app.rec.message.startsWith('Exported')}<p class="msg" class:ok={!isProblem(app.rec.message)} role="status">{app.rec.message}</p>{/if}
  {#if app.rec?.message && app.rec.message.startsWith('Exported')}
    <p class="msg ok" role="status">
      {app.rec.message}
      {#if app.rec.exportedTo && app.rec.canReveal}<button class="ghost" onclick={() => app.rec?.showExport()}>Show folder</button>{/if}
    </p>
  {/if}

  <div class="body">
    <div class="heads" style:height="{RULER_H + lanesH}px">
      <div class="ruler-head" style:height="{RULER_H}px">
        <strong>Tracks</strong>
        {#if tl?.bars[0]}<span class="dim">Bars follow the tab at {Math.round(tl.bars[0].tempo * 10) / 10} BPM</span>{/if}
      </div>
      {#each lanes as lane (lane.key)}
        <div class="head" class:sel={lane.kind === 'clip' && backing.selected === lane.clip.id} style:height="{lane.h}px">
          {#if lane.kind === 'clip'}
            {@const c = lane.clip}
            <div class="row">
              <button class="name ghost" onclick={() => backing.select(c.id)} title={c.name}><span class="dot" style:background={lane.color}></span>{c.name}</button>
              <span class="tag">audio</span>
              <button class="ms" class:on={c.mute} aria-pressed={c.mute} title="Mute" aria-label="Mute {c.name}" onclick={() => backing.update(c.id, { mute: !c.mute })}>M</button>
              <button class="ms" class:on={c.solo} aria-pressed={c.solo} title="Solo (among the backing clips)" aria-label="Solo {c.name}" onclick={() => backing.update(c.id, { solo: !c.solo })}>S</button>
            </div>
            <div class="row">
              <input type="range" min="0" max="1.5" step="0.01" value={c.volume} aria-label="{c.name} volume" oninput={(e) => backing.update(c.id, { volume: Number(e.currentTarget.value) })} />
              <span class="num">{Math.round(c.volume * 100)}</span>
              <input type="range" min="-1" max="1" step="0.05" value={c.pan} aria-label="{c.name} pan" class="pan mid" oninput={(e) => backing.update(c.id, { pan: Number(e.currentTarget.value) })} />
              <span class="num">{panText(c.pan)}</span>
            </div>
            {#if c.id in backing.loading}<div class="loading" style:width="{(backing.loading[c.id] ?? 0) * 100}%"></div>{/if}
          {:else if lane.kind === 'take'}
            {@const tk = lane.take}
            {@const t = lane.track}
            <div class="row take-head" class:sel={selTake?.id === tk.id} use:contextMenu={takeCtx(t.index, tk)}>
              <input
                type="radio"
                name="plays-{t.index}"
                checked={lane.active}
                disabled={app.rec?.status !== 'idle'}
                aria-label="Play {tk.name} instead of the synth"
                title="Play this take instead of the synth"
                onchange={() => chooseTake(t.index, tk.id)}
              />
              <button class="name ghost" onclick={() => selectTake(t.index, tk.id)} title={tk.name}>{tk.name}</button>
              <span class="num">{takeLength(tk.durationMs)}</span>
            </div>
            <div class="row dim small">{takeWhen(tk)}{tk.punch ? ` · punch ${tk.punch.from + 1}–${tk.punch.to + 1}` : ''}{tk.by ? ` · ${tk.by}` : ''}</div>
          {:else}
            {@const t = lane.track}
            {@const n = app.rec?.takesOf(t.index).length ?? 0}
            {@const playing = app.rec?.activeOf(t.index)}
            <div class="row">
              {#if app.rec?.recordable.includes(t.index)}
                <button
                  class="arm"
                  class:on={app.rec.armed === t.index}
                  aria-pressed={app.rec.armed === t.index}
                  disabled={recBusy}
                  aria-label="Arm {t.name} for recording"
                  title="Record onto this track"
                  onclick={() => app.rec && (app.rec.armed = t.index)}><RecordDot size={14} /></button
                >
              {/if}
              <span class="name"><span class="dot" style:background={lane.color}></span>{t.name}</span>
              {#if app.rec}
                <button
                  class="ms synth"
                  class:on={!playing}
                  aria-pressed={!playing}
                  aria-label="Synth for {t.name}"
                  disabled={!playing || app.rec.status !== 'idle'}
                  title={playing ? 'Play the synth (the tab) instead of the take' : 'The synth plays this track'}
                  onclick={() => chooseTake(t.index, null)}>Synth</button
                >
                {#if n > 1}
                  <button
                    class="ms more"
                    aria-expanded={!!expanded[t.index]}
                    title={expanded[t.index] ? 'Show only the take that plays' : 'Show every take of this track'}
                    onclick={() => (expanded = { ...expanded, [t.index]: !expanded[t.index] })}>{n} takes {expanded[t.index] ? '▾' : '▸'}</button
                  >
                {/if}
              {:else}
                <span class="tag">tab</span>
              {/if}
              <button class="ms" class:on={t.mute} aria-pressed={t.mute} title="Mute" aria-label="Mute {t.name}" onclick={() => app.toggleMute(t.index)}>M</button>
              <button class="ms" class:on={t.solo} aria-pressed={t.solo} title="Solo" aria-label="Solo {t.name}" onclick={() => app.toggleSolo(t.index)}>S</button>
            </div>
            <div class="row">
              <input type="range" min="0" max="1.5" step="0.01" value={t.volume} aria-label="{t.name} volume" oninput={(e) => app.updateTrack(t.index, { volume: Number(e.currentTarget.value) })} />
              <span class="num">{Math.round(t.volume * 100)}</span>
              <input type="range" min="-1" max="1" step="0.05" value={t.pan} aria-label="{t.name} pan" class="pan mid" oninput={(e) => app.updateTrack(t.index, { pan: Number(e.currentTarget.value) })} />
              <span class="num">{panText(t.pan)}</span>
            </div>
          {/if}
        </div>
      {/each}
    </div>

    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div class="scroller" role="region" aria-label="Timeline" tabindex="0" bind:this={scroller} bind:clientWidth={viewW} onscroll={() => (scrollLeft = scroller!.scrollLeft)} onwheel={onWheel}>
      <div class="content" style:width="{contentW}px" style:height="{RULER_H + lanesH}px">
        <canvas bind:this={canvas}></canvas>
        <button class="ruler" style:width="{contentW}px" style:height="{RULER_H}px" onclick={onRulerClick} aria-label="Move the playhead" tabindex="-1"></button>
        {#each lanes as lane, i (lane.key)}
          {#if lane.kind === 'take'}
            {@const tk = lane.take}
            {@const x0 = msToX(scale, tk.startMs + tk.offsetMs)}
            <button
              class="take"
              style:left="{x0}px"
              style:width="{Math.max(6, msToX(scale, tk.startMs + tk.offsetMs + tk.durationMs) - x0)}px"
              style:top="{laneTop(i) + 4}px"
              style:height="{lane.h - 8}px"
              aria-pressed={selTake?.id === tk.id}
              aria-label="{tk.name}, {lane.track.name}"
              use:contextMenu={takeCtx(lane.track.index, tk)}
              onclick={() => selectTake(lane.track.index, tk.id)}
            ></button>
          {:else if lane.kind === 'clip'}
            {@const c = lane.clip}
            {@const box = clipBox(c)}
            <button
              class="clip"
              class:sel={backing.selected === c.id}
              class:muted={c.mute}
              style:left="{box.left}px"
              style:width="{box.width}px"
              style:top="{laneTop(i) + 4}px"
              style:height="{lane.h - 8}px"
              style:--c={lane.color}
              aria-pressed={backing.selected === c.id}
              class:marking={tool === 'mark'}
              aria-label="{c.name}, starts at {(c.offsetMs / 1000).toFixed(3)} s"
              onclick={() => backing.select(c.id)}
              onpointerdown={(e) => onClipDown(e, c)}
              onpointermove={(e) => onClipMove(e, c)}
              onpointerup={onClipUp}
              onpointercancel={onClipUp}
            >
              <span class="label">{c.name} · {formatDuration(playedLength(c))}{c.partial ? ' · partial' : ''}</span>
            </button>
          {/if}
        {/each}
        <div class="playhead" bind:this={playhead} style:height="{RULER_H + lanesH}px"></div>
      </div>
      {#if !backing.list.length}
        <div class="empty-wrap" style:width="{viewW}px">
          <BackingImport {app} {backing} onChoose={chooseFile} />
        </div>
      {/if}
    </div>
  </div>

  {#if tapOpen && sel}
    <TapAlong {app} {backing} clip={sel} onClose={() => (tapOpen = false)} />
  {/if}

  {#if backing.importing && backing.list.length}
    <div class="overlay"><BackingImport {app} {backing} onChoose={chooseFile} /></div>
  {/if}

  <div class="inspector">
    {#if sel}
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
            <h3>Alignment · <input class="clip-name" type="text" value={sel.name} aria-label="Clip name" onchange={(e) => backing.update(sel.id, { name: e.currentTarget.value })} /></h3>
            <div class="row">
              <label for="bt-offset">Offset</label>
              <input id="bt-offset" type="number" step="1" value={Math.round(sel.offsetMs * 10) / 10} onchange={(e) => setNum(e.currentTarget.value, (n) => backing.update(sel.id, { offsetMs: n }))} />
              <span>ms</span>
              {#each NUDGES as d (d)}
                <button class="nudge" onclick={() => backing.update(sel.id, { offsetMs: sel.offsetMs + d })}>{d > 0 ? `+${d}` : `−${-d}`}</button>
              {/each}
            </div>
            <div class="row">
              <button onclick={() => void backing.autoDetect(sel.id)} disabled={backing.detecting === sel.id} title="Find the first beat and the tempo, and put that beat on bar 1"
                >{backing.detecting === sel.id ? 'Finding the beat…' : 'Auto-detect'}</button
              >
              <button class:on={tool === 'mark'} onclick={() => (tool = tool === 'mark' ? 'move' : 'mark')} title="Then click the first beat in the waveform">Mark first beat</button>
              <button onclick={() => (tapOpen = true)} disabled={!tl}>Tap along</button>
              <button onclick={() => backing.update(sel.id, { offsetMs: 0 })} disabled={sel.offsetMs === 0}>Reset</button>
              <button class="ghost danger" onclick={() => void backing.remove(sel.id)}>Remove clip</button>
            </div>
            {#if tool === 'mark'}<p class="small accent" role="status">Click a hit in the waveform: it goes on the nearest {snap === 'half' ? 'half beat' : 'beat'}.</p>{/if}
            {#if grid}
              <p class="small" class:bad={Math.abs(grid.firstMs) > 10 || (grid.lastMs !== null && Math.abs(grid.lastMs) > 10)}>
                First beat <strong>{fmt(grid.firstMs)}</strong> from the grid{#if grid.lastMs !== null}
                  · last beat <strong>{fmt(grid.lastMs)}</strong>{/if}.
                {#if grid.lastMs !== null && Math.abs(grid.lastMs - grid.firstMs) > 20 && sel.fileBpm && tl?.bars[0]}
                  Drift of {Math.round(Math.abs(grid.lastMs - grid.firstMs))} ms over the song: the file is {sel.fileBpm} BPM, the tab {Math.round(tl.bars[0].tempo * 10) / 10}.
                  Stretching the audio to the tab comes in a later version.
                {/if}
              </p>
            {/if}
            <p class="dim small">
              The file's first sample plays at {(sel.offsetMs / 1000).toFixed(3)} s. Arrow keys nudge 1 ms (Shift 10, Alt 100). {sel.codec.toUpperCase()}
              {(sel.sampleRate / 1000).toFixed(1)} kHz {sel.channels === 1 ? 'mono' : 'stereo'} · {formatDuration(sel.durationMs)} · {formatBytes(sel.bytes)}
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
                value={sel.fileBpm ?? ''}
                placeholder="?"
                onchange={(e) => setNum(e.currentTarget.value, (n) => backing.update(sel.id, { fileBpm: n > 0 ? n : undefined }))}
              />
              <span class="dim">BPM</span>
              <button class="nudge" disabled={!sel.fileBpm} onclick={() => sel.fileBpm && backing.update(sel.id, { fileBpm: sel.fileBpm / 2 })}>½×</button>
              <button class="nudge" disabled={!sel.fileBpm} onclick={() => sel.fileBpm && backing.update(sel.id, { fileBpm: sel.fileBpm * 2 })}>2×</button>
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
              <input id="bt-in" type="number" step="0.01" min="0" value={(sel.trimInMs / 1000).toFixed(2)} onchange={(e) => setNum(e.currentTarget.value, (n) => backing.update(sel.id, { trimInMs: n * 1000 }))} />
              <span>s</span>
              <label for="bt-out">End at</label>
              <input
                id="bt-out"
                type="number"
                step="0.01"
                min="0"
                value={((sel.durationMs - sel.trimOutMs) / 1000).toFixed(2)}
                onchange={(e) => setNum(e.currentTarget.value, (n) => backing.update(sel.id, { trimOutMs: sel.durationMs - n * 1000 }))}
              />
              <span>s</span>
            </div>
            <div class="row">
              <label for="bt-fade">Fade</label>
              <input id="bt-fade" type="number" step="10" min="0" value={sel.fadeMs} onchange={(e) => setNum(e.currentTarget.value, (n) => backing.update(sel.id, { fadeMs: n }))} />
              <span>ms in/out</span>
            </div>
            <div class="row">
              <label for="bt-gain">Gain</label>
              <input id="bt-gain" type="range" min={GAIN_RANGE[0]} max={GAIN_RANGE[1]} step="0.5" value={sel.gainDb} oninput={(e) => backing.update(sel.id, { gainDb: Number(e.currentTarget.value) })} />
              <span>{sel.gainDb > 0 ? '+' : ''}{sel.gainDb} dB</span>
            </div>
            <label class="check"><input type="checkbox" checked={sel.repeat} onchange={(e) => backing.update(sel.id, { repeat: e.currentTarget.checked })} /> Repeat file to fill the song</label>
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
                  onclick={() => void clipToTake(sel)}>{converting ? 'Adding…' : 'Add take'}</button
                >
              </div>
            {/if}
          </div>
        {/if}
      </div>
    {:else if takeSel && selTake && app.rec}
      <TakeInspector
        {app}
        rec={app.rec}
        index={selTake.index}
        take={takeSel}
        canUndo={takeUndo.length > 0}
        onUndo={undoTake}
        onChange={(key) => remember(selTake!.index, takeSel!.id, key)}
        onChoose={(id) => chooseTake(selTake!.index, id)}
      />
    {:else if backing.list.length}
      <p class="dim pick">Select a clip to line it up, trim it or set its level. Click the ruler to move the playhead.</p>
    {/if}
  </div>
</section>

<style>
  .bt {
    position: absolute;
    inset: 0;
    z-index: 8;
    /* A column, not grid rows: the messages between the toolbar and the tracks come and go. */
    display: flex;
    flex-direction: column;
    background: var(--page);
    min-height: 0;
  }
  .arm {
    width: 22px;
    height: 22px;
    padding: 0;
    border-radius: 50%;
    font-size: 12px;
    line-height: 1;
    color: var(--dim);
    flex: none;
  }
  .arm.on {
    color: var(--ink);
    background: var(--key2);
  }
  .record.live {
    background: var(--record);
    color: var(--on-ink);
  }
  .toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--line);
    flex-wrap: wrap;
  }
  .hint,
  .dim {
    color: var(--dim);
  }
  .hint {
    font-size: 12px;
  }
  /* Room between the groups, no line. */
  .sep {
    width: 1px;
    margin: 0 -4px;
  }
  .grow {
    flex: 1;
  }
  .zoom {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--dim);
  }
  .step {
    padding: 5px 6px;
  }
  .zoom input {
    width: 106px;
  }
  .chip {
    font-size: 12.5px;
    color: var(--dim);
    border-radius: 999px;
    background: var(--key);
    padding: 2px 9px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 260px;
  }
  .cap {
    color: var(--dim);
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .clip.marking {
    cursor: crosshair;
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
  .chip.warn {
    color: var(--ink);
  }
  .msg.ok {
    color: var(--ink);
  }
  .msg {
    margin: 0;
    padding: 6px 12px;
    color: var(--danger);
    border-bottom: 1px solid var(--line);
  }
  .body {
    flex: 1 1 0;
    display: grid;
    grid-template-columns: 270px 1fr;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    align-items: start;
  }
  .heads {
    border-right: 1px solid var(--line);
    background: var(--frame);
    position: sticky;
    left: 0;
  }
  .ruler-head {
    display: flex;
    flex-direction: column;
    justify-content: center;
    padding: 0 10px;
    border-bottom: 1px solid var(--line);
    font-size: 12px;
  }
  .ruler-head .dim {
    font-size: 12.5px;
  }
  .head {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 2px;
    padding: 0 8px;
    border-bottom: 1px solid var(--line);
    font-size: 12px;
  }
  .head.sel {
    background: var(--key);
  }
  .head .row {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }
  .head .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-align: left;
    padding: 0;
    color: var(--ink);
    font-weight: 500;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .dot {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
  }
  .tag {
    font-size: 12px;
    color: var(--dim);
    border-radius: 999px;
    background: var(--key);
    padding: 1px 7px;
  }
  .ms {
    padding: 0 5px;
    font-size: 12px;
    min-width: 24px;
  }
  .head input[type='range'] {
    width: 62px;
  }
  .head .num {
    font-size: 12px;
    color: var(--dim);
    width: 26px;
  }
  .loading {
    position: absolute;
    left: 0;
    bottom: 0;
    height: 2px;
    background: var(--ink);
  }
  .scroller {
    position: relative;
    overflow-x: auto;
    overflow-y: hidden;
    min-width: 0;
  }
  .content {
    position: relative;
  }
  canvas {
    position: sticky;
    left: 0;
    top: 0;
    display: block;
    pointer-events: none;
  }
  .ruler {
    position: absolute;
    left: 0;
    top: 0;
    background: none;
    border: none;
    border-radius: 0;
    padding: 0;
    cursor: text;
  }
  .ruler:hover:not(:disabled) {
    background: color-mix(in srgb, var(--ink) 3%, transparent);
  }
  .take {
    position: absolute;
    background: none;
    border: 0;
    padding: 0;
    border-radius: 4px;
  }
  .take:hover {
    background: color-mix(in srgb, var(--ink) 4%, transparent);
  }
  .take-head.sel .name {
    color: var(--ink);
  }
  .small {
    font-size: 12.5px;
  }
  .clip {
    position: absolute;
    background: none;
    border: 1px solid color-mix(in srgb, var(--c) 70%, transparent);
    border-radius: 4px;
    padding: 0;
    text-align: left;
    overflow: hidden;
  }
  .clip:hover:not(:disabled) {
    background: color-mix(in srgb, var(--ink) 4%, transparent);
  }
  .clip.sel {
    border: 2px solid var(--ink);
  }
  .clip.muted {
    border-style: dashed;
  }
  .clip .label {
    position: sticky;
    left: 0;
    display: inline-block;
    margin: 2px 4px;
    padding: 0 4px;
    font-size: 12.5px;
    background: var(--page);
    border-radius: 3px;
    white-space: nowrap;
  }
  .playhead {
    position: absolute;
    left: 0;
    top: 0;
    width: 2px;
    margin-left: -1px;
    background: var(--ink);
    pointer-events: none;
  }
  /* Below the track lanes (docs/27: the lanes stay visible with no clips yet). */
  .empty-wrap {
    position: sticky;
    left: 0;
    display: grid;
    place-items: center;
    padding: 16px 0;
    pointer-events: none;
  }
  .empty-wrap > :global(*) {
    pointer-events: auto;
  }
  .overlay {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: var(--scrim);
    z-index: 6;
  }
  .inspector {
    border-top: 1px solid var(--line);
    background: var(--frame);
    min-height: 0;
  }
  .inspector:not(:has(*)) {
    display: none;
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
  .pick {
    margin: 0;
    padding: 14px;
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
