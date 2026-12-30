/**
 * Picking parts and bars of the song, for the two places that show its parts to scale: the map above the dock
 * (SectionBar) and the ruler in Tracks (tracks/Ruler). Click a part to pick it for the loop, or drag across bars.
 */
import type { App } from '../app.svelte.ts';
import { sectionLabel, sectionRepeat, sectionSpans, type SectionSpan } from '../player/timeline.ts';

const barsText = (a: number, b: number) => (a === b ? `bar ${a + 1}` : `bars ${a + 1}–${b + 1}`);

export class PartPick {
  readonly tl = $derived.by(() => (this.app.score ? this.app.timeline : null));
  readonly spans = $derived(this.tl ? sectionSpans(this.tl) : []);
  readonly current = $derived.by(() => this.tl?.bars[this.app.bar]?.sectionIndex ?? -1);
  private readonly repeat = $derived.by(() => (this.tl ? sectionRepeat(this.tl, this.app.bar) : null));
  readonly loop = $derived.by(() => (this.app.loop && this.tl ? this.app.loop : null));
  private readonly looping = $derived(!!this.loop?.enabled);

  private drag = $state<{ from: number; to: number; x: number; moved: boolean } | null>(null);
  /** The bars a drag goes over now. */
  readonly dragged = $derived(
    this.drag?.moved && this.tl ? ([Math.min(this.drag.from, this.drag.to), Math.max(this.drag.from, this.drag.to)] as const) : null,
  );
  private suppressClick = false;

  constructor(
    private readonly app: App,
    /** The played bar at a point of the window. */
    private readonly barAt: (clientX: number) => number,
  ) {}

  /** Full colour: what is looped; without a loop, the part being played. */
  isFull(s: SectionSpan): boolean {
    const loop = this.loop;
    return (
      s.sectionIndex >= 0 && (loop?.enabled ? s.firstBar <= loop.lastBar && s.lastBar >= loop.firstBar : s.sectionIndex === this.current)
    );
  }

  label(s: SectionSpan): string {
    return s.sectionIndex >= 0 ? sectionLabel(this.tl!, s.sectionIndex) : '';
  }
  /** As it is written on the block: a repeated part says which time it is. */
  written(s: SectionSpan): string {
    return `${this.label(s)}${s.sectionIndex === this.current && this.repeat ? ` · ${this.repeat.repeat}/${this.repeat.of}` : ''}`;
  }
  said(s: SectionSpan): string {
    const name = this.label(s) || (this.tl!.sections.length ? 'lead-in' : 'the whole song');
    return `${this.looping ? 'Loop' : 'Pick'} ${name}, ${barsText(s.firstBar, s.lastBar)}`;
  }
  tip(s: SectionSpan, more = ''): string {
    const name = this.label(s) || (this.tl!.sections.length ? 'the bars before the first section' : 'the whole song');
    return `${this.looping ? 'Loop' : 'Go to'} ${name} (${barsText(s.firstBar, s.lastBar)})${more}${this.looping ? '' : ', then press Loop to repeat it'}`;
  }

  // Click a section to pick it as the loop; drag across the bar to pick any range. The Loop button turns looping on.
  onDown = (e: PointerEvent): void => {
    if (e.button !== 0 || !this.tl) return;
    const b = this.barAt(e.clientX);
    this.drag = { from: b, to: b, x: e.clientX, moved: false };
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp, { once: true });
  };
  private onMove = (e: PointerEvent): void => {
    if (!this.drag) return;
    const moved = this.drag.moved || Math.abs(e.clientX - this.drag.x) > 4;
    this.drag = { ...this.drag, to: this.barAt(e.clientX), moved };
  };
  private onUp = (): void => {
    window.removeEventListener('pointermove', this.onMove);
    const d = this.drag;
    this.drag = null;
    if (d?.moved) {
      this.suppressClick = true;
      this.app.setLoop(d.from, d.to, !!this.app.loop?.enabled);
      setTimeout(() => (this.suppressClick = false));
    }
  };
  pick(s: SectionSpan): void {
    if (this.suppressClick || !this.tl) return;
    if (s.sectionIndex >= 0) this.app.loopSection(s.sectionIndex);
    else {
      this.app.setLoop(s.firstBar, s.lastBar, !!this.app.loop?.enabled);
      this.app.seekBar(s.firstBar);
    }
  }
}
