/** Canvas drawing for the fretboard panel. Pure of app state: give it a track, a beat pair and a size. */
import { DOT_FRETS, DOUBLE_DOT_FRETS, fretX, stringY, type FretRange } from './fretboardGeometry.ts';
import type { NoteTrack } from './noteTrack.ts';
import { FONT } from '../theme/theme.ts';
import { onStringColor, stringColor } from './stringColors.ts';

export interface FretboardColors {
  bg: string;
  line: string;
  text: string;
  dim: string;
}

export interface FretboardFrame {
  track: NoteTrack;
  range: FretRange;
  /** Beat index shown filled, or -1. */
  cur: number;
  /** Beat index shown hollow, or -1. */
  next: number;
  flip: boolean;
  /** Draw fret numbers inside the circles (always on; kept so tests can read the layout). */
  colors: FretboardColors;
}

const LEFT = 28;
const TOP = 8;
const BOTTOM = 20;

/** Pixel position of a note's circle. */
export function notePoint(w: number, h: number, f: FretboardFrame, string: number, fret: number): { x: number; y: number } {
  const plotW = w - LEFT - 8;
  const plotH = h - TOP - BOTTOM;
  return {
    x: LEFT + fretX(fret, f.range) * plotW,
    y: TOP + stringY(string, f.track.strings, f.flip) * plotH,
  };
}

/**
 * The string and fret under a point, for clicks: the nearest string line, and the fret slot the
 * point is in (the slot left of the nut is fret 0). Null outside the neck.
 */
export function fretAtPoint(
  w: number,
  h: number,
  range: FretRange,
  strings: number,
  flip: boolean,
  x: number,
  y: number,
): { string: number; fret: number } | null {
  const plotW = w - LEFT - 8;
  const plotH = h - TOP - BOTTOM;
  if (x < LEFT || x > LEFT + plotW || y < TOP - 6 || y > TOP + plotH + 6 || strings < 1) return null;
  const slots = range.hi - range.lo + 1 + (range.lo === 0 ? 1 : 0);
  const slot = Math.min(slots - 1, Math.floor(((x - LEFT) / plotW) * slots));
  const fret = range.lo === 0 ? slot : slot + range.lo;
  const row = Math.min(strings - 1, Math.max(0, Math.floor(((y - TOP) / plotH) * strings)));
  const string = flip ? strings - row : row + 1;
  return { string, fret };
}

export function drawFretboard(ctx: CanvasRenderingContext2D, w: number, h: number, f: FretboardFrame): void {
  const { range, track, colors } = f;
  const plotW = w - LEFT - 8;
  const plotH = h - TOP - BOTTOM;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, w, h);
  const slots = range.hi - range.lo + 1 + (range.lo === 0 ? 1 : 0);
  const slotW = plotW / slots;
  ctx.font = `500 12px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  // Frets: a line at the right edge of each slot; the nut (thick) after the open-string slot.
  for (let i = 0; i <= slots; i++) {
    const x = LEFT + i * slotW;
    ctx.strokeStyle = colors.line;
    ctx.lineWidth = range.lo === 0 && i === 1 ? 4 : 1;
    ctx.beginPath();
    ctx.moveTo(x, TOP);
    ctx.lineTo(x, TOP + plotH);
    ctx.stroke();
  }
  // Position dots and fret numbers.
  ctx.fillStyle = colors.dim;
  for (let fret = range.lo; fret <= range.hi; fret++) {
    if (fret === 0) continue;
    const cx = LEFT + fretX(fret, range) * plotW;
    ctx.fillText(String(fret), cx, h - 6);
    const dots = DOUBLE_DOT_FRETS.includes(fret) ? 2 : DOT_FRETS.includes(fret) ? 1 : 0;
    for (let d = 0; d < dots; d++) {
      const y = TOP + plotH * (dots === 2 ? (d === 0 ? 0.3 : 0.7) : 0.5);
      ctx.beginPath();
      ctx.arc(cx, y, 3, 0, Math.PI * 2);
      ctx.globalAlpha = 0.35;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
  // Strings, thicker toward the bass.
  ctx.textAlign = 'right';
  for (let s = 1; s <= track.strings; s++) {
    const y = TOP + stringY(s, track.strings, f.flip) * plotH;
    ctx.strokeStyle = stringColor(s);
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 1 + (s - 1) * 0.5;
    ctx.beginPath();
    ctx.moveTo(LEFT, y);
    ctx.lineTo(LEFT + plotW, y);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = colors.dim;
    ctx.fillText(String(s), LEFT - 8, y + 4);
  }
  ctx.textAlign = 'center';

  const radius = Math.max(7, Math.min(13, (plotH / track.strings) * 0.42, slotW * 0.42));
  const inRange = (fret: number) => fret >= range.lo && fret <= range.hi;

  // Next beat: hollow, 40 % opacity.
  const nextBeat = track.beats[f.next];
  if (nextBeat) {
    ctx.globalAlpha = 0.4;
    for (const n of nextBeat.notes) {
      if (!inRange(n.fret)) continue;
      const p = notePoint(w, h, f, n.string, n.fret);
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
      ctx.strokeStyle = colors.text;
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.strokeStyle = stringColor(n.string);
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // Current beat: a faint bar through a chord's notes, then filled circles with the fret number.
  const curBeat = track.beats[f.cur];
  if (curBeat) {
    const pts = curBeat.notes.filter((n) => inRange(n.fret)).map((n) => ({ n, ...notePoint(w, h, f, n.string, n.fret) }));
    if (pts.length > 1) {
      ctx.strokeStyle = colors.text;
      ctx.globalAlpha = 0.25;
      ctx.lineWidth = radius * 1.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.font = `bold ${Math.round(radius * 1.05)}px ${FONT}`;
    ctx.textBaseline = 'middle';
    for (const { n, x, y } of pts) {
      ctx.fillStyle = stringColor(n.string);
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
      // A thin ring in the text colour keeps pale strings (yellow) visible on the light theme.
      ctx.strokeStyle = colors.text;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = onStringColor(n.string);
      ctx.fillText(n.dead ? '×' : String(n.fret), x, y + 0.5);
    }
  }
}
