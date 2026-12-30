/** Canvas drawing for the fretboard. Pure of app state: give it a track, a beat pair and a size. */
import { DOT_FRETS, DOUBLE_DOT_FRETS, neck, type FretRange } from './fretboardGeometry.ts';
import type { NoteTrack, ViewNote } from './noteTrack.ts';
import { FONT } from '../theme/theme.ts';

export interface FretboardColors {
  page: string;
  /** The frets and the nut, the strings, the dots and the numbers. */
  fret: string;
  nut: string;
  string: string;
  dot: string;
  dim: string;
  ink: string;
}

/** What a note is painted with: filled, with text on it, or as a line. */
export interface NotePaint {
  fill: string;
  on: string;
  line: string;
}

export interface FretboardFrame {
  track: NoteTrack;
  range: FretRange;
  /** Beat index shown filled, or -1. */
  cur: number;
  /** Beat index shown as an outline, or -1. */
  next: number;
  flip: boolean;
  /** A number at every fret, for writing; otherwise at those with dots. */
  allNumbers: boolean;
  colors: FretboardColors;
  /** The colour of a note of the current or the next beat. */
  paint: (note: ViewNote, beat: number) => NotePaint;
  /** The strings in colours of their own. */
  strings: ((string: number) => string) | null;
}

const RADIUS = 13.5;

export function drawFretboard(ctx: CanvasRenderingContext2D, w: number, h: number, f: FretboardFrame): void {
  const { range, track, colors } = f;
  const n = neck(w, range, track.strings, f.flip);
  const first = Math.max(1, range.lo);
  const middle = (n.top + n.bottom) / 2;
  ctx.fillStyle = colors.page;
  ctx.fillRect(0, 0, w, h);
  const line = (color: string, width: number, x0: number, y0: number, x1: number, y1: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  };
  const circle = (x: number, y: number, r: number) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
  };

  for (let fret = first - 1; fret <= range.hi; fret++) line(colors.fret, 2.5, n.edge(fret), n.top, n.edge(fret), n.bottom);
  ctx.font = `500 12.5px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  for (let fret = first; fret <= range.hi; fret++) {
    const x = n.fretX(fret);
    const double = DOUBLE_DOT_FRETS.includes(fret);
    ctx.fillStyle = colors.dot;
    for (const y of double ? [middle - 24, middle + 24] : DOT_FRETS.includes(fret) ? [middle] : []) {
      circle(x, y, 6);
      ctx.fill();
    }
    ctx.fillStyle = colors.dim;
    if (f.allNumbers || double || fret === 1 || DOT_FRETS.includes(fret)) ctx.fillText(String(fret), x, h - 6);
  }
  // Thicker toward the bass.
  for (let s = 1; s <= track.strings; s++)
    line(f.strings?.(s) ?? colors.string, 1.4 + (s - 1) * 0.5, n.left, n.stringY(s), n.right, n.stringY(s));
  if (range.lo === 0) line(colors.nut, 7, n.left, n.top - 2, n.left, n.bottom + 2);

  const radius = Math.min(RADIUS, (n.bottom - n.top) / Math.max(1, track.strings - 1) / 2 + 1.5);
  const notes = (beat: number, now: boolean) => {
    for (const note of track.beats[beat]?.notes ?? []) {
      if (note.fret < range.lo || note.fret > range.hi) continue;
      const [x, y] = [n.fretX(note.fret), n.stringY(note.string)];
      const paint = f.paint(note, beat);
      ctx.fillStyle = now ? paint.fill : colors.page;
      circle(x, y, now ? radius : radius - 1.25);
      ctx.fill();
      if (!now) {
        ctx.strokeStyle = paint.line;
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }
      ctx.fillStyle = now ? paint.on : colors.ink;
      ctx.fillText(note.dead ? '×' : String(note.fret), x, y + 0.5);
    }
  };
  ctx.font = `700 ${radius > 12 ? 14 : 12}px ${FONT}`;
  ctx.textBaseline = 'middle';
  // What comes next under what plays.
  notes(f.next, false);
  notes(f.cur, true);
}
