// One client's copy of a shared song (docs/22#sync-history-undo-autosave).
//
// The server orders every batch of ops and gives it a sequence number. A client keeps the keys
// as of the last sequence it has seen (`confirmed`) plus its own batches the server hasn't
// echoed yet (`pending`). What it shows is confirmed + pending, flattened: own edits appear at
// once, and once every batch is echoed every client shows the same song.
//
// Shown keys are kept up to date in place (no rebuild per batch), and the song is patched bar by
// bar when only beats and notes changed; anything structural flattens the whole song again.

import type { Song } from '../schema.ts';
import { assignBarIds } from './ids.ts';
import { flatten, flattenFull, patchBars, type FlatContext } from './flatten.ts';
import { applyOps, barKeys, diff, isBarContent, ownerOf, project, sameJson, validOp, type Json, type KeyMap, type Op } from './keys.ts';
import type { Author } from './profile.ts';

/** A batch as the client sends it. */
export interface Batch {
  /** Unique per client, so the client can recognise its own batch when the server echoes it. */
  id: string;
  author: Author;
  ops: Op[];
  /**
   * On an undo or redo: the last `seq` this client had seen. The server leaves out ops whose key a
   * bandmate has changed since (edits it couldn't have known about). Servers that don't know the
   * field apply everything.
   */
  since?: number;
}

/** A batch as the server broadcasts it. */
export interface Sequenced extends Batch {
  seq: number;
  /** Server time (ms since epoch), for history. */
  at: number;
}

/** What one local edit changed, for own-changes-only undo. */
export interface UndoStep {
  changes: { k: string; before?: Json; after?: Json }[];
}

export class LiveDoc {
  /** Test hook: check every incremental step against the full computation. */
  static verify = false;

  /** Keys as of `seq`. */
  readonly confirmed: KeyMap;
  seq: number;
  /** Own batches not yet echoed by the server, oldest first. */
  pending: Batch[] = [];
  private readonly shown: KeyMap;
  /** Owner ("b:<barId>", "p:<id>", "") → its keys in `shown`. */
  private readonly index = new Map<string, Set<string>>();
  /** Keys written by pending batches → how many pending ops write them. */
  private readonly pendingKeys = new Map<string, number>();
  private current: Song | null = null;
  private ctx: FlatContext | null = null;
  private dirtyBars = new Set<string>();
  private structural = true;
  private counter = 0;

  constructor(
    snapshot: KeyMap,
    seq: number,
    readonly author: Author,
    private readonly clientId: string,
  ) {
    // The server checks every op, so this only leaves something out when what arrived is damaged.
    this.confirmed = new Map([...snapshot].filter(([k, v]) => validOp({ k, v })));
    this.seq = seq;
    this.shown = new Map();
    for (const [k, v] of this.confirmed) this.put(k, v);
  }

  /** The keys shown: confirmed plus pending. Read-only. */
  get keys(): KeyMap {
    return this.shown;
  }

  /** The song shown. */
  get song(): Song {
    if (!this.current || this.structural || !this.ctx) {
      const f = flattenFull(this.shown);
      this.current = f.song;
      this.ctx = f.ctx;
    } else if (this.dirtyBars.size) {
      this.current = patchBars(this.current, this.ctx, this.dirtyBars, (id) => this.keysOfBar(id));
      if (LiveDoc.verify) {
        const full = flattenFull(this.shown).song;
        const a = JSON.stringify(full);
        const b = JSON.stringify(this.current);
        if (a !== b) {
          let i = 0;
          while (a[i] === b[i]) i++;
          throw new Error(
            `LiveDoc: patched song differs from full flatten at ${i}:\nfull:  ${a.slice(i - 150, i + 150)}\npatch: ${b.slice(i - 150, i + 150)}`,
          );
        }
      }
    }
    this.structural = false;
    this.dirtyBars.clear();
    return this.current;
  }

  /**
   * A local edit: `after` is the song an editor op (or Claude) made from `this.song`. Returns
   * the batch to send (null when nothing changed) and the undo step for it.
   */
  edit(after: Song): { batch: Batch; undo: UndoStep } | null {
    const before = this.song;
    const withIds = assignBarIds(after);
    let ops = this.barDelta(before, withIds);
    if (ops === null) ops = diff(this.shown, project(withIds, this.shown));
    else if (LiveDoc.verify) {
      // The delta may leave unused records (a pattern nothing plays) that a full diff would
      // delete; what both make of the song must be the same.
      const viaFull = applyOps(new Map(this.shown), diff(this.shown, project(withIds, this.shown)), false);
      const viaDelta = applyOps(new Map(this.shown), ops, false);
      if (JSON.stringify(flatten(viaFull)) !== JSON.stringify(flatten(viaDelta)))
        throw new Error('LiveDoc: bar delta and full diff make different songs');
    }
    if (!ops.length) return null;
    return this.local(ops);
  }

  /** Send ops made some other way (an undo, a restore, Claude's edit with `author.agent`). */
  local(ops: Op[], author: Author = this.author): { batch: Batch; undo: UndoStep } | null {
    const valid = ops.filter(validOp);
    if (!valid.length) return null;
    const undo: UndoStep = { changes: valid.map((op) => ({ k: op.k, before: this.shown.get(op.k), after: op.v })) };
    const batch: Batch = { id: `${this.clientId}:${++this.counter}`, author, ops: valid };
    this.pending.push(batch);
    for (const op of valid) {
      this.pendingKeys.set(op.k, (this.pendingKeys.get(op.k) ?? 0) + 1);
      this.write(op);
    }
    return { batch, undo };
  }

  /** `local` for an undo or redo: it must not write over what a bandmate has changed meanwhile. */
  revert(ops: Op[]): { batch: Batch; undo: UndoStep } | null {
    const r = this.local(ops);
    if (r) r.batch.since = this.seq;
    return r;
  }

  /**
   * Ops that undo `step` where it still holds: a key a bandmate (or a later edit of ours) has
   * changed since is left alone.
   */
  undoOps(step: UndoStep): Op[] {
    const ops: Op[] = [];
    for (const c of [...step.changes].reverse()) {
      if (!sameJson(this.shown.get(c.k), c.after)) continue;
      ops.push(c.before === undefined ? { k: c.k } : { k: c.k, v: c.before });
    }
    return ops;
  }

  /**
   * The server refused one of our batches (or already had it): forget it and show confirmed +
   * the rest of pending again.
   */
  reject(id: string): void {
    const i = this.pending.findIndex((p) => p.id === id);
    if (i < 0) return;
    this.pending.splice(i, 1);
    this.rebuild();
  }

  /**
   * Batches of an earlier copy that the server may not have yet (after a resync from a
   * snapshot): shown at once and kept pending with their ids, so the server can tell repeats.
   */
  resume(batches: Batch[]): void {
    for (const b of batches) {
      this.pending.push(b);
      for (const op of b.ops) {
        this.pendingKeys.set(op.k, (this.pendingKeys.get(op.k) ?? 0) + 1);
        this.write(op);
      }
    }
  }

  /** Recompute shown = confirmed + pending (after a reject). */
  private rebuild(): void {
    this.pendingKeys.clear();
    const next = new Map(this.confirmed);
    for (const p of this.pending)
      for (const op of p.ops) {
        this.pendingKeys.set(op.k, (this.pendingKeys.get(op.k) ?? 0) + 1);
        if (op.v === undefined) next.delete(op.k);
        else next.set(op.k, op.v);
      }
    for (const k of [...this.shown.keys()]) if (!next.has(k)) this.write({ k });
    for (const [k, v] of next) this.write({ k, v });
  }

  /** A batch from the server, in sequence order. Returns false if one was skipped (resync). */
  receive(b: Sequenced): boolean {
    if (b.seq <= this.seq) return true;
    if (b.seq !== this.seq + 1) return false;
    this.seq = b.seq;
    const valid = b.ops.filter(validOp);
    for (const op of valid) {
      if (op.v === undefined) this.confirmed.delete(op.k);
      else this.confirmed.set(op.k, op.v);
    }
    if (this.pending[0]?.id === b.id) {
      // Our own oldest batch: shown already holds it.
      const sent = this.pending.shift()!.ops;
      for (const op of sent) {
        const n = (this.pendingKeys.get(op.k) ?? 1) - 1;
        if (n) this.pendingKeys.set(op.k, n);
        else this.pendingKeys.delete(op.k);
      }
      // The server left ops out of an undo (a bandmate got there first): show what it holds.
      if (b.ops.length < sent.length)
        for (const op of sent) {
          if (this.pendingKeys.has(op.k)) continue;
          const v = this.confirmed.get(op.k);
          this.write(v === undefined ? { k: op.k } : { k: op.k, v });
        }
      return true;
    }
    // Someone else's: shown = confirmed + pending, so our pending writes still win their keys.
    for (const op of valid) if (!this.pendingKeys.has(op.k)) this.write(op);
    return true;
  }

  private write(op: Op): void {
    if (op.v === undefined) {
      if (!this.shown.has(op.k)) return;
      this.shown.delete(op.k);
      this.index.get(ownerOf(op.k))?.delete(op.k);
    } else {
      if (sameJson(this.shown.get(op.k), op.v)) return;
      this.put(op.k, op.v);
    }
    if (isBarContent(op.k)) this.dirtyBars.add(ownerOf(op.k).slice(2));
    else this.structural = true;
  }

  private put(k: string, v: Json): void {
    this.shown.set(k, v);
    const o = ownerOf(k);
    let set = this.index.get(o);
    if (!set) this.index.set(o, (set = new Set()));
    set.add(k);
  }

  private *keysOfBar(id: string): Iterable<[string, Json]> {
    for (const k of this.index.get(`b:${id}`) ?? []) if (!k.startsWith('bar/')) yield [k, this.shown.get(k)!];
  }

  /**
   * Ops for an edit that only changed bars' contents (same sections, same bars in the same
   * order, nothing else touched), comparing bar objects by identity. Null when the edit did
   * more: the caller diffs the whole song then.
   */
  private barDelta(before: Song, after: Song): Op[] | null {
    if (after === before) return [];
    for (const f of Object.keys(after) as (keyof Song)[]) if (f !== 'sections' && after[f] !== before[f]) return null;
    if (Object.keys(before).length !== Object.keys(after).length) return null;
    if (after.sections.length !== before.sections.length) return null;
    const ops: Op[] = [];
    for (let i = 0; i < after.sections.length; i++) {
      const a = after.sections[i]!;
      const b = before.sections[i]!;
      if (a === b) continue;
      if (a.id !== b.id || a.name !== b.name || a.repeat !== b.repeat || a.key !== b.key || a.bars.length !== b.bars.length) return null;
      for (let j = 0; j < a.bars.length; j++) {
        const ab = a.bars[j]!;
        const bb = b.bars[j]!;
        if (ab === bb) continue;
        if (
          ab.id !== bb.id ||
          ab.tempo !== bb.tempo ||
          ab.marker !== bb.marker ||
          !sameJson(ab.timeSignature as Json, bb.timeSignature as Json)
        )
          return null;
        const rec = this.shown.get(`bar/${ab.id}`) as { pos?: string } | undefined;
        if (!rec?.pos) return null;
        const next: KeyMap = new Map();
        barKeys(next, ab, a.id, rec.pos);
        const old: KeyMap = new Map();
        for (const k of this.index.get(`b:${ab.id}`) ?? []) old.set(k, this.shown.get(k)!);
        ops.push(...diff(old, next));
      }
    }
    return ops;
  }
}

/** A fresh shared song's first keys: ids for every bar, positions from scratch. */
export const shareKeys = (song: Song): KeyMap => project(assignBarIds(song));

/**
 * Ops that make the change from `base` to `next` (an edit made elsewhere, such as Claude's, from
 * the song as it was then) on top of `keys`, the song as it is now. Bars without an id (new ones)
 * get one, and a repeated id (a copied bar) is replaced on the copy, so every bar keeps its own keys.
 */
export const changeOps = (base: Song, next: Song, keys: KeyMap): Op[] =>
  diff(project(assignBarIds(base), keys), project(assignBarIds(next), keys));
