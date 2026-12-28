/**
 * What the parts of Tracks share (docs/26, docs/27): which lanes there are, what is selected, zoom and scroll, the tool
 * and Undo. The view (Tracks.svelte) makes one while it is open, and `app.tracks` is it: the toolbar over the card and the
 * side panel read it from there.
 */
import { untrack } from 'svelte';
import type { App, MixerTrack } from '../../app.svelte.ts';
import { snapOffset, type SnapMode } from '../../backing/align.ts';
import { computePeaks, type Peaks } from '../../backing/backend.ts';
import { clipSpan, type Clip } from '../../backing/clips.ts';
import { fitZoom, msToX, xToMs, ZOOM_RANGE, type Scale } from '../../backing/scale.ts';
import type { BackingSession } from '../../backing/session.svelte.ts';
import { takeMenu, type TakeMenuHost } from '../../menus/recording.ts';
import type { TriggerOptions } from '../../menus/trigger.ts';
import { msToTick } from '../../player/timeline.ts';
import { OFFSET_RANGE, type Take } from '../../recording/takes.ts';
import { takeTitle } from '../../recording/takeText.ts';
import { decodeWav } from '../../recording/wav.ts';
import type { NoteMark } from '../../views/noteTrack.ts';

export const HEAD_W = 236;
/** A finger needs higher buttons (app.css), so the ruler and the heads are higher too. */
const touch = window.matchMedia('(pointer: coarse)').matches;
export const RULER_H = touch ? 72 : 52;
const LANE_H = touch ? 104 : 92;
const NOTES_H = touch ? 104 : 80;
const TAKE_H = 58;
const MORE_H = touch ? 52 : 38;
/** With more takes than this beside the one that plays, only the newest two show at first. */
const ALL_SHOWN = 3;

export type Lane =
  /** A track of the song, with the take that plays, or its notes when the synth does. */
  | { kind: 'track'; key: string; track: MixerTrack; take: Take | null; h: number }
  /** A take that doesn't play. */
  | { kind: 'take'; key: string; track: MixerTrack; take: Take; h: number }
  /** The button that shows a track's other takes, or puts them away. */
  | { kind: 'more'; key: string; track: MixerTrack; hidden: number; h: number }
  | { kind: 'clip'; key: string; clip: Clip; h: number };

type TakeStep = { index: number; id: string; key: string; at: number; active?: string | null; offsetMs?: number; name?: string };

export class TracksView {
  constructor(
    readonly app: App,
    readonly backing: BackingSession,
  ) {}

  readonly tl = $derived.by(() => this.app.timeline);
  readonly totalMs = $derived(this.tl?.totalMs ?? 0);

  // ── Lanes ────────────────────────────────────────────────────────────
  /** Tracks whose every take is listed. */
  private expanded = $state<Record<number, boolean>>({});

  readonly lanes = $derived.by((): Lane[] => {
    const out: Lane[] = [];
    const rec = this.app.rec;
    // Every song track (docs/27) with the take that plays, then its other takes, newest first.
    for (const t of this.app.mixer) {
      const active = rec?.activeOf(t.index) ?? null;
      out.push({ kind: 'track', key: `tab${t.index}`, track: t, take: active, h: active ? LANE_H : NOTES_H });
      const others = [...(rec?.takesOf(t.index) ?? [])].reverse().filter((x) => x.id !== active?.id);
      const all = others.length <= ALL_SHOWN || !!this.expanded[t.index];
      // The selected one is always there, so that what the panel shows is in sight.
      const shown = all ? others : others.filter((x, i) => i < 2 || x.id === this.selTake?.id);
      for (const take of shown) out.push({ kind: 'take', key: `take${take.id}`, track: t, take, h: TAKE_H });
      if (others.length > ALL_SHOWN)
        out.push({ kind: 'more', key: `more${t.index}`, track: t, hidden: others.length - shown.length, h: MORE_H });
    }
    for (const clip of this.backing.list) out.push({ kind: 'clip', key: `clip${clip.id}`, clip, h: LANE_H });
    return out;
  });
  readonly lanesH = $derived(this.lanes.reduce((s, l) => s + l.h, 0));
  laneTop(i: number): number {
    return this.lanes.slice(0, i).reduce((s, l) => s + l.h, 0);
  }
  toggleTakes(index: number): void {
    this.expanded = { ...this.expanded, [index]: !this.expanded[index] };
  }

  readonly recBusy = $derived.by(() => !!this.app.rec && this.app.rec.status !== 'idle');

  // ── What is selected: a take or an audio clip ─────────────────────────
  /** The selected take; a clip selection clears it and the other way round. */
  selTake = $state<{ index: number; id: string } | null>(null);
  readonly takeSel = $derived.by(() => {
    const s = this.selTake;
    return s ? (this.app.rec?.takesOf(s.index).find((t) => t.id === s.id) ?? null) : null;
  });
  readonly clipSel = $derived.by(() => this.backing.selectedClip);
  selectTake(index: number, id: string): void {
    this.backing.select(null);
    this.selTake = { index, id };
  }
  selectClip(id: string): void {
    this.selTake = null;
    this.backing.select(id);
  }

  // Undo for take changes made here (which take plays, offset, name). Ctrl+Z undoes these while a take is
  // selected, clip changes otherwise. Changes of one kind to one take within 1.5 s are one step.
  private takeUndo = $state<TakeStep[]>([]);
  readonly canUndoTake = $derived(this.takeUndo.length > 0);
  /** Call before a change to a take. */
  remember(index: number, id: string, key: 'active' | 'offsetMs' | 'name'): void {
    const rec = this.app.rec;
    if (!rec) return;
    const now = performance.now();
    const last = this.takeUndo.at(-1);
    if (last && last.id === id && last.key === key && now - last.at < 1500) {
      last.at = now;
      return;
    }
    const take = rec.takesOf(index).find((t) => t.id === id);
    const step: TakeStep = { index, id, key, at: now };
    if (key === 'active') step.active = rec.activeOf(index)?.id ?? null;
    if (key === 'offsetMs') step.offsetMs = take?.offsetMs ?? 0;
    if (key === 'name') step.name = take?.name ?? '';
    this.takeUndo = [...this.takeUndo.slice(-99), step];
  }
  undoTake = (): void => {
    const rec = this.app.rec;
    const step = this.takeUndo.at(-1);
    if (!rec || !step) return;
    this.takeUndo = this.takeUndo.slice(0, -1);
    if (step.key === 'active') void rec.choose(step.index, step.active ?? null);
    else if (step.key === 'offsetMs') void rec.nudge(step.index, step.id, step.offsetMs ?? 0);
    else if (step.key === 'name') void rec.rename(step.index, step.id, step.name ?? '');
  };
  readonly canUndo = $derived.by(() => (this.takeSel ? this.canUndoTake : this.backing.canUndo));
  readonly canRedo = $derived.by(() => this.backing.canRedo);
  undo = (): void => (this.takeSel ? this.undoTake() : this.backing.undo());
  redo = (): void => this.backing.redo();

  /** Which take plays instead of the synth; null for the synth. */
  chooseTake(index: number, id: string | null): void {
    const rec = this.app.rec;
    if (!rec || (rec.activeOf(index)?.id ?? null) === id) return;
    this.remember(index, id ?? rec.activeOf(index)!.id, 'active');
    void rec.choose(index, id);
  }

  // Right-click menu on a take (docs/23), the same commands as the inspector.
  private takeHost(index: number): TakeMenuHost {
    const app = this.app;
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
      choose: (id) => this.chooseTake(index, id),
      startRename: (id) => this.selectTake(index, id),
      nudge: (id, ms) => {
        this.remember(index, id, 'offsetMs');
        void rec.nudge(index, id, ms);
      },
      autoAlign: (id) => {
        this.remember(index, id, 'offsetMs');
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
        if (this.selTake?.id === id) this.selTake = null;
        void rec.remove(index, id);
      },
    };
  }
  takeMenu(index: number, t: Take): TriggerOptions {
    return {
      state: this.app.contextMenu,
      label: takeTitle(this.app, t),
      items: () => () =>
        takeMenu(this.takeHost(index), {
          id: t.id,
          name: t.name,
          offsetMs: t.offsetMs,
          active: this.app.rec?.activeOf(index)?.id === t.id,
          everyone: this.app.rec?.deletesForEveryone(t),
        }),
    };
  }

  // ── Zoom and scroll ──────────────────────────────────────────────────
  scroller = $state<HTMLDivElement>();
  /** How much of the song's width shows: the lanes, beside their heads. */
  viewW = $state(800);
  scrollLeft = $state(0);
  pxPerMs = $state(0.05);
  /** The whole song shows, also when the room for it changes. Zooming ends that. */
  private fitted = true;
  readonly scale: Scale = $derived({ pxPerMs: this.pxPerMs });
  /** Bar 1 is at the left edge; what starts before it is reached by scrolling, or shown when a clip does. */
  private readonly fromMs = $derived.by(() => Math.min(0, ...this.backing.list.map((c) => clipSpan(c, this.totalMs).startMs)));
  readonly contentW = $derived.by(() => {
    const clipsEnd = Math.max(0, ...this.backing.list.map((c) => clipSpan(c, this.totalMs).endMs));
    const end = msToX(this.scale, this.totalMs);
    return Math.max(end, clipsEnd > this.totalMs ? msToX(this.scale, clipsEnd) + 60 : 0);
  });

  /** Where song time `ms` is, from the left edge of what shows. */
  x(ms: number): number {
    return msToX(this.scale, ms) - this.scrollLeft;
  }
  /** The song time at a point of the window. */
  msAt(clientX: number): number {
    const left = this.scroller?.getBoundingClientRect().left ?? 0;
    return xToMs(this.scale, clientX - left + this.scrollLeft);
  }
  private scrollTo(left: number): void {
    // The content has its new width once the page is drawn again.
    queueMicrotask(() => {
      if (!this.scroller) return;
      this.scroller.scrollLeft = Math.max(0, left);
      this.scrollLeft = this.scroller.scrollLeft;
    });
  }
  fit = (): void => {
    this.fitted = true;
    if (!(this.totalMs > 0 && this.viewW > 0)) return;
    this.pxPerMs = fitZoom(this.fromMs, this.totalMs, this.viewW);
    this.scrollTo(msToX(this.scale, this.fromMs));
  };
  /** Call in the view: a new clip takes the selection, and the song is fitted when it comes and when the room for it changes. */
  watch(): void {
    $effect(() => {
      if (this.backing.selected) this.selTake = null;
    });
    $effect(() => {
      void [this.totalMs, this.viewW];
      if (this.fitted) untrack(this.fit);
    });
  }
  // The zoom slider is logarithmic.
  readonly zoomPos = $derived(Math.log(this.pxPerMs / ZOOM_RANGE[0]) / Math.log(ZOOM_RANGE[1] / ZOOM_RANGE[0]));
  setZoom(pos: number, anchorX = this.viewW / 2): void {
    const ms = xToMs(this.scale, this.scrollLeft + anchorX);
    this.fitted = false;
    this.pxPerMs = ZOOM_RANGE[0] * Math.pow(ZOOM_RANGE[1] / ZOOM_RANGE[0], Math.min(1, Math.max(0, pos)));
    this.scrollTo(msToX(this.scale, ms) - anchorX);
  }
  onWheel = (e: WheelEvent): void => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    this.setZoom(this.zoomPos - e.deltaY * 0.0015, e.clientX - this.scroller!.getBoundingClientRect().left);
  };
  /** Bring song time `ms` into view, for the keyboard in the ruler. */
  reveal(fromMs: number, toMs: number): void {
    const [a, b] = [this.x(fromMs), this.x(toMs)];
    if (a < 0 || (b > this.viewW && a > this.viewW - 60)) this.scrollTo(msToX(this.scale, fromMs) - 40);
  }

  seek(clientX: number): void {
    if (this.tl) this.app.seekTick(msToTick(this.tl, Math.max(0, Math.min(this.totalMs, this.msAt(clientX)))));
  }

  // ── What the lanes draw ──────────────────────────────────────────────
  private readonly played = new WeakMap<Float32Array, Peaks>();
  /** Of the takes that don't play: only the peaks are kept, their audio is 11 MB a minute. Null: it can't be read here. */
  private readonly quiet = new Map<string, Peaks | null>();
  private reading = false;
  /** Goes up when another take's waveform can be drawn. */
  peaksRead = $state(0);
  peaksOfTake(id: string): Peaks | null {
    const s = this.app.rec?.samplesOf(id);
    if (!s) return this.quiet.get(id) ?? null;
    let p = this.played.get(s);
    if (!p) this.played.set(s, (p = computePeaks([s])));
    this.quiet.set(id, p);
    return p;
  }
  /** Reads the waveforms that are missing, one at a time, and not while the song plays or a take is recorded. */
  async readPeaks(): Promise<void> {
    if (this.reading) return;
    this.reading = true;
    try {
      for (;;) {
        const rec = this.app.rec;
        if (!rec || this.app.playing || this.recBusy) return;
        const next = this.lanes.find((l) => l.kind === 'take' && !this.quiet.has(l.take.id) && !rec.samplesOf(l.take.id));
        if (next?.kind !== 'take') return;
        const { id } = next.take;
        let peaks: Peaks | null = null;
        try {
          const bytes = await rec.takeWav(id);
          if (bytes) peaks = computePeaks([decodeWav(bytes).channels[0]!]);
        } catch (e) {
          console.error(`reading the waveform of ${next.take.name} failed`, e);
        }
        this.quiet.set(id, peaks);
        this.peaksRead++;
      }
    } finally {
      this.reading = false;
    }
  }
  // Notes per track, cached per render (rebuilding walks the whole score).
  private notesCache: { version: number; map: Map<number, NoteMark[]> } = { version: -1, map: new Map() };
  marksOf(track: number): NoteMark[] {
    const { renderVersion, player } = this.app;
    if (this.notesCache.version !== renderVersion) this.notesCache = { version: renderVersion, map: new Map() };
    let marks = this.notesCache.map.get(track);
    if (!marks) this.notesCache.map.set(track, (marks = player?.noteMarks(track) ?? []));
    return marks;
  }

  // ── Tools: move (drag with snap) and mark beat ─────────────────────────
  tool = $state<'move' | 'mark'>('move');
  snap = $state<SnapMode>('beat');
  tapOpen = $state(false);
  /** The recording settings (RecordInput) are open. */
  inputOpen = $state(false);
  /** A clip is being dragged: the lanes show the beats it can snap to. */
  dragging = $state(false);
  private drag: { id: string; x0: number; offset0: number; moved: boolean } | null = null;

  toggleMark = (): void => void (this.tool = this.tool === 'mark' ? 'move' : 'mark');

  onClipDown(e: PointerEvent, c: Clip): void {
    if (e.button !== 0) return;
    this.selectClip(c.id);
    if (this.tool === 'mark') {
      void this.backing.markBeat(c.id, this.msAt(e.clientX) - c.offsetMs, this.snap === 'half' ? 'half' : 'beat');
      this.tool = 'move';
      return;
    }
    this.drag = { id: c.id, x0: e.clientX, offset0: c.offsetMs, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  onClipMove(e: PointerEvent, c: Clip): void {
    const drag = this.drag;
    if (!drag || drag.id !== c.id) return;
    const dx = e.clientX - drag.x0;
    if (!drag.moved && Math.abs(dx) < 3) return;
    if (!drag.moved) this.backing.record(`${c.id}:drag:${drag.x0}`);
    drag.moved = this.dragging = true;
    const raw = drag.offset0 + dx / this.pxPerMs;
    // Alt drags freely, whatever the snap.
    const offsetMs = Math.round(snapOffset(c, raw, e.altKey ? 'off' : this.snap, this.tl) * 10) / 10;
    if (offsetMs !== c.offsetMs) this.backing.update(c.id, { offsetMs }, false);
  }
  onClipUp = (): void => {
    this.drag = null;
    this.dragging = false;
  };

  // ── Import ───────────────────────────────────────────────────────────
  fileInput = $state<HTMLInputElement>();
  chooseFile = (): void => {
    if (this.backing.backend.pickFile) void this.backing.pickAndImport();
    else this.fileInput?.click();
  };

  // ── Keys, from the view and its toolbar ───────────────────────────────
  onKey = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement;
    if (target.closest('input, select, textarea, [role="dialog"]')) return;
    const handled = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      handled();
      return e.shiftKey ? this.redo() : this.undo();
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      handled();
      return this.redo();
    }
    const c = this.clipSel;
    if (!c) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      handled();
      void this.backing.remove(c.id);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      handled();
      const step = e.shiftKey ? 10 : e.altKey ? 100 : 1;
      this.backing.update(c.id, { offsetMs: c.offsetMs + (e.key === 'ArrowLeft' ? -step : step) });
    }
  };
}
