/**
 * The flags that name the parts on the tab, in place of the section texts the score draws (docs/07-rendering-and-ui.md).
 * The text stays in the drawing, invisible, and keeps the space, so a flag is where alphaTab put it. alphaTab draws a row
 * only when it comes into view, and its texts are found when it does.
 */
import { partVar, type PartColor } from '../theme/partColor.ts';

/** What a flag needs to know about the written bar a part starts on. */
export interface PartStart {
  bar: number;
  /** The text the score draws there. */
  text: string;
  /** The bar and its row, in the score's own pixels; null while they aren't known. */
  bounds: () => { bar: Box; system: Box } | null;
}

/** The strip's upper edge and its end, in the score's own pixels, and the zoom it is drawn at. */
export interface StripEdge {
  top: number;
  end: number;
  zoom: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Room beside the text, on each side. */
const AROUND = 8;
/** A flag's size as designed: 22 px with 13 px text, over a text of 19 px, which is what 112 % zoom draws. */
const HEIGHT = 22;
const FONT_SIZE = 13;
const TEXT = 19;
const TEXT_AT_100 = TEXT / 1.12;
/** On the strip: how far below the card's edge, and its height, however large or small the line is. */
const EDGE = 20;
const SMALLEST = 26;
const LARGEST = 34;

/** A flag over a text, as large as the zoom makes the score. It ends where the text does: the chord names are right below it. */
export function flagBox(text: Box): Box {
  const k = text.h / TEXT;
  return { x: Math.max(0, text.x - AROUND), y: text.y - 3 * k, w: text.w + 2 * AROUND, h: HEIGHT * k };
}

/** Its text: no smaller than 12 px, until the zoom makes the score's own texts smaller too. */
export function flagFont(h: number): number {
  const size = (FONT_SIZE * h) / HEIGHT;
  return size > 11.5 ? Math.max(12, size) : size;
}

/** A flag before it has its place: where its text would put it, how wide its label is, and the end of its row. */
export interface Loose {
  box: Box;
  wide: number;
  rowEnd: number;
}

/**
 * Where each flag starts and how wide it is. As wide as its label and at least as its text, but never over another text
 * of the score (a bend's "full"), into the next flag or out of the score (`width`). When the room on the right is short it
 * moves a little to the left; what still doesn't fit is cut with an ellipsis.
 */
export function placeFlags(flags: readonly Loose[], texts: readonly Box[], width: number): { x: number; w: number }[] {
  const out: { x: number; w: number }[] = [];
  const order = flags.map((_, i) => i).sort((i, j) => flags[j]!.box.x - flags[i]!.box.x);
  // From the right: how far a flag goes depends on where the next one starts.
  for (const [n, i] of order.entries()) {
    const { box, wide, rowEnd } = flags[i]!;
    // Lines of text have room above and below the letters: they may meet a little.
    const slack = box.h / 5;
    const beside = (o: Box) => o.y < box.y + box.h - slack && o.y + o.h > box.y + slack;
    const own = box.x + AROUND;
    const near = texts.filter(beside);
    const left = Math.max(0, ...near.filter((t) => t.x < own).map((t) => t.x + t.w + 2));
    const others = order.slice(0, n).filter((j) => beside(flags[j]!.box));
    // The row's end holds only for a label: the score's own text may go over it.
    let right = Math.min(width, Math.max(rowEnd, own + box.w - AROUND));
    for (const t of near) if (t.x >= own) right = Math.min(right, t.x - 2);
    for (const j of others) right = Math.min(right, out[j]!.x - 3);
    const want = Math.max(wide, box.w);
    const x = Math.max(left, Math.min(box.x, Math.max(right - want, box.x - AROUND)));
    out[i] = { x, w: Math.max(0, Math.min(want, right - x)) };
  }
  return out;
}

interface Flag {
  el: HTMLElement;
  /** The element of alphaTab's that holds the row (in Strip view, the stretch) this one belongs to. */
  row: Node;
  text: SVGElement;
  box: Box;
  rowEnd: number;
}

export class Flags {
  private readonly flags = new Map<number, Flag>();
  /** The other texts of each row that has been drawn, fret numbers and notation signs left out. */
  private readonly texts = new Map<Node, Box[]>();
  private starts = new Map<string, PartStart[]>();
  private readonly observer: MutationObserver;
  /** In Strip: one per part, over all of its bars. */
  private pinned: { bar: number; el: HTMLElement }[] = [];
  private look: (bar: number) => { label: string; color: PartColor | null } = () => ({ label: '', color: null });

  constructor(
    private readonly host: HTMLElement,
    private readonly layer: HTMLElement,
  ) {
    this.observer = new MutationObserver((changes) => {
      // alphaTab first adds each row empty, then puts the drawing in it.
      const drawn = changes.filter((c) => [...c.addedNodes].some((n) => n.nodeName === 'svg'));
      const rows = new Set(drawn.map((c) => c.target));
      for (const row of rows) this.read(row);
      if (rows.size) this.fit();
    });
    this.observer.observe(host, { childList: true, subtree: true });
  }

  /** The score was drawn again, or its parts are other ones: find every text again. */
  reset(starts: readonly PartStart[], strip: StripEdge | null = null): void {
    this.starts = new Map();
    for (const s of starts) this.starts.set(s.text, [...(this.starts.get(s.text) ?? []), s]);
    for (const { el } of this.flags.values()) el.remove();
    this.flags.clear();
    this.texts.clear();
    for (const { el } of this.pinned) el.parentElement?.remove();
    this.pinned = strip ? this.pin(starts, strip) : [];
    if (!starts.length) return;
    for (const svg of this.host.querySelectorAll('svg')) if (svg.parentNode) this.read(svg.parentNode);
    this.fit();
  }

  /** A flag for each part, in a box as long as the part: the browser keeps it at the left while that goes by (ScoreView). */
  private pin(starts: readonly PartStart[], { top, end, zoom }: StripEdge): { bar: number; el: HTMLElement }[] {
    const h = Math.min(LARGEST, Math.max(SMALLEST, (HEIGHT * zoom * TEXT_AT_100) / TEXT));
    const at = starts.flatMap(({ bar, bounds }) => {
      const x = bounds()?.bar.x;
      return x === undefined ? [] : [{ bar, x }];
    });
    return at.map(({ bar, x }, i) => {
      const part = document.createElement('div');
      part.className = 'part';
      // Not moved by a transform, which what sticks takes no notice of.
      part.style.left = `${x}px`;
      part.style.top = `${top + EDGE}px`;
      part.style.width = `${(at[i + 1]?.x ?? end) - x}px`;
      const el = document.createElement('div');
      el.className = 'flag';
      el.style.height = el.style.lineHeight = `${h}px`;
      el.style.fontSize = `${flagFont(h)}px`;
      this.paint(el, bar);
      part.append(el);
      this.layer.append(part);
      return { bar, el };
    });
  }

  /** What each flag says and in which colour. */
  name(look: (bar: number) => { label: string; color: PartColor | null }): void {
    this.look = look;
    for (const { bar, el } of this.pinned) this.paint(el, bar);
    for (const [bar, { el, text }] of this.flags) this.dress(el, text, bar);
    this.fit();
  }

  private paint(el: HTMLElement, bar: number): string {
    const { label, color } = this.look(bar);
    if (el.textContent !== label) el.textContent = label;
    el.style.background = `var(${partVar(color)})`;
    el.hidden = !label;
    return label;
  }

  private dress(el: HTMLElement, text: SVGElement, bar: number): void {
    text.style.visibility = this.paint(el, bar) ? 'hidden' : '';
  }

  private read(row: Node): void {
    if (!this.starts.size || !(row instanceof Element)) return;
    for (const [bar, f] of this.flags)
      if (f.row === row) {
        f.el.remove();
        this.flags.delete(bar);
      }
    const others = new Map<Element, Box>();
    const origin = this.host.getBoundingClientRect();
    for (const text of row.querySelectorAll<SVGElement>('svg text')) {
      const words = text.textContent?.trim() ?? '';
      // Fret numbers, and the signs of the music font, whose lines are far higher than the sign.
      if (!words || /^(?:\d+|\p{Co}+)$/u.test(words)) continue;
      const r = text.getBoundingClientRect();
      const at = { x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height };
      others.set(text, at);
      // The same words can stand elsewhere in the score: a part's text is above its first bar.
      const middle = at.y + at.h / 2;
      const start = this.starts.get(words)?.find((s) => {
        const b = s.bounds();
        return b && at.x >= b.bar.x - 2 && at.x < b.bar.x + b.bar.w && middle >= b.system.y - at.h && middle <= b.system.y + b.system.h;
      });
      if (!start) continue;
      if (this.pinned.length) {
        text.style.visibility = 'hidden';
        continue;
      }
      const box = flagBox(at);
      const before = this.flags.get(start.bar);
      if (before && before.box.y <= box.y) continue;
      if (before) {
        before.el.remove();
        before.text.style.visibility = '';
      }
      const { system } = start.bounds()!;
      const el = document.createElement('div');
      el.className = 'flag';
      this.dress(el, text, start.bar);
      el.style.height = el.style.lineHeight = `${box.h}px`;
      el.style.fontSize = `${flagFont(box.h)}px`;
      this.layer.append(el);
      this.flags.set(start.bar, { el, row, text, box, rowEnd: system.x + system.w });
    }
    for (const f of this.flags.values()) others.delete(f.text);
    this.texts.set(row, [...others.values()]);
  }

  private fit(): void {
    const all = [...this.flags.values()].filter((f) => !f.el.hidden);
    if (!all.length) return;
    for (const { el } of all) el.style.width = '';
    // Rounded up: a fraction of a pixel less would cut the label.
    const wide = all.map(({ el }) => Math.ceil(el.getBoundingClientRect().width));
    // In Strip view the score is wider than its element.
    const places = placeFlags(
      all.map(({ box, rowEnd }, i) => ({ box, rowEnd, wide: wide[i]! })),
      [...this.texts.values()].flat(),
      this.host.scrollWidth,
    );
    for (const [i, { el, box }] of all.entries()) {
      el.style.transform = `translate(${places[i]!.x}px, ${box.y}px)`;
      el.style.width = `${places[i]!.w}px`;
    }
  }

  destroy(): void {
    this.observer.disconnect();
  }
}
