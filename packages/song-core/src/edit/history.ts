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

  undo(): { song: Song; caret: Caret; label: string } | null {
    const e = this.done.pop();
    if (!e) return null;
    this.undone.push(e);
    this.sealed = true;
    return { song: e.before, caret: e.caretBefore, label: e.label };
  }

  redo(): { song: Song; caret: Caret; label: string } | null {
    const e = this.undone.pop();
    if (!e) return null;
    this.done.push(e);
    this.sealed = true;
    return { song: e.after, caret: e.caretAfter, label: e.label };
  }

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }
}
