<script lang="ts">
  import ScoreDescription from './ScoreDescription.svelte';
  import { onMount, untrack } from 'svelte';
  import type { App } from '../app.svelte.ts';
  import { rowCount, spans as selectionSpans, writtenIndexesOf, type NoteInfo } from '@fretline/song-core';
  import { barIndexAtTick, msToTick, sectionLabel } from '../player/timeline.ts';
  import { partLineVar, partVar } from '../theme/partColor.ts';
  import { stageFretPx, stageZoom, stripFit } from '../views/fit.ts';
  import type { Flags } from '../views/flags.ts';
  import { followScrollLeft } from '../views/follow.ts';
  import { contextMenu } from '../menus/trigger.ts';
  import { isMenuKey, keepsNativeMenu } from '../menus/menu.ts';
  import Note from '../ui/icons/Note.svelte';

  let { app }: { app: App } = $props();

  let scroller: HTMLDivElement;
  let stage: HTMLDivElement;
  let host: HTMLDivElement;
  let beatEl: HTMLDivElement;
  let flagLayer: HTMLDivElement;
  let barEl: HTMLDivElement;
  let nextEl: HTMLDivElement;
  let loopLayer: HTMLDivElement;
  let caretEl: HTMLDivElement;
  let caretBarEl: HTMLDivElement;
  let bandLayer: HTMLDivElement;
  let hoverEl: HTMLDivElement;
  let selectionLayer: HTMLDivElement;
  let flashLayer: HTMLDivElement;
  let draftLayer: HTMLDivElement;

  // Plain copies of reactive values the frame loop needs; no proxy reads per frame.
  let latency = 0;
  let horizontal = false;
  let reducedMotion = false;
  let forceRemeasure = true;
  /** A loop is on: its bars are washed, and the next bar isn't. */
  let looping = false;
  /** Where the loop's wash is rounded, by written bar. */
  let loopEdges = new Map<number, Edges>();

  $effect(() => {
    latency = app.autoLatencyMs + app.settings.audio.latencyOffsetMs;
    reducedMotion = app.reducedMotion;
  });
  $effect(() => {
    horizontal = app.view !== 'page';
  });

  /** The height there is for the score. */
  let high = $state(0);

  // Where the zoom follows the room there is (app.zoomFits): one row at least in Focus, the strip's line by the card's height.
  /** The last drawing: at 100 % the height of a track's staves and of the whole row, and in the strip what lies above and below that, in px. */
  let drawn = { staves: 65, row: 140, around: 0 };
  function fit(view: App['view']): number {
    if (view !== 'page') return stripFit({ ...drawn, height: high });
    return stageZoom({ zoom: 1, systemHeight: drawn.row, available: high, fretPx: stageFretPx(high) });
  }
  let fitKey = '';
  /** How often the strip may still grow: its first size comes from the drawing before, which had other tracks or rows. */
  let grow = 0;
  $effect(() => {
    void app.renderVersion;
    const fits = app.zoomFits;
    const shown = app.editing ? [app.editTrack] : app.mixer.filter((t) => t.shown).map((t) => t.index);
    const tracks = Math.max(1, shown.length);
    // Which tracks, not only how many: a bass has fewer lines than a guitar.
    const key = [app.current?.id, app.view, app.practiceMode, app.editing, shown, high].join('|');
    untrack(() => {
      if (!fits) fitKey = '';
      const p = app.player;
      const at = app.timeline?.bars[app.view === 'page' ? app.bar : 0]?.masterBarIndex ?? 0;
      const b = p && app.score && high > 0 ? p.barBounds(at) : null;
      if (!p || !b) return;
      // Just switched to, the strip isn't drawn yet: these are the page's rows.
      const last = Math.max(...app.timeline!.bars.map((x) => x.masterBarIndex));
      const strip = app.view !== 'page' && p.barBounds(last)?.system.y === b.system.y;
      const all = strip ? Math.max(b.system.h, host.offsetHeight) : b.system.h;
      drawn = { staves: b.staves.h / p.drawnScale / tracks, row: b.system.h / p.drawnScale, around: all - b.system.h };
      if (!fits) return;
      if (key !== fitKey) {
        fitKey = key;
        grow = 3;
        app.fitZoom(fit(app.view));
      } else if (p.drawnScale === app.zoom) {
        const z = fit(app.view);
        // Drawn taller than measured: down until it fits. The strip also grows when it is well below what fits.
        if (all > high && app.zoom > 0.5) app.fitZoom(Math.min(z, Math.round(app.zoom * 10 - 1) / 10));
        else if (strip && z > app.zoom + 0.15 && grow-- > 0) app.fitZoom(z);
      }
    });
  });

  // Shown another way or in another size, the strip starts where the song is, also while nothing plays. In Edit the caret sees to that.
  let unplaced = false;
  let shownAs = '';
  $effect(() => {
    void app.renderVersion;
    const now = `${app.practiceMode} ${untrack(() => [app.opens, app.view, app.player?.drawnScale])}`;
    if (now === shownAs) return;
    shownAs = now;
    unplaced = true;
    // In Focus the row being played is put first again: the rows are others now, or at the same height by chance.
    if (app.practiceMode) lastSystemY = -1;
    forceRemeasure = true;
  });

  /** In Strip the line lies in the middle of the card; the washes and the flags reach over all of its height. From the score's top. */
  let strip = $state.raw<{ top: number; h: number; end: number } | null>(null);
  $effect(() => {
    void app.renderVersion;
    const row = app.view !== 'page' && app.score ? app.player?.barBounds(0)?.system : undefined;
    // Not so low that what is drawn under it leaves the card.
    const lift = row ? Math.max(0, Math.min(Math.round((high - row.h) / 2 - row.y), Math.floor(high - host.offsetHeight))) : 0;
    stage.style.setProperty('--lift', `${lift}px`);
    strip = row ? { top: -lift, h: Math.max(high, lift + host.offsetHeight), end: row.x + row.w } : null;
    forceRemeasure = true;
  });
  /** A bar's wash, and that of the caret's: in Strip as high as the card. */
  const over = (r: { x: number; y: number; w: number; h: number }) => {
    // On whole pixels, or a line shows between two bars.
    const x = Math.round(r.x);
    const w = Math.round(r.x + r.w) - x;
    return strip ? { x, w, y: strip.top, h: strip.h } : { ...r, x, w };
  };

  function place(el: HTMLElement, r: { x: number; y: number; w: number; h: number } | null) {
    if (!r) {
      el.style.display = 'none';
      return;
    }
    el.style.display = 'block';
    el.style.transform = `translate(${r.x}px, ${r.y}px)`;
    el.style.width = `${r.w}px`;
    el.style.height = `${r.h}px`;
  }

  /** Which ends of a bar's wash are the end of the whole wash in that row. */
  interface Edges {
    left: boolean;
    right: boolean;
  }

  /** A bar's wash: its part's colour, round where the wash ends. */
  function wash(el: HTMLElement, b: ReturnType<NonNullable<App['player']>['barBounds']>, bar: number, edges: Edges) {
    if (!b) return place(el, null);
    place(el, over(b.wash));
    const [l, r] = [edges.left && !strip ? 8 : 0, edges.right && !strip ? 8 : 0];
    el.style.borderRadius = `${l}px ${r}px ${r}px ${l}px`;
    paint(el, bar);
  }

  /** The colour of the part a played bar is in. */
  function paint(el: HTMLElement, bar: number) {
    const color = app.partColors[app.timeline?.bars[bar]?.sectionIndex ?? -1];
    el.style.setProperty('--paint', `var(${partVar(color)})`);
    el.style.setProperty('--paint-line', `var(${partLineVar(color)})`);
  }

  // The loop: one wash per written bar in the range, each in its own part's colour. A range whose loop is off is a
  // dashed line over its bars.
  $effect(() => {
    const loop = app.loop;
    void app.renderVersion;
    void strip;
    const tl = app.timeline;
    const p = app.player;
    loopLayer.replaceChildren();
    loopEdges = new Map();
    looping = !!loop?.enabled;
    forceRemeasure = true;
    if (!loop || !tl || !p) return;
    const played = new Map<number, number>();
    for (let i = loop.firstBar; i <= loop.lastBar; i++) {
      const mb = tl.bars[i]?.masterBarIndex;
      if (mb !== undefined && !played.has(mb)) played.set(mb, i);
    }
    const row = (mb: number) => (played.has(mb) ? p.barBounds(mb)?.system.y : undefined);
    for (const [mb, bar] of played) {
      const b = p.barBounds(mb);
      if (!b) continue;
      const edges = { left: row(mb - 1) !== b.system.y, right: row(mb + 1) !== b.system.y };
      loopEdges.set(mb, edges);
      const el = document.createElement('div');
      el.className = loop.enabled ? 'loop' : 'loop off';
      if (loop.enabled) wash(el, b, bar, edges);
      else place(el, b.wash);
      loopLayer.append(el);
    }
  });

  // The flags: a part's name and colour where it starts, the same as on the map.
  let flags = $state.raw<Flags | null>(null);
  $effect(() => {
    void app.renderVersion;
    const p = app.player;
    flags?.reset(
      app.score && p ? p.sectionStarts().map((s) => ({ ...s, bounds: () => p.barBounds(s.bar) })) : [],
      strip && { ...strip, zoom: untrack(() => app.zoom) },
    );
  });
  /** The parts that start on each written bar: more than one where a repeat goes over several parts. */
  const startsAt = $derived.by(() => {
    const at = new Map<number, number[]>();
    for (const b of app.timeline?.bars ?? []) {
      if (!b.section) continue;
      const list = at.get(b.masterBarIndex) ?? [];
      if (!list.includes(b.sectionIndex)) at.set(b.masterBarIndex, [...list, b.sectionIndex]);
    }
    return at;
  });
  const several = $derived([...startsAt.values()].some((list) => list.length > 1));
  // Such a flag names the time through that is playing, or the last one that was.
  const playedPart = $derived(several ? (app.timeline?.bars[app.bar]?.sectionIndex ?? -1) : 0);
  $effect(() => {
    const tl = app.timeline;
    const [at, now, colors] = [startsAt, playedPart, app.partColors];
    flags?.name((bar) => {
      const list = at.get(bar) ?? [];
      const i = list.length > 1 ? (list.findLast((x) => x <= now) ?? list[0]!) : (list[0] ?? -1);
      return { label: tl && i >= 0 ? sectionLabel(tl, i) : '', color: colors[i] ?? null };
    });
  });

  $effect(() => {
    void app.renderVersion;
    void app.partColors;
    forceRemeasure = true;
  });

  // Claude's draft under review (docs/34): the bars it changes, outlined (on the draft and on
  // the current song alike, so A/B shows the same places).
  $effect(() => {
    void app.renderVersion;
    const p = app.player;
    const bars = app.drafts.reviewing ? app.draftBars : [];
    draftLayer.replaceChildren();
    if (!p) return;
    for (const written of bars) {
      const b = p.barBounds(written - 1);
      if (!b) continue;
      const el = document.createElement('div');
      el.className = 'drafted';
      el.title = `Claude changed bar ${written}`;
      place(el, { x: b.bar.x, y: b.system.y, w: b.bar.w, h: b.system.h });
      draftLayer.append(el);
    }
  });

  /** The box around the fret at the caret: as large as leaves the numbers beside, over and under it to be read. */
  function caretFrame(b: { x: number; y: number; w: number; h: number; room: number } | null | undefined) {
    if (!b) return null;
    const h = Math.max(18, Math.min(28, b.h * 1.2));
    const w = Math.max(b.w, Math.min(28, h + 4, 2 * b.room - b.w));
    return { x: b.x + (b.w - w) / 2, y: b.y - h / 2, w, h };
  }

  // Edit caret (tab editor): the beat column on the caret's string, re-measured after each render.
  $effect(() => {
    void app.renderVersion;
    const c = app.editCaret;
    const box = c && app.player?.caretBox(app.editTrack, c.bar, c.beat, c.string);
    // The bar it is in, in no part's colour: this is where you write, not what plays.
    const bar = box && c ? app.player?.barBounds(c.bar) : null;
    place(caretBarEl, bar ? over(bar.wash) : null);
    place(caretEl, caretFrame(box));
    if (box && !horizontal) ensureVisible({ y: box.y - 40, h: 80 });
    if (box && horizontal && (box.x < scroller.scrollLeft || box.x > scroller.scrollLeft + scroller.clientWidth - 40)) {
      scroller.scrollLeft = box.x - scroller.clientWidth * 0.3;
    }
  });

  // Bandmates' carets in a shared song (docs/22): a box in their colour with their name.
  $effect(() => {
    void app.renderVersion;
    const song = app.songData;
    const list = song && app.current?.source === 'shared' ? app.shared.bandCarets(song) : [];
    bandLayer.replaceChildren();
    for (const { member, caret, range } of list) {
      const track = song!.tracks.findIndex((t) => t.id === caret.trackId);
      const box = track >= 0 ? app.player?.caretBox(track, caret.bar, caret.beat, caret.string) : null;
      if (!box) continue;
      // Their selection: a tint in their colour over the beats, on every string of the track.
      if (range) {
        const strings = rowCount(song!.tracks[track]!);
        for (const sp of selectionSpans(song!, range)) {
          const a = app.player?.caretBox(track, sp.bar, sp.first, 1);
          const b = app.player?.caretBox(track, sp.bar, sp.last, strings);
          if (!a || !b) continue;
          const sel = document.createElement('div');
          sel.className = 'band-sel';
          sel.style.setProperty('--who', member.color);
          place(sel, { x: a.x, y: a.y - 10, w: b.x + b.w - a.x, h: b.y - a.y + 20 });
          bandLayer.append(sel);
        }
      }
      const el = document.createElement('div');
      el.className = 'band';
      el.style.setProperty('--who', member.color);
      const name = document.createElement('span');
      name.textContent = member.name || 'Bandmate';
      el.append(name);
      const y = box.y - 9;
      // The name sits above the staff's top line, not on the lines around the caret.
      const top = app.player?.staffTop(track, caret.bar) ?? y;
      el.style.setProperty('--lift', `${Math.max(0, y - top) + 4}px`);
      place(el, { x: box.x, y, w: box.w, h: 18 });
      bandLayer.append(el);
    }
  });

  // Notes pinned to bars of a shared song (docs/22#notes): a marker above each bar with open notes,
  // on the note's track when it is shown, else on the first track shown. A click opens the notes.
  interface NoteMark {
    key: string;
    x: number;
    y: number;
    bar: string;
    notes: NoteInfo[];
  }
  const noteMarks = $derived.by((): NoteMark[] => {
    void app.renderVersion;
    const song = app.songData;
    const p = app.player;
    if (!song || !p || app.current?.source !== 'shared') return [];
    const marks = new Map<string, NoteMark>();
    for (const n of app.shared.openNotes) {
      const ti = n.track ? song.tracks.findIndex((t) => t.id === n.track) : -1;
      for (const written of writtenIndexesOf(song, n.bar)) {
        const box = p.barBox(ti >= 0 ? ti : null, written);
        if (!box) continue;
        // Where a part starts, its flag and often a chord are above the first beat: there it goes to the bar's end.
        const x = startsAt.has(written) ? box.x + Math.max(10, box.w - 40) : box.x + 10;
        const key = `${written}:${Math.round(box.y)}`;
        const m = marks.get(key);
        if (m) m.notes.push(n);
        else marks.set(key, { key, x, y: box.y - 24, bar: n.bar, notes: [n] });
      }
    }
    return [...marks.values()];
  });
  function markLabel(m: NoteMark): string {
    const first = m.notes[0]!;
    const who = app.shared.who(first.by).name;
    const text = first.text.length > 80 ? `${first.text.slice(0, 80)}…` : first.text;
    return m.notes.length === 1 ? `Note from ${who}: ${text}` : `${m.notes.length} notes on this bar. ${who}: ${text}`;
  }

  // Notes an edit just removed (tab editor): red marks where they were, fading out.
  // Measured before the re-render; once it lands, the string line is taken from the new layout.
  $effect(() => {
    void app.renderVersion;
    const boxes = app.editFlash;
    flashLayer.replaceChildren();
    for (const b of boxes) {
      const el = document.createElement('div');
      el.className = 'removed';
      el.textContent = b.label;
      const y = app.player?.caretBox(app.editTrack, b.bar, 0, b.string)?.y ?? b.y;
      place(el, { x: b.x, y: y - 9, w: b.w, h: 18 });
      flashLayer.append(el);
    }
  });

  // Selection (tab editor): one box per bar, from its first selected beat to its last, all strings.
  $effect(() => {
    void app.renderVersion;
    const sel = app.editSelection;
    const p = app.player;
    selectionLayer.replaceChildren();
    if (!sel || !p) return;
    const strings = app.editInfo?.strings ?? 6;
    for (const s of app.selectionSpans()) {
      const a = p.caretBox(app.editTrack, s.bar, s.first, 1);
      const b = p.caretBox(app.editTrack, s.bar, s.last, strings);
      if (!a || !b) continue;
      const el = document.createElement('div');
      el.className = 'selection';
      place(el, { x: a.x, y: a.y - 10, w: b.x + b.w - a.x, h: b.y - a.y + 20 });
      selectionLayer.append(el);
    }
  });

  // Edit mode pointer (docs/20 item 11): a press places the caret (Shift extends), dragging
  // across beats selects them, and hovering shows the box a click would land on.
  let drag: { x: number; y: number; at: string; moved: boolean } | null = null;
  let hoverRaf = 0;

  function point(e: PointerEvent): { x: number; y: number } {
    const r = host.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  /** Bar and beat under a point of the edited track, or null. */
  function beatKey(x: number, y: number): string | null {
    const hit = app.player?.hitTest(x, y);
    return hit && hit.trackIndex === app.editTrack ? `${hit.masterBar}:${hit.beat}` : null;
  }

  function onPointerDown(e: PointerEvent) {
    if (!app.editing || e.button !== 0) return;
    e.preventDefault(); // no text selection, and keys stay with the editor
    const { x, y } = point(e);
    app.placeCaret(x, y, e.shiftKey);
    drag = { x, y, at: beatKey(x, y) ?? '', moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    place(hoverEl, null);
  }

  function onPointerMove(e: PointerEvent) {
    if (!app.editing) return;
    const { x, y } = point(e);
    if (drag) {
      drag.moved ||= Math.hypot(x - drag.x, y - drag.y) > 4;
      const at = beatKey(x, y);
      if (drag.moved && at && at !== drag.at) {
        drag.at = at;
        app.placeCaret(x, y, true);
      }
      return;
    }
    cancelAnimationFrame(hoverRaf);
    hoverRaf = requestAnimationFrame(() => {
      const hit = app.player?.hitTest(x, y);
      const box = hit && hit.trackIndex === app.editTrack ? app.player?.caretBox(hit.trackIndex, hit.masterBar, hit.beat, hit.string) : null;
      place(hoverEl, caretFrame(box));
    });
  }

  // Right-click, long press and the Menu key / Shift+F10: in Edit the notes' menus (docs/23 CM4), in Play the bar's.
  let menuLabel = 'Score';
  const menuOptions = $derived({
    state: app.contextMenu,
    label: () => menuLabel,
    items: (at: { x: number; y: number }) => {
      const r = host.getBoundingClientRect();
      const pt = { x: at.x - r.left, y: at.y - r.top };
      const m = app.editing ? app.editMenuAt(pt) : app.playMenuAt(pt);
      menuLabel = m?.label ?? 'Score';
      return m?.items ?? null;
    },
  });

  function onMenuKey(e: KeyboardEvent) {
    if (!isMenuKey(e) || e.defaultPrevented || keepsNativeMenu(e.target)) return;
    if ((e.target as HTMLElement | null)?.closest('dialog[open], [data-own-keys]') || document.querySelector('dialog[open]')) return;
    // In Play a button may have a menu of its own: only from the score, or when nothing has the focus.
    const at = e.target as HTMLElement | null;
    if (!app.editing && (app.place !== 'song' || (at !== document.body && !at?.matches('#score, .scroller')))) return;
    const m = app.editing ? app.editMenuAt(null) : app.playMenuAt(null);
    if (!m) return;
    e.preventDefault();
    const box = (app.editing ? caretEl : barEl).getBoundingClientRect();
    app.contextMenu.open({ x: box.left, y: box.bottom, label: m.label, items: m.items });
  }

  function onPointerUp() {
    drag = null;
  }

  function onPointerLeave() {
    cancelAnimationFrame(hoverRaf);
    place(hoverEl, null);
  }

  // Hover box goes when edit mode ends or the score re-renders under it.
  $effect(() => {
    void app.renderVersion;
    if (!app.editing) place(hoverEl, null);
  });

  function ensureVisible(sys: { y: number; h: number }) {
    const top = scroller.scrollTop;
    const view = scroller.clientHeight;
    // In Focus the row being played is the first one, so that what comes next is always there.
    if (app.practiceMode) return scroller.scrollTo({ top: Math.max(0, sys.y - 12), behavior: reducedMotion || unplaced ? 'auto' : 'smooth' });
    const margin = Math.min(80, view * 0.1);
    if (sys.y < top + margin || sys.y + sys.h > top + view - margin) {
      scroller.scrollTo({ top: Math.max(0, sys.y - view * 0.2), behavior: reducedMotion ? 'auto' : 'smooth' });
    }
  }

  // The card got wider or narrower, so the bars wrap elsewhere: the row that was at the top stays there, by its first bar.
  // That bar is kept until someone scrolls, so that opening and closing the song list ends where it began.
  let topBar: { bar: number; above: number } | null = null;
  /** Measured only when it changes: reading it after a drawing would lay the whole score out. */
  let width = 0;
  let drawnWidth = 0;
  let placedAt = -1;
  /** The row of the bar being played. A new one is scrolled to. */
  let lastSystemY = -1;
  /** The bar being played was in sight before the bars moved. */
  let followed = false;

  const inSight = (sys: { y: number; h: number }) => sys.y >= scroller.scrollTop && sys.y + sys.h <= scroller.scrollTop + scroller.clientHeight;
  const playedRow = () => app.player?.barBounds(app.timeline?.bars[app.bar]?.masterBarIndex ?? 0)?.system;

  /** The width changed and the old drawing is still there. */
  function beforeRewrap() {
    width = scroller.clientWidth;
    high = scroller.clientHeight;
    if (horizontal || !drawnWidth || width === drawnWidth) return;
    const row = playedRow();
    followed = !!row && inSight(row);
    if (topBar) return;
    for (let bar = 0; ; bar++) {
      const sys = app.player?.barBounds(bar)?.system;
      if (!sys) return;
      if (sys.y + sys.h / 2 < scroller.scrollTop) continue;
      topBar = { bar, above: scroller.scrollTop - sys.y };
      return;
    }
  }
  function afterRewrap() {
    const rewrapped = !!drawnWidth && width !== drawnWidth;
    drawnWidth = width;
    const sys = rewrapped && !horizontal && topBar ? app.player?.barBounds(topBar.bar)?.system : undefined;
    if (!sys) return;
    scroller.scrollTop = Math.max(0, sys.y + topBar!.above);
    placedAt = scroller.scrollTop;
    // It is scrolled to only if this took it out of sight.
    const row = playedRow();
    lastSystemY = row && (!followed || inSight(row)) ? row.y : -1;
  }
  function onScroll() {
    // The new drawing can be shorter for a moment, which scrolls too.
    if (width === drawnWidth && Math.abs(scroller.scrollTop - placedAt) >= 1) topBar = null;
  }
  $effect(() => {
    void app.opens;
    topBar = null;
    drawnWidth = 0;
  });
  $effect(() => {
    void app.renderVersion;
    if (untrack(() => app.score)) untrack(afterRewrap);
  });

  onMount(() => {
    const widths = new ResizeObserver(beforeRewrap);
    widths.observe(scroller);
    // With the player: until there is a drawing there is nothing to put a flag on.
    let gone = false;
    void import('../views/flags.ts').then((m) => gone || (flags = new m.Flags(host, flagLayer)));
    app.fitFor = fit;
    app.attach(host);
    void app.start();

    let raf = 0;
    let lastBar = -1;
    let lastFollowTick = -1;
    let lastBeat: unknown = null;

    const hide = () => {
      lastBeat = null;
      beatEl.style.display = 'none';
    };
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const tl = app.timeline;
      const p = app.player;
      if (!tl || !p || !tl.bars.length) return hide();
      const ms = app.clock.heard(latency);
      const tick = msToTick(tl, ms);
      const c = p.cursorAt(tick);
      if (!c) return hide();
      // The box moves only when the beat does.
      if (c.beat !== lastBeat) {
        lastBeat = c.beat;
        place(beatEl, p.beatBox(c.beat));
      }

      const bi = barIndexAtTick(tl, tick);
      if (bi !== lastBar || forceRemeasure) {
        forceRemeasure = false;
        lastBar = bi;
        if (app.bar !== bi) app.bar = bi;
        const at = tl.bars[bi]!.masterBarIndex;
        const cur = p.barBounds(at);
        const then = looping ? undefined : tl.bars[bi + 1]?.masterBarIndex;
        const nxt = then === undefined ? null : p.barBounds(then);
        const joined = !!nxt && then === at + 1 && nxt.system.y === cur?.system.y;
        wash(barEl, cur, bi, (looping && loopEdges.get(at)) || { left: true, right: !joined });
        wash(nextEl, then === at ? null : nxt, bi + 1, { left: !joined, right: true });
        paint(beatEl, bi);
        if (cur && !horizontal && cur.system.y !== lastSystemY) {
          lastSystemY = cur.system.y;
          ensureVisible(cur.system);
          unplaced = false;
        }
      }
      if (horizontal) {
        // Follow the cursor while playing, and on a seek; never fight the user's own scrolling while
        // paused, and never move the view because an edit re-rendered the score (the caret scrolls itself).
        const sought = tick !== lastFollowTick || unplaced;
        if (sought) unplaced = false;
        lastFollowTick = tick;
        if (app.clock.isPlaying || (sought && !app.editing)) {
          const to = followScrollLeft(c.x, scroller.scrollLeft, width, reducedMotion);
          if (to !== null) scroller.scrollLeft = to;
        }
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      widths.disconnect();
      gone = true;
      flags?.destroy();
      app.player?.destroy();
    };
  });
</script>

<svelte:window onkeydown={onMenuKey} />

<ScoreDescription {app} id="score-text" />
<!-- Focusable so the keyboard can reach and scroll the score (WCAG 2.1.1); the app's keys still work in it. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
  class="scroller"
  class:horizontal={app.view !== 'page'}
  class:editing={app.editing}
  class:writing={app.editing && !app.playing}
  class:centred={app.practiceMode}
  bind:this={scroller}
  onscroll={onScroll}
  role="region"
  aria-label="Score"
  aria-describedby="score-text"
  tabindex="0"
>
  <!-- svelte-ignore a11y_no_static_element_interactions (the keyboard moves the caret directly) -->
  <div
    class="stage"
    bind:this={stage}
    use:contextMenu={menuOptions}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onpointercancel={onPointerUp}
    onpointerleave={onPointerLeave}>
    <div class="layer" bind:this={loopLayer}></div>
    <div class="tint next" bind:this={nextEl}></div>
    <div class="tint current" bind:this={barEl}></div>
    <div class="beat" bind:this={beatEl}></div>
    <div class="caret-bar" bind:this={caretBarEl}></div>
    <div class="layer" bind:this={draftLayer} aria-hidden="true"></div>
    <div class="host" bind:this={host} aria-hidden="true"></div>
    <div class="layer flags" bind:this={flagLayer} aria-hidden="true"></div>
    <div class="layer" bind:this={selectionLayer} aria-hidden="true"></div>
    <div class="layer flash" bind:this={flashLayer} aria-hidden="true"></div>
    <div class="hover" bind:this={hoverEl} aria-hidden="true"></div>
    <div class="layer mates" bind:this={bandLayer} aria-hidden="true"></div>
    {#each noteMarks as m (m.key)}
      <button
        class="note-mark"
        style:transform="translate({m.x}px, {m.y}px)"
        style:--who={app.shared.who(m.notes[0]!.by).color}
        title={markLabel(m)}
        aria-label={markLabel(m)}
        onpointerdown={(e) => e.stopPropagation()}
        onclick={() => app.shared.showNotes(m.bar)}><Note size={13} />{m.notes.length > 1 ? ` ${m.notes.length}` : ''}</button
      >
    {/each}
    <div class="caret" bind:this={caretEl} aria-hidden="true"></div>
  </div>
</div>

<style>
  .scroller {
    position: relative;
    overflow: auto;
    /* A score that grows taller than the view mustn't get narrower and gain a sideways scrollbar. */
    scrollbar-gutter: stable;
    height: 100%;
    flex: 1 1 auto;
    min-height: 0;
    contain: strict;
  }
  .stage {
    position: relative;
    min-height: 100%;
  }
  .host {
    position: relative;
  }
  /* The strip's line in the middle of the card (--lift). It is never higher than that, unless it was made so by hand. */
  .horizontal .stage {
    padding-top: var(--lift);
  }
  .horizontal .beat {
    border-radius: 12px;
  }
  /* Focus (stage view): a score shorter than the view sits in its middle, not at the top.
     Auto margins centre it and still let a taller one scroll from its first line. */
  .scroller.centred:not(.horizontal) {
    display: flex;
    flex-direction: column;
  }
  .centred:not(.horizontal) > .stage {
    flex: none;
    min-height: 0;
    margin-block: auto;
  }
  .layer,
  .tint,
  .beat,
  .hover,
  .caret-bar,
  .caret {
    position: absolute;
    top: var(--lift);
    left: 0;
    pointer-events: none;
    will-change: transform;
  }
  .layer {
    inset: var(--lift) 0 0;
  }
  /* The washes are solid, so they don't add up where they meet. */
  .tint {
    display: none;
  }
  .tint.next {
    background: color-mix(in oklab, var(--paint) var(--wash-loop), var(--page));
  }
  .tint.current {
    background: color-mix(in oklab, var(--paint) var(--wash-bar), var(--page));
  }
  .layer :global(.loop) {
    position: absolute;
    top: 0;
    left: 0;
    background: color-mix(in oklab, var(--paint) var(--wash-loop), var(--page));
  }
  .beat {
    display: none;
    box-sizing: border-box;
    border: 2px solid var(--paint-line);
    border-radius: 6px;
    background: color-mix(in oklab, var(--paint) var(--wash-beat), var(--page));
  }
  /* In Edit the bar of the caret is marked, until the song plays: then the bars that play are, as in Play. */
  .caret-bar {
    display: none;
    border-radius: 8px;
  }
  .writing .caret-bar {
    background: color-mix(in oklab, var(--ink) 9%, var(--page));
  }
  .writing :is(.tint, .beat) {
    visibility: hidden;
  }
  /* Above the score's texts, below what the editor and bandmates mark. */
  .layer.flags {
    z-index: 1;
  }
  /* On an empty song the caret reaches up to it. */
  .writing .layer.flags {
    z-index: 4;
  }
  .layer :global(.flag) {
    position: absolute;
    top: 0;
    left: 0;
    box-sizing: border-box;
    padding: 0 0.7em;
    border-radius: 5px;
    color: var(--on-paint);
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* In Strip a flag is at the card's upper edge, and stays at its left while its part goes by. */
  .layer :global(.part) {
    position: absolute;
    padding: 0 18px;
  }
  .layer :global(.part > .flag) {
    position: sticky;
    left: 18px;
    width: fit-content;
    max-width: 100%;
    border-radius: 7px;
  }
  .layer.mates {
    z-index: 2;
  }
  .layer :global(.drafted) {
    position: absolute;
    left: 0;
    top: 0;
    box-sizing: border-box;
    border: 2px solid var(--ink);
    border-radius: 4px;
    /* No fill: the notes must stay readable on the washes under it (theme.test.ts). */
  }
  /* Just above the washes of the bar being played and the next one. */
  .layer :global(.loop.off) {
    margin-top: -4px;
    background: none;
    border-top: 2px dashed var(--ink);
    opacity: 0.6;
  }
  .layer :global(.selection) {
    position: absolute;
    top: 0;
    left: 0;
    border-radius: 4px;
    background: color-mix(in srgb, var(--ink) 22%, transparent);
    outline: 1px solid color-mix(in srgb, var(--ink) 55%, transparent);
    pointer-events: none;
  }
  .layer.flash {
    z-index: 3;
  }
  .layer :global(.removed) {
    position: absolute;
    top: 0;
    left: 0;
    border-radius: 4px;
    text-align: center;
    line-height: 18px;
    font-size: 12px;
    font-weight: 600;
    color: var(--on-ink);
    background: var(--danger);
    outline: 2px solid var(--danger);
    text-decoration: line-through;
    animation: removed-fade 600ms ease-in forwards;
  }
  @keyframes removed-fade {
    0%,
    50% {
      opacity: 1;
    }
    100% {
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .layer :global(.removed) {
      animation: none;
    }
  }
  .caret {
    display: none;
    border: 2px solid var(--ink);
    border-radius: 6px;
    background: color-mix(in srgb, var(--ink) 16%, transparent);
    z-index: 3;
  }
  .editing .stage {
    cursor: text;
    user-select: none;
  }
  .hover {
    display: none;
    border: 1px dashed color-mix(in srgb, var(--ink) 70%, transparent);
    border-radius: 6px;
    z-index: 2;
  }
  /* alphaTab's own cursor and highlight are replaced by the latency-compensated overlay. */
  .host :global(.at-cursor-bar),
  .host :global(.at-cursor-beat) {
    display: none !important;
  }
  .host :global(.at-selection div) {
    background: color-mix(in srgb, var(--ink) 13%, transparent) !important;
  }
  .note-mark {
    position: absolute;
    top: var(--lift);
    left: 0;
    z-index: 2;
    height: 18px;
    min-width: 20px;
    padding: 0 5px;
    border: none;
    border-radius: 9px 9px 9px 2px;
    background: var(--who);
    color: var(--on-paint);
    font-size: 12px;
    line-height: 18px;
    cursor: pointer;
  }
  .note-mark:focus-visible {
    outline: 2px solid var(--ink);
    outline-offset: 1px;
  }
  .layer :global(.band) {
    position: absolute;
    top: 0;
    left: 0;
    border: 2px solid var(--who);
    border-radius: 3px;
    pointer-events: none;
  }
  .layer :global(.band-sel) {
    position: absolute;
    top: 0;
    left: 0;
    border-radius: 3px;
    background: color-mix(in srgb, var(--who) 18%, transparent);
    outline: 1px solid color-mix(in srgb, var(--who) 55%, transparent);
    pointer-events: none;
  }
  .layer :global(.band span) {
    position: absolute;
    bottom: calc(100% + var(--lift, 0px));
    left: -2px;
    padding: 0 4px;
    font-size: 12px;
    line-height: 14px;
    white-space: nowrap;
    color: var(--on-paint);
    background: var(--who);
    border-radius: 3px 3px 3px 0;
  }
</style>
