/**
 * The flags that name the parts on the tab, over the section texts the score draws (docs/07-rendering-and-ui.md). The
 * text underneath keeps the space, so a flag is where alphaTab put it. alphaTab draws a row only when it comes into view,
 * and its texts are found when it does.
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

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Room for the text underneath, on each side. */
const AROUND = 8;
/** A flag's size as designed: 22 px with 13 px text, over a text of 19 px, which is what 112 % zoom draws. */
const HEIGHT = 22;
const FONT_SIZE = 13;
const TEXT = 19;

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

/**
 * How wide each flag may be: up to the next flag in its row, else to the end of the row, but always over its own text as
 * far as the score goes (`width`). A longer name is cut with an ellipsis.
 */
export function flagRoom(flags: readonly { box: Box; rowEnd: number }[], width: number): number[] {
  return flags.map(({ box, rowEnd }) => {
    const next = flags.reduce(
      (x, { box: o }) => (o.x > box.x && o.y < box.y + box.h && o.y + o.h > box.y ? Math.min(x, o.x - 3) : x),
      rowEnd,
    );
    return Math.min(Math.max(box.w, next - box.x), Math.max(0, width - box.x));
  });
}

interface Flag {
  el: HTMLElement;
  /** The element of alphaTab's that holds the row (in Strip view, the stretch) this one belongs to. */
  row: Node;
  box: Box;
  rowEnd: number;
}

export class Flags {
  private readonly flags = new Map<number, Flag>();
  private starts = new Map<string, PartStart[]>();
  private readonly observer: MutationObserver;
  private look: (bar: number) => { label: string; color: PartColor | null } = () => ({ label: '', color: null });

  constructor(
    private readonly host: HTMLElement,
    private readonly layer: HTMLElement,
  ) {
    this.observer = new MutationObserver((changes) => {
      // alphaTab first adds each row empty, then puts the drawing in it.
      const drawn = changes.filter((c) => [...c.addedNodes].some((n) => n.nodeName === 'svg'));
      const rows = new Set(drawn.map((c) => c.target));
      let changed = false;
      for (const row of rows) changed = this.read(row) || changed;
      if (changed) this.fit();
    });
    this.observer.observe(host, { childList: true, subtree: true });
  }

  /** The score was drawn again, or its parts are other ones: find every text again. */
  reset(starts: readonly PartStart[]): void {
    this.starts = new Map();
    for (const s of starts) this.starts.set(s.text, [...(this.starts.get(s.text) ?? []), s]);
    for (const { el } of this.flags.values()) el.remove();
    this.flags.clear();
    if (!starts.length) return;
    for (const svg of this.host.querySelectorAll('svg')) if (svg.parentNode) this.read(svg.parentNode);
    this.fit();
  }

  /** What each flag says and in which colour. */
  name(look: (bar: number) => { label: string; color: PartColor | null }): void {
    this.look = look;
    for (const [bar, { el }] of this.flags) this.dress(el, bar);
  }

  private dress(el: HTMLElement, bar: number): void {
    const { label, color } = this.look(bar);
    if (el.textContent !== label) el.textContent = label;
    el.style.background = `var(${partVar(color)})`;
    el.hidden = !label;
  }

  private read(row: Node): boolean {
    if (!this.starts.size || !(row instanceof Element)) return false;
    let changed = false;
    for (const [bar, f] of this.flags)
      if (f.row === row) {
        f.el.remove();
        this.flags.delete(bar);
        changed = true;
      }
    let origin: DOMRect | null = null;
    for (const text of row.querySelectorAll('svg text')) {
      const starts = this.starts.get(text.textContent?.trim() ?? '');
      if (!starts) continue;
      origin ??= this.host.getBoundingClientRect();
      const r = text.getBoundingClientRect();
      const box = flagBox({ x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height });
      // The same words can stand elsewhere in the score: a part's text is above its first bar.
      const middle = r.top - origin.top + r.height / 2;
      const start = starts.find((s) => {
        const b = s.bounds();
        return (
          b &&
          box.x + AROUND >= b.bar.x - 2 &&
          box.x < b.bar.x + b.bar.w &&
          middle >= b.system.y - r.height &&
          middle <= b.system.y + b.system.h
        );
      });
      if (!start) continue;
      const before = this.flags.get(start.bar);
      if (before && before.box.y <= box.y) continue;
      before?.el.remove();
      const { system } = start.bounds()!;
      const el = document.createElement('div');
      el.className = 'flag';
      this.dress(el, start.bar);
      el.style.transform = `translate(${box.x}px, ${box.y}px)`;
      el.style.height = el.style.lineHeight = `${box.h}px`;
      el.style.fontSize = `${flagFont(box.h)}px`;
      this.layer.append(el);
      this.flags.set(start.bar, { el, row, box, rowEnd: system.x + system.w });
      changed = true;
    }
    return changed;
  }

  private fit(): void {
    const all = [...this.flags.values()];
    // In Strip view the score is wider than its element.
    flagRoom(all, this.host.scrollWidth).forEach((w, i) => {
      all[i]!.el.style.minWidth = `${Math.min(w, all[i]!.box.w)}px`;
      all[i]!.el.style.maxWidth = `${w}px`;
    });
  }

  destroy(): void {
    this.observer.disconnect();
  }
}
