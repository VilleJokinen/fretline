// Undo/redo for one open song. Songs are immutable (structural sharing), so the stack keeps
// whole snapshots: cheap, and immune to bugs in hand-written inverse operations.

import type { Song } from '../schema.ts';
import type { Caret } from './types.ts';

interface Entry {
  before: Song;
  after: Song;
  caretBefore: Caret;
  caretAfter: Caret;
  label: string;
  /** Consecutive entries with the same key merge into one undo step (typing "1", "2" for fret 12). */
  key?: string;
  /** Shared songs: keys an undo or redo of this step had to leave. It never writes them again. */
  left?: Set<string>;
}

export class EditHistory {
  private done: Entry[] = [];
  private undone: Entry[] = [];
  private sealed = false;

  constructor(private readonly limit = 500) {}

  record(e: Entry): void {
    const last = this.done.at(-1);
    if (!this.sealed && e.key !== undefined && last?.key === e.key && last.after === e.before) {
      last.after = e.after;
      last.caretAfter = e.caretAfter;
    } else {
      this.done.push({ ...e });
      if (this.done.length > this.limit) this.done.shift();
    }
    this.sealed = false;
    this.undone = [];
  }

  /** Stop the next record from merging into the last one (caret moved, focus left, a save happened). */
  seal(): void {
    this.sealed = true;
  }

  /** Forget everything, e.g. after the song was replaced by an external write. */
  clear(): void {
    this.done = [];
    this.undone = [];
  }

  /** Step back: `song` is the snapshot to go to, `from` the one the step left (for shared songs, which undo by diff). */
  undo(): { song: Song; from: Song; caret: Caret; label: string } | null {
    const e = this.done.pop();
    if (!e) return null;
    this.undone.push(e);
    this.sealed = true;
    return { song: e.before, from: e.after, caret: e.caretBefore, label: e.label };
  }

  redo(): { song: Song; from: Song; caret: Caret; label: string } | null {
    const e = this.undone.pop();
    if (!e) return null;
    this.done.push(e);
    this.sealed = true;
    return { song: e.after, from: e.before, caret: e.caretAfter, label: e.label };
  }

  /** The keys the step just undone or redone has had to leave (shared songs); the caller adds to them. */
  left(kind: 'undo' | 'redo'): Set<string> {
    const e = (kind === 'undo' ? this.undone : this.done).at(-1)!;
    return (e.left ??= new Set());
  }

  /**
   * The last step's result became `song` (a shared song after its keys were flattened, with ids
   * for new bars): later steps then start from it and still merge into it.
   */
  retarget(song: Song): void {
    const last = this.done.at(-1);
    if (last) last.after = song;
  }

  /** Same for the step redo would bring back's start, after an undo was applied as `song`. */
  retargetUndone(song: Song): void {
    const e = this.undone.at(-1);
    if (e) e.before = song;
  }

  /** The step undo would take back: the same object for as long as it is that step. */
  get last(): object | undefined {
    return this.done.at(-1);
  }

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }
}
