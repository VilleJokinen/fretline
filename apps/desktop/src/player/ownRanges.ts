// alphaTab reports every playback range we set back a moment later, from its player worker. By then
// a newer range may be in place, so a late report must not be taken for the user's own selection.
type Range = { startTick: number; endTick: number };

/** Ranges not yet reported back. Reports come in the order the ranges were set. */
export class SentRanges {
  private sent: Range[] = [];

  add(range: Range): void {
    this.sent.push({ startTick: range.startTick, endTick: range.endTick });
    // A range set twice in a row may be reported only once, so unanswered ones are not kept for ever.
    if (this.sent.length > 16) this.sent.shift();
  }

  /** Whether `range` is the report of one of ours; that one and those before it are then done with. */
  takeEcho(range: Range): boolean {
    const i = this.sent.findIndex((s) => s.startTick === range.startTick && s.endTick === range.endTick);
    if (i < 0) return false;
    this.sent.splice(0, i + 1);
    return true;
  }
}
