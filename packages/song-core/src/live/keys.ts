// The keyed view of a song (docs/22#the-keyed-song-model, ADR-0011).
//
// A song is seen as a flat map of small keyed values. Every edit becomes "set key K to V" or
// "delete K"; the sync server puts all edits in one order and the last write per key wins.
// Notes are keyed by where they are in time (bar id, track, start in units, string), not by
// their index in a beat list, so two people writing in the same bar merge.
//
//   song/tempo | song/timeSignature | song/key        top-level scalars
//   meta/<field>                                     title, artist, … (not revision/updatedAt/…)
//   track/<trackId>                                  track props + pos
//   section/<sectionId>                              { name, repeat?, key?, pos }
//   arrangement                                      the whole list (last wins)
//   bar/<barId>                                      { section, pos, tempo?, timeSignature?, marker? }
//   pref/<barId>/<trackId>                           pattern id the bar's track plays
//   beat/<barId>/<trackId>/<unit>                    beat props (d, dots, tuplet, chord, …)
//   note/<barId>/<trackId>/<unit>/<n>                guitar/bass: n = string, value { f, tech?, bend?, tie? }
//                                                    drums: n = piece, keys: n = pitch, value true
//   pattern/<patternId>                              { kind }
//   pbeat/<patternId>/<unit>, pnote/<patternId>/<unit>/<n>   a pattern's beats and notes
//
// `project` turns a song into keys, `flatten` (flatten.ts) turns keys back into a valid song.

import { z } from 'zod';
import { DRUM_PIECES, ID_PATTERNS } from '../constants.ts';
import { explode } from '../edit/rhythm.ts';
import {
  BarSchema,
  BeatSchema,
  MetaSchema,
  NoteSchema,
  PatternSchema,
  SectionSchema,
  SongSchema,
  TrackSchema,
  type Bar,
  type Beat,
  type Note,
  type Song,
} from '../schema.ts';
import { WHOLE_TICKS, UNITS_PER_TICK, beatUnits, isValidDuration, isValidTuplet } from '../timing.ts';
import { isPosition, positionsFor } from './position.ts';

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
/** The keyed song: key → value. */
export type KeyMap = Map<string, Json>;
/** Set `k` to `v`, or delete `k` when `v` is absent. */
export interface Op {
  k: string;
  v?: Json;
}

/** Meta fields each copy keeps for itself: library bookkeeping, not shared content. */
export const LOCAL_META = ['id', 'revision', 'createdAt', 'updatedAt', 'updatedBy', 'editedBy'] as const;
const SHARED_META = Object.keys(MetaSchema.shape).filter((k) => !(LOCAL_META as readonly string[]).includes(k));
const SONG_SCALARS = ['tempo', 'timeSignature', 'key'] as const;

/** Longest bar in units (32/1), the bound for a beat's start. */
const MAX_UNITS = 32 * WHOLE_TICKS * UNITS_PER_TICK;

// ── Value schemas ───────────────────────────────────────────────────────────────────────────
// Every op is checked against these before it is applied (by clients and by the server), so a
// bad op is dropped the same way everywhere.

const pos = z.string().refine(isPosition);
const { id: _tid, ...trackShape } = TrackSchema.shape;
const TrackValue = z.strictObject({ ...trackShape, pos });
const SectionValue = z.strictObject({
  name: SectionSchema.shape.name,
  repeat: SectionSchema.shape.repeat,
  key: SectionSchema.shape.key,
  pos,
});
const { tracks: _bt, id: _bid, ...barShape } = BarSchema.shape;
const BarValue = z.strictObject({ ...barShape, section: z.string().regex(ID_PATTERNS.section), pos });
const { notes: _n, drums: _d, pitches: _p, rest: _r, times: _x, ...beatShape } = BeatSchema.shape;
// A note value or tuplet that doesn't exist can't be laid out in a bar, so no repair could keep it.
const BeatValue = z.strictObject({
  ...beatShape,
  d: beatShape.d.refine(isValidDuration),
  tuplet: beatShape.tuplet.refine((t) => !t || isValidTuplet(t)),
});
const { s: _s, ...noteShape } = NoteSchema.shape;
const NoteValue = z.strictObject(noteShape);
const PatternValue = z.strictObject({ kind: PatternSchema.shape.kind });
const Arrangement = z.array(z.string().regex(ID_PATTERNS.section)).min(1).max(256);

const BEAT_FIELDS = Object.keys(beatShape);
const NOTE_FIELDS = Object.keys(noteShape);
const TRACK_FIELDS = Object.keys(trackShape);
const BAR_FIELDS = Object.keys(barShape);

const UNIT = /^(0|[1-9]\d{0,9})$/;
const N = /^[A-Za-z0-9#-]{1,24}$/;
const unitOk = (u: string) => UNIT.test(u) && Number(u) < MAX_UNITS;

/** True when `k` is a well-formed key and `v` a valid value for it (or a delete). */
export function validOp(op: Op): boolean {
  const p = op.k.split('/');
  const del = op.v === undefined;
  const ok = (schema: z.ZodType) => del || schema.safeParse(op.v).success;
  switch (p[0]) {
    case 'song':
      return p.length === 2 && (SONG_SCALARS as readonly string[]).includes(p[1]!) && ok(SongSchema.shape[p[1] as 'tempo']);
    case 'meta':
      return p.length === 2 && SHARED_META.includes(p[1]!) && ok(MetaSchema.shape[p[1] as 'title']);
    case 'track':
      return p.length === 2 && ID_PATTERNS.track.test(p[1]!) && ok(TrackValue);
    case 'section':
      return p.length === 2 && ID_PATTERNS.section.test(p[1]!) && ok(SectionValue);
    case 'arrangement':
      return p.length === 1 && ok(Arrangement);
    case 'bar':
      return p.length === 2 && ID_PATTERNS.bar.test(p[1]!) && ok(BarValue);
    case 'pref':
      return p.length === 3 && ID_PATTERNS.bar.test(p[1]!) && ID_PATTERNS.track.test(p[2]!) && ok(z.string().regex(ID_PATTERNS.pattern));
    case 'beat':
      return p.length === 4 && ID_PATTERNS.bar.test(p[1]!) && ID_PATTERNS.track.test(p[2]!) && unitOk(p[3]!) && ok(BeatValue);
    case 'note':
      return (
        p.length === 5 &&
        ID_PATTERNS.bar.test(p[1]!) &&
        ID_PATTERNS.track.test(p[2]!) &&
        unitOk(p[3]!) &&
        N.test(p[4]!) &&
        ok(z.union([z.literal(true), NoteValue]))
      );
    case 'pattern':
      return p.length === 2 && ID_PATTERNS.pattern.test(p[1]!) && ok(PatternValue);
    case 'pbeat':
      return p.length === 3 && ID_PATTERNS.pattern.test(p[1]!) && unitOk(p[2]!) && ok(BeatValue);
    case 'pnote':
      return (
        p.length === 4 && ID_PATTERNS.pattern.test(p[1]!) && unitOk(p[2]!) && N.test(p[3]!) && ok(z.union([z.literal(true), NoteValue]))
      );
    default:
      return false;
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────────────────────────

/** A copy of `o` with only `fields`, in that order, leaving out undefined. */
export function ordered<T extends object>(o: T, fields: readonly string[]): T {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = (o as Record<string, unknown>)[f];
    if (v !== undefined) out[f] = v;
  }
  return out as T;
}

/** Deep equality for JSON values. */
export function sameJson(a: Json | undefined, b: Json | undefined): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => sameJson(x, b[i]));
  }
  if (Array.isArray(b)) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => k in b && sameJson(a[k], b[k]));
}

const json = (v: unknown): Json => v as Json;

// ── Song → keys ─────────────────────────────────────────────────────────────────────────────

function beatKeys(out: KeyMap, prefix: string, notePrefix: string, beats: Beat[]): void {
  let at = 0;
  for (const b of explode(beats)) {
    const value = ordered(b, BEAT_FIELDS);
    out.set(`${prefix}/${at}`, json(value));
    if (!b.rest) {
      for (const n of b.notes ?? []) out.set(`${notePrefix}/${at}/${n.s}`, json(ordered(n, NOTE_FIELDS) as Omit<Note, 's'>));
      for (const d of b.drums ?? []) out.set(`${notePrefix}/${at}/${d}`, true);
      for (const p of b.pitches ?? []) out.set(`${notePrefix}/${at}/${p}`, true);
    }
    at += beatUnits(b);
  }
}

/**
 * The song as keys. Every bar needs an id (see `assignBarIds`). Positions of tracks, sections
 * and bars come from `prev` (the keys the song was edited from) wherever their order still
 * holds, so an edit only touches the positions of what it added or moved.
 */
export function project(song: Song, prev?: KeyMap): KeyMap {
  const out: KeyMap = new Map();
  const oldPos = (k: string) => {
    const v = prev?.get(k) as { pos?: string } | undefined;
    return v?.pos;
  };
  for (const f of SONG_SCALARS) if (song[f] !== undefined) out.set(`song/${f}`, json(song[f]));
  for (const f of SHARED_META) {
    const v = (song.meta as Record<string, unknown>)[f];
    if (v !== undefined) out.set(`meta/${f}`, json(v));
  }

  const tpos = positionsFor(
    song.tracks.map((t) => t.id),
    (id) => oldPos(`track/${id}`),
  );
  song.tracks.forEach((t, i) => out.set(`track/${t.id}`, json({ ...ordered(t, TRACK_FIELDS), pos: tpos[i]! })));

  const spos = positionsFor(
    song.sections.map((s) => s.id),
    (id) => oldPos(`section/${id}`),
  );
  song.sections.forEach((sec, i) => {
    out.set(
      `section/${sec.id}`,
      json(ordered({ name: sec.name, repeat: sec.repeat, key: sec.key, pos: spos[i]! }, ['name', 'repeat', 'key', 'pos'])),
    );
    const bpos = positionsFor(
      sec.bars.map((b) => {
        if (b.id === undefined) throw new Error('project: every bar needs an id (assignBarIds)');
        return b.id;
      }),
      (id) => {
        const v = prev?.get(`bar/${id}`) as { section?: string; pos?: string } | undefined;
        return v?.section === sec.id ? v.pos : undefined;
      },
    );
    sec.bars.forEach((bar, j) => barKeys(out, bar, sec.id, bpos[j]!));
  });
  if (song.arrangement) out.set('arrangement', json(song.arrangement));

  for (const [pid, pat] of Object.entries(song.patterns ?? {})) {
    out.set(`pattern/${pid}`, { kind: pat.kind });
    beatKeys(out, `pbeat/${pid}`, `pnote/${pid}`, pat.beats);
  }
  return out;
}

/**
 * Which bar or pattern a key belongs to ("b:<barId>", "p:<patternId>"), or "" for song-wide keys.
 * A bar's own record (`bar/<id>`) belongs to it too.
 */
export function ownerOf(k: string): string {
  const i = k.indexOf('/');
  const kind = i < 0 ? k : k.slice(0, i);
  if (kind === 'bar' || kind === 'pref' || kind === 'beat' || kind === 'note') {
    const j = k.indexOf('/', i + 1);
    return `b:${j < 0 ? k.slice(i + 1) : k.slice(i + 1, j)}`;
  }
  if (kind === 'pattern' || kind === 'pbeat' || kind === 'pnote') {
    const j = k.indexOf('/', i + 1);
    return `p:${j < 0 ? k.slice(i + 1) : k.slice(i + 1, j)}`;
  }
  return '';
}

/**
 * Keys that only change what a bar's tracks play: beats and notes. (Pattern refs are not: they
 * decide which patterns are used, and where a pattern is laid out.)
 */
export const isBarContent = (k: string): boolean => k.startsWith('beat/') || k.startsWith('note/');

/** The keys of one bar of `song` (record, pattern refs, beats, notes). */
export function barKeys(out: KeyMap, bar: Bar, sectionId: string, pos: string): void {
  const id = bar.id!;
  out.set(`bar/${id}`, json({ ...ordered(bar, BAR_FIELDS), section: sectionId, pos }));
  for (const [tid, entry] of Object.entries(bar.tracks ?? {})) {
    if (entry.pattern !== undefined) out.set(`pref/${id}/${tid}`, entry.pattern);
    else if (entry.beats) beatKeys(out, `beat/${id}/${tid}`, `note/${id}/${tid}`, entry.beats);
  }
}

// ── Diff and apply ──────────────────────────────────────────────────────────────────────────

/** Ops that turn `from` into `to`. Sets come in `to`'s order, deletes after them. */
export function diff(from: KeyMap, to: KeyMap): Op[] {
  const ops: Op[] = [];
  for (const [k, v] of to) if (!sameJson(from.get(k), v)) ops.push({ k, v });
  for (const k of from.keys()) if (!to.has(k)) ops.push({ k });
  return ops;
}

/** Apply ops in order (invalid ones are skipped). Mutates and returns `keys`. */
export function applyOps(keys: KeyMap, ops: readonly Op[], check = true): KeyMap {
  for (const op of ops) {
    if (check && !validOp(op)) continue;
    if (op.v === undefined) keys.delete(op.k);
    else keys.set(op.k, op.v);
  }
  return keys;
}

/** Plain-object form of a key map (for JSON), keys sorted. */
export function keysToObject(keys: KeyMap): Record<string, Json> {
  return Object.fromEntries([...keys.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

export const keysFromObject = (o: Record<string, Json>): KeyMap => new Map(Object.entries(o));

/** Drum piece names, for telling note keys apart. */
export const isDrumPiece = (n: string): boolean => Object.hasOwn(DRUM_PIECES, n);

/**
 * Ops that take the keys of `from` to those of `to`, but only where `current` still holds what
 * `from` had: undo and redo of one own edit, which never overwrite a bandmate's later change.
 */
export function revertOps(from: KeyMap, to: KeyMap, current: KeyMap): Op[] {
  const ops: Op[] = [];
  for (const op of diff(from, to)) if (sameJson(current.get(op.k), from.get(op.k))) ops.push(op);
  return ops;
}
