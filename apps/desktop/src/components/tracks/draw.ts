/** What the lanes of Tracks draw on their canvas: waveforms, notes, the beats to line up with. The blocks under them are elements (Lanes.svelte). */
import type { Peaks } from '../../backing/backend.ts';
import { clipSpan, playedLength, type Clip } from '../../backing/clips.ts';
import { BAR_PX, gridLines, peakRange, xToMs } from '../../backing/scale.ts';
import type { LiveTake } from '../../recording/session.svelte.ts';
import { TAKE_RATE, type Take } from '../../recording/takes.ts';
import type { NoteMark } from '../../views/noteTrack.ts';
import type { TracksView } from './tracks.svelte.ts';

/** A waveform is thin bars with room between them. Closer in than this it is drawn whole, to find a hit by its shape. */
const STEP = 3;
const WHOLE_FROM = 0.3; // px per ms
/** Room over the waveform for the block's name. */
const NAME_H = 20;

interface Colors {
  ink: string;
  dim: string;
  block: string;
  /** Lines to line up with. */
  bar: string;
  beat: string;
  danger: string;
  /** Between the lanes. */
  line: string;
}

export function colors(on: HTMLElement): Colors {
  // A canvas keeps its colours in a contrast theme: it asks the system for them itself.
  if (matchMedia('(forced-colors: active)').matches)
    return {
      ink: 'CanvasText',
      dim: 'CanvasText',
      block: 'Canvas',
      bar: 'GrayText',
      beat: 'GrayText',
      danger: 'Highlight',
      line: 'GrayText',
    };
  const css = getComputedStyle(on);
  const at = (name: string) => css.getPropertyValue(name).trim();
  const faded = (share: number) => `color-mix(in srgb, ${at('--ink')} ${share}%, transparent)`;
  return {
    ink: at('--ink'),
    dim: at('--dim'),
    block: at('--key2'),
    bar: faded(20),
    beat: faded(8),
    danger: at('--danger'),
    line: at('--line'),
  };
}

export function drawLanes(canvas: HTMLCanvasElement, view: TracksView): void {
  const { tl, scale, scrollLeft, viewW, totalMs, pxPerMs, backing } = view;
  const ctx = canvas.getContext('2d');
  if (!tl || !ctx) return;
  const dpr = window.devicePixelRatio || 1;
  const H = view.lanesH;
  canvas.width = Math.round(viewW * dpr);
  canvas.height = Math.round(H * dpr);
  canvas.style.width = `${viewW}px`;
  canvas.style.height = `${H}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, viewW, H);
  const X = (ms: number) => view.x(ms);
  const fromMs = xToMs(scale, scrollLeft);
  const toMs = xToMs(scale, scrollLeft + viewW);
  const c = colors(canvas);

  function drawWave(
    p: Peaks,
    rate: number,
    color: string,
    top: number,
    h: number,
    x0: number,
    x1: number,
    fileMsAtX: (x: number) => number | null,
  ) {
    const mid = top + h / 2;
    const amp = h / 2;
    ctx!.fillStyle = color;
    const step = pxPerMs < WHOLE_FROM ? STEP : 1;
    const msPerStep = step / pxPerMs;
    // From the block's own start, so that the bars stay what they are while it scrolls.
    const first = x0 >= 0 ? x0 : x0 + Math.floor(-x0 / step) * step;
    for (let x = first; x < Math.min(viewW, x1); x += step) {
      const f = fileMsAtX(x);
      if (f === null) continue;
      const r = peakRange(p, rate, f, f + msPerStep);
      if (!r) continue;
      const y0 = mid - r[1] * amp;
      const y1 = mid - r[0] * amp;
      ctx!.fillRect(x, y0, step === 1 ? 1 : step - 1, Math.max(1, y1 - y0));
    }
  }

  function drawNotes(marks: NoteMark[], top: number, h: number) {
    ctx!.fillStyle = c.dim;
    const w = pxPerMs * 125 < 5 ? 1.5 : 2.5;
    // Marks on one spot are one mark.
    const last = new Map<number, number>();
    for (const m of marks) {
      if (m.ms < fromMs) continue;
      if (m.ms > toMs) break;
      const x = X(m.ms);
      const y = Math.round(top + 16 + m.at * (h - 32 - 5));
      if (x - (last.get(y) ?? -10) < w) continue;
      last.set(y, x);
      ctx!.fillRect(x, y, w, 5);
    }
  }

  function drawTake(take: Take, playing: boolean, top: number, h: number) {
    const p = view.peaksOfTake(take.id);
    if (!p) return;
    const start = take.startMs + take.offsetMs;
    drawWave(p, TAKE_RATE, playing ? c.ink : c.dim, top + NAME_H, h - NAME_H - 5, X(start), X(start + take.durationMs), (x) => {
      const f = xToMs(scale, x + scrollLeft) - start;
      return f >= 0 && f < take.durationMs ? f : null;
    });
  }

  function drawClip(clip: Clip, top: number, h: number) {
    const { startMs, endMs } = clipSpan(clip, totalMs);
    const x0 = X(startMs);
    const x1 = X(endMs);
    const p = backing.peaksOf(clip.id);
    const len = playedLength(clip);
    if (p)
      drawWave(p, clip.sampleRate, clip.mute ? c.dim : c.ink, top + NAME_H, h - NAME_H - 5, x0, x1, (x) => {
        const ms = xToMs(scale, x + scrollLeft);
        if (ms < startMs || ms >= endMs || len <= 0) return null;
        const into = ms - startMs;
        return clip.trimInMs + (clip.repeat ? into % len : into);
      });
    // The part before bar 1 isn't played: red hatching.
    if (startMs < 0 && x0 < X(0)) {
      ctx!.save();
      ctx!.beginPath();
      ctx!.rect(x0, top, Math.min(X(0), x1) - x0, h);
      ctx!.clip();
      ctx!.strokeStyle = c.danger;
      ctx!.lineWidth = 1;
      for (let x = x0 - h; x < Math.min(X(0), x1); x += 6) {
        ctx!.beginPath();
        ctx!.moveTo(x, top + h);
        ctx!.lineTo(x + h, top);
        ctx!.stroke();
      }
      ctx!.restore();
    }
    // Repeats: a faint line at each loop seam.
    if (clip.repeat && len > 0)
      for (let ms = startMs + len; ms < endMs; ms += len) {
        if (ms < fromMs) continue;
        if (ms > toMs) break;
        dashed(X(ms), top, top + h, [2, 3]);
      }
  }

  function dashed(x: number, y0: number, y1: number, dash: number[]) {
    ctx!.strokeStyle = c.dim;
    ctx!.lineWidth = 1;
    ctx!.setLineDash(dash);
    ctx!.beginPath();
    ctx!.moveTo(Math.round(x) + 0.5, y0);
    ctx!.lineTo(Math.round(x) + 0.5, y1);
    ctx!.stroke();
    ctx!.setLineDash([]);
  }

  // The beats, when there is room for them or something is being lined up.
  const lining = view.dragging || view.tool === 'mark';
  if (lining || (totalMs / Math.max(1, tl.bars.length)) * pxPerMs >= BAR_PX)
    for (const g of gridLines(tl, scale, fromMs, toMs, lining ? 6 : 24)) {
      ctx.fillStyle = g.bar ? c.bar : c.beat;
      ctx.fillRect(Math.round(X(g.ms)), 0, 1, H);
    }

  let top = 0;
  for (const lane of view.lanes) {
    ctx.fillStyle = c.line;
    if (top) ctx.fillRect(0, top, viewW, 1);
    const [y, h] = blockIn(lane.h);
    if (lane.kind === 'track') {
      if (lane.take) drawTake(lane.take, !view.isQuiet(lane.track.index), top + y, h);
      else drawNotes(view.marksOf(lane.track.index), top, lane.h);
    } else if (lane.kind === 'take') drawTake(lane.take, false, top + y, h);
    else if (lane.kind === 'clip') drawClip(lane.clip, top + y, h);
    top += lane.h;
  }

  if (X(totalMs) < viewW - 1) dashed(X(totalMs), 0, H, [4, 4]);
}

/** The take that is being recorded, as far as it is: over its lane, on a canvas of its own, so that the others aren't drawn again. */
export function drawLive(canvas: HTMLCanvasElement, view: TracksView, live: LiveTake, laneH: number): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const { viewW } = view;
  const dpr = window.devicePixelRatio || 1;
  const [w, h] = [Math.round(viewW * dpr), Math.round(laneH * dpr)];
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    canvas.style.width = `${viewW}px`;
    canvas.style.height = `${laneH}px`;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, viewW, laneH);
  const { levels } = live;
  const end = Math.min(live.toMs, levels.at(-2) ?? 0);
  if (end <= live.fromMs) return;
  const c = colors(canvas);
  const x0 = view.x(live.fromMs);
  const x1 = view.x(end);
  const [top, high] = blockIn(laneH);
  ctx.fillStyle = c.block;
  ctx.beginPath();
  ctx.roundRect(x0, top, Math.max(6, x1 - x0), high, 8);
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = c.ink;
  const step = view.pxPerMs < WHOLE_FROM ? STEP : 1;
  const mid = top + NAME_H + (high - NAME_H - 5) / 2;
  const amp = (high - NAME_H - 5) / 2;
  let i = 0;
  // Each level is what came since the one before it.
  for (let x = x0 >= 0 ? x0 : x0 + Math.floor(-x0 / step) * step; x < Math.min(viewW, x1); x += step) {
    const ms = xToMs(view.scale, x + view.scrollLeft);
    while (i < levels.length - 2 && levels[i]! < ms) i += 2;
    let loud = levels[i + 1]!;
    for (let j = i + 2; j < levels.length && levels[j]! < ms + step / view.pxPerMs; j += 2) loud = Math.max(loud, levels[j + 1]!);
    const y = Math.max(0.5, Math.min(1, loud) * amp);
    ctx.fillRect(x, mid - y, step === 1 ? 1 : step - 1, 2 * y);
  }
  ctx.font = `600 12.5px ${getComputedStyle(canvas).fontFamily}`;
  ctx.fillText('Recording', Math.max(0, x0) + 9, top + 16);
  ctx.restore();
}

/** Where a take or a clip lies in its lane: from its top, and how high. */
export function blockIn(laneH: number): [top: number, height: number] {
  const edge = laneH > 60 ? 9 : 7;
  return [edge, laneH - 2 * edge];
}
