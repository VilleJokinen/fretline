// Keys → Song JSON, with the deterministic repair that keeps every merge a valid song
// (docs/22#the-keyed-song-model). Every client runs this on the same keys and gets the same
// song, byte for byte: nothing here depends on the order keys were inserted or on the clock.
//
// Rules, in order:
// - Records that point at something gone are ignored (an edit to a deleted bar is dropped:
//   delete wins). Sections without bars go; a section keeps at most 64 bars.
// - Tracks, sections and bars are ordered by position, then id. The arrangement keeps only
//   sections that exist, and a section it doesn't mention plays after its predecessor.
// - Each bar's beats are laid out by start: an incomplete tuplet run is dropped, a beat that
//   runs into the next one is shortened (a tuplet run is dropped), gaps become rests. A beat
//   with notes is never a rest; one without is.
// - What the validator still rejects is cut down (a field, a note, a beat's notes, a track's
//   bar) until the song validates.

import { pinMeters } from '../edit/structure.ts';
import { writtenBars } from '../edit/locate.ts';
import { DURATIONS, barUnits, beatUnits, restValuesFor } from '../timing.ts';
import { validateSnapshot } from '../validate.ts';
import { BASS_TUNINGS, GUITAR_TUNINGS, parsePitch, STRING_COUNTS } from '../tuning.ts';
import type { Diagnostic } from '../diagnostics.ts';
import type { Bar, Beat, Note, Pattern, Section, Song, Track, TrackEntry } from '../schema.ts';
import { MetaSchema, SongSchema, TrackSchema, BarSchema, BeatSchema, NoteSchema, SectionSchema } from '../schema.ts';
import { isDrumPiece, ordered, type Json, type KeyMap } from './keys.ts';
import { byPosition } from './position.ts';
import { getIn, updateIn } from '../edit/tree.ts';

const SONG_FIELDS = Object.keys(SongSchema.shape);
const META_FIELDS = Object.keys(MetaSchema.shape);
const TRACK_FIELDS = Object.keys(TrackSchema.shape);
const SECTION_FIELDS = Object.keys(SectionSchema.shape);
const BAR_FIELDS = Object.keys(BarSchema.shape);
const BEAT_FIELDS = Object.keys(BeatSchema.shape);
const NOTE_FIELDS = Object.keys(NoteSchema.shape);
const MAX_SECTION_BARS = 64;

type Obj = Record<string, Json>;
interface Slot {
  beat?: Obj;
  notes: Map<string, Json>;
}
/** A beat list being rebuilt: start unit → beat props and notes. */
type Container = Map<number, Slot>;

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function slot(c: Map<string, Container>, id: string, unit: number): Slot {
  let m = c.get(id);
  if (!m) c.set(id, (m = new Map()));
  let s = m.get(unit);
  if (!s) m.set(unit, (s = { notes: new Map() }));
  return s;
}

/** What a full flatten worked out, so later beat-only changes can patch the song. */
export interface FlatContext {
  tracks: Track[];
  meterOf: Map<string, number>;
  patternOut: Record<string, Pattern>;
  patternTotal: Map<string, number>;
  patternContainers: Map<string, Container>;
  /** Bar id → its path in the song. */
  barPath: Map<string, string>;
  /** Written bars of the song (structure only: stays right while only beats change). */
  written: { barPath: string; timeSignature: readonly number[] | number[] }[];
}

/** A guitar or bass whose tuning the validator would refuse gets the standard one. */
function tuned(t: Track): Track {
  if (t.kind !== 'guitar' && t.kind !== 'bass') return t;
  const range = STRING_COUNTS[t.kind];
  const ok =
    !!t.tuning && t.tuning.length >= range.min && t.tuning.length <= range.max && t.tuning.every((p) => (parsePitch(p) ?? 0) >= 12);
  if (ok) return t;
  const standard = t.kind === 'guitar' ? GUITAR_TUNINGS['Standard E']! : BASS_TUNINGS['Standard']!;
  return ordered({ ...t, tuning: [...standard] }, TRACK_FIELDS);
}

/** Song JSON for a key map. */
export function flatten(keys: KeyMap): Song {
  return flattenFull(keys).song;
}

/** Collect one bar's beat, note and pattern-ref keys into containers. */
function readBar(entries: Iterable<[string, Json]>): { containers: Map<string, Container>; prefs: Map<string, string> } {
  const containers = new Map<string, Container>();
  const prefs = new Map<string, string>();
  for (const [k, v] of entries) {
    const p = k.split('/');
    if (p[0] === 'pref') prefs.set(`${p[1]}/${p[2]}`, v as string);
    else if (p[0] === 'beat') slot(containers, `${p[1]}/${p[2]}`, Number(p[3])).beat = v as Obj;
    else if (p[0] === 'note') slot(containers, `${p[1]}/${p[2]}`, Number(p[3])).notes.set(p[4]!, v);
  }
  return { containers, prefs };
}

function barTracks(
  barId: string,
  total: number,
  ctx: Pick<FlatContext, 'tracks' | 'patternOut' | 'patternTotal' | 'patternContainers'>,
  containers: Map<string, Container>,
  prefs: Map<string, string>,
): Record<string, TrackEntry> {
  const entries: Record<string, TrackEntry> = {};
  for (const t of ctx.tracks) {
    const own = layout(containers.get(`${barId}/${t.id}`), total, t.kind);
    if (own) {
      entries[t.id] = { beats: own };
      continue;
    }
    const pid = prefs.get(`${barId}/${t.id}`);
    const pat = pid !== undefined ? ctx.patternOut[pid] : undefined;
    if (!pid || !pat || pat.kind !== t.kind) continue;
    if (ctx.patternTotal.get(pid) === total) entries[t.id] = { pattern: pid };
    else {
      const copy = layout(ctx.patternContainers.get(pid), total, t.kind);
      if (copy) entries[t.id] = { beats: copy };
    }
  }
  return entries;
}

const withTracks = (bar: Bar, entries: Record<string, TrackEntry>): Bar => {
  const { tracks: _t, ...rest } = bar;
  return Object.keys(entries).length ? ordered({ ...rest, tracks: entries }, BAR_FIELDS) : rest;
};

/**
 * Patch `prev` (made by a full flatten with context `ctx`) for changes to beats, notes and
 * pattern refs of `dirty` bars only. `keysOf` gives a bar's beat/note/pref keys.
 */
export function patchBars(
  prev: Song,
  ctx: FlatContext,
  dirty: Iterable<string>,
  keysOf: (barId: string) => Iterable<[string, Json]>,
): Song {
  let song = prev;
  const paths: string[] = [];
  for (const id of dirty) {
    const path = ctx.barPath.get(id);
    if (!path) continue;
    const { containers, prefs } = readBar(keysOf(id));
    const entries = barTracks(id, ctx.meterOf.get(id)!, ctx, containers, prefs);
    song = updateIn(song, path, (old) => withTracks(old as Bar, entries));
    paths.push(path);
  }
  return paths.length ? cleanUpBars(song, ctx, paths) : song;
}

export function flattenFull(keys: KeyMap): { song: Song; ctx: FlatContext } {
  const scalars: Obj = {};
  const meta: Obj = {};
  const tracks: { id: string; pos: string; v: Obj }[] = [];
  const sections: { id: string; pos: string; v: Obj }[] = [];
  const bars: { id: string; pos: string; section: string; v: Obj }[] = [];
  const prefs = new Map<string, string>();
  const patterns = new Map<string, Obj>();
  const containers = new Map<string, Container>();
  let arrangement: string[] | undefined;

  for (const [k, v] of keys) {
    const p = k.split('/');
    switch (p[0]) {
      case 'song':
        scalars[p[1]!] = v;
        break;
      case 'meta':
        meta[p[1]!] = v;
        break;
      case 'track':
        tracks.push({ id: p[1]!, pos: (v as Obj).pos as string, v: v as Obj });
        break;
      case 'section':
        sections.push({ id: p[1]!, pos: (v as Obj).pos as string, v: v as Obj });
        break;
      case 'arrangement':
        arrangement = v as string[];
        break;
      case 'bar':
        bars.push({ id: p[1]!, pos: (v as Obj).pos as string, section: (v as Obj).section as string, v: v as Obj });
        break;
      case 'pref':
        prefs.set(`${p[1]}/${p[2]}`, v as string);
        break;
      case 'beat':
        slot(containers, `${p[1]}/${p[2]}`, Number(p[3])).beat = v as Obj;
        break;
      case 'note':
        slot(containers, `${p[1]}/${p[2]}`, Number(p[3])).notes.set(p[4]!, v);
        break;
      case 'pattern':
        patterns.set(p[1]!, v as Obj);
        break;
      case 'pbeat':
        slot(containers, `p:${p[1]}`, Number(p[2])).beat = v as Obj;
        break;
      case 'pnote':
        slot(containers, `p:${p[1]}`, Number(p[2])).notes.set(p[3]!, v);
        break;
    }
  }

  // Tracks.
  tracks.sort(byPosition);
  let trackList: Track[] = tracks.map((t) => ordered({ ...t.v, id: t.id } as unknown as Track, TRACK_FIELDS));
  trackList = trackList.map(tuned);
  if (!trackList.length) trackList = [{ id: 'gtr', name: 'Guitar', kind: 'guitar', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'] }];

  // Sections and their bars.
  sections.sort(byPosition);
  bars.sort(byPosition);
  const barsOf = new Map<string, { id: string; v: Obj }[]>();
  for (const b of bars) {
    const list = barsOf.get(b.section);
    if (list) list.push(b);
    else barsOf.set(b.section, [b]);
  }
  let sectionList: Section[] = [];
  for (const s of sections) {
    const own = (barsOf.get(s.id) ?? []).slice(0, MAX_SECTION_BARS);
    if (!own.length) continue;
    const barList = own.map((b) => {
      const { section: _s, pos: _p, ...rest } = b.v;
      return ordered({ ...rest, id: b.id } as unknown as Bar, BAR_FIELDS);
    });
    const { pos: _p, ...sv } = s.v;
    sectionList.push(ordered({ ...sv, id: s.id, bars: barList } as unknown as Section, SECTION_FIELDS));
  }
  if (!sectionList.length) sectionList = [{ id: 'a', name: 'A', bars: [{ id: '0' }] }];
  const known = new Set(sectionList.map((s) => s.id));

  // Arrangement: existing sections only; every section plays at least once.
  let arr: string[] | undefined;
  if (arrangement) {
    arr = arrangement.filter((id) => known.has(id));
    sectionList.forEach((s, i) => {
      if (arr!.includes(s.id)) return;
      // After the last place of the section before it (in section order), else first.
      let at = 0;
      for (let j = i - 1; j >= 0; j--) {
        const last = arr!.lastIndexOf(sectionList[j]!.id);
        if (last >= 0) {
          at = last + 1;
          break;
        }
      }
      arr!.splice(at, 0, s.id);
    });
    const implicit = arr.length === sectionList.length && arr.every((id, i) => sectionList[i]!.id === id);
    if (implicit || !arr.length) arr = undefined;
  }

  // Two edits can merge into a Claude song without its licence, which no editor could put back.
  if (meta.author === 'claude') meta.license = 'original';

  const metaOut = ordered({ title: 'Untitled', ...meta } as unknown as Song['meta'], META_FIELDS);
  let song = ordered(
    {
      format: 'fretline.song',
      version: 1,
      meta: metaOut,
      tempo: 120,
      timeSignature: [4, 4],
      ...scalars,
      tracks: trackList,
      sections: sectionList,
      arrangement: arr,
    } as unknown as Song,
    SONG_FIELDS,
  );

  // Meters are fixed by written position; pin them so a section plays in one meter everywhere.
  song = pinMeters(null, song);
  const meterOf = new Map<string, number>();
  for (const wb of writtenBars(song)) {
    const id = (getIn(song, wb.barPath) as Bar).id!;
    if (!meterOf.has(id)) meterOf.set(id, barUnits(wb.timeSignature));
  }

  // Patterns: laid out to the first bar that uses them; a bar in another meter gets its own copy.
  const patternTotal = new Map<string, number>();
  for (const sec of song.sections)
    for (const bar of sec.bars)
      for (const t of trackList) {
        const pid = prefs.get(`${bar.id}/${t.id}`);
        if (pid && !patternTotal.has(pid) && patterns.get(pid)?.kind === t.kind) patternTotal.set(pid, meterOf.get(bar.id!)!);
      }
  const patternOut: Record<string, Pattern> = {};
  for (const pid of [...patternTotal.keys()].sort(cmp)) {
    const kind = patterns.get(pid)!.kind as Track['kind'];
    const beats = layout(containers.get(`p:${pid}`), patternTotal.get(pid)!, kind);
    if (beats) patternOut[pid] = { kind, beats };
  }

  const patternContainers = new Map<string, Container>();
  for (const pid of patternTotal.keys()) {
    const c = containers.get(`p:${pid}`);
    if (c) patternContainers.set(pid, c);
  }
  const ctxBase = { tracks: trackList, patternOut, patternTotal, patternContainers };
  const sectionsOut = song.sections.map((sec) => ({
    ...sec,
    bars: sec.bars.map((bar): Bar => withTracks(bar, barTracks(bar.id!, meterOf.get(bar.id!)!, ctxBase, containers, prefs))),
  }));
  song = { ...song, sections: sectionsOut };
  if (Object.keys(patternOut).length) song = ordered({ ...song, patterns: patternOut }, SONG_FIELDS);
  song = cleanUp(song);
  const barPath = new Map<string, string>();
  song.sections.forEach((sec, i) => sec.bars.forEach((b, j) => barPath.set(b.id!, `/sections/${i}/bars/${j}`)));
  const written = writtenBars(song).map((wb) => ({ barPath: wb.barPath, timeSignature: wb.timeSignature }));
  return { song, ctx: { ...ctxBase, meterOf, barPath, written } };
}

// ── Beat layout ─────────────────────────────────────────────────────────────────────────────

interface El {
  start: number;
  beats: Beat[];
  /** A tuplet run (kept or dropped whole), or one plain beat (can be shortened). */
  run: boolean;
}

const len = (e: El) => e.beats.reduce((n, b) => n + beatUnits(b), 0);
const restsFor = (u: number): Beat[] | null => {
  if (u === 0) return [];
  const ds = restValuesFor(u);
  const out = ds.map((d): Beat => ({ d, rest: true }));
  return out.reduce((n, b) => n + beatUnits(b), 0) === u ? out : null;
};

/** Note values (with dots), longest first: for shortening a beat. */
const VALUES = DURATIONS.flatMap((d) => [0, 1, 2].map((dots) => ({ d, dots, u: beatUnits({ d, dots }) }))).sort((a, b) => b.u - a.u);

function beatOf(s: Slot, kind: Track['kind']): Beat | null {
  if (!s.beat) return null;
  const b = { ...(s.beat as unknown as Beat) };
  const names = [...s.notes.keys()].sort(cmp);
  if (kind === 'guitar' || kind === 'bass') {
    const notes: Note[] = [];
    for (const n of names.filter((n) => /^\d+$/.test(n)).sort((a, b) => Number(a) - Number(b))) {
      const v = s.notes.get(n);
      if (v && typeof v === 'object') notes.push(ordered({ ...(v as Obj), s: Number(n) } as unknown as Note, NOTE_FIELDS));
    }
    if (notes.length) b.notes = notes;
  } else if (kind === 'drums') {
    const drums = names.filter((n) => isDrumPiece(n) && s.notes.get(n) === true);
    if (drums.length) b.drums = drums;
  } else {
    const pitches = names.filter((n) => /^[A-G][#b]?-?\d$/.test(n) && s.notes.get(n) === true);
    if (pitches.length) b.pitches = pitches;
  }
  if (!b.notes && !b.drums && !b.pitches) b.rest = true;
  return ordered(b, BEAT_FIELDS);
}

const sameRatio = (a: Beat, b: Beat) => !!a.tuplet && !!b.tuplet && a.tuplet[0] === b.tuplet[0] && a.tuplet[1] === b.tuplet[1];

/** A run is complete when it fills whole groups of its smallest value (the validator's E011 rule). */
function complete(beats: Beat[]): boolean {
  const t = beats[0]!.tuplet!;
  const smallest = Math.max(...beats.map((b) => b.d));
  const span = beatUnits({ d: smallest }) * t[1]!;
  return beats.reduce((n, b) => n + beatUnits(b), 0) % span === 0;
}

/**
 * Lay out one bar's beats (start unit → beat) to exactly `total` units. Returns null when there
 * is nothing to lay out.
 */
export function layout(c: Container | undefined, total: number, kind: Track['kind']): Beat[] | null {
  if (!c || !c.size) return null;
  const starts = [...c.keys()].filter((u) => u < total).sort((a, b) => a - b);
  const els: El[] = [];
  for (const u of starts) {
    const b = beatOf(c.get(u)!, kind);
    if (!b) continue;
    const last = els[els.length - 1];
    if (b.tuplet && last?.run && sameRatio(last.beats[0]!, b) && last.start + len(last) === u) last.beats.push(b);
    else els.push({ start: u, beats: [b], run: !!b.tuplet });
  }
  if (!els.length) return null;
  let list = els.filter((e) => !e.run || complete(e.beats));

  for (let guard = 0; guard < 10_000; guard++) {
    let changed = false;
    // A beat that runs into the next one (or past the barline) is shortened; a run is dropped.
    for (let i = 0; i < list.length; i++) {
      const e = list[i]!;
      const limit = i + 1 < list.length ? list[i + 1]!.start : total;
      if (e.start + len(e) <= limit) continue;
      const space = limit - e.start;
      const fit = e.run ? undefined : VALUES.find((v) => v.u <= space && restsFor(space - v.u) !== null);
      if (fit) {
        const { dots: _d, ...b } = e.beats[0]!;
        list[i] = { ...e, beats: [ordered(fit.dots ? { ...b, d: fit.d, dots: fit.dots } : { ...b, d: fit.d }, BEAT_FIELDS)] };
      } else list = list.filter((_, j) => j !== i);
      changed = true;
      break;
    }
    if (changed) continue;
    // Gaps must be fillable with plain rests; if one isn't, the beat after it goes.
    let at = 0;
    for (let i = 0; i <= list.length; i++) {
      const next = i < list.length ? list[i]!.start : total;
      if (restsFor(next - at) === null) {
        list = list.filter((_, j) => j !== (i < list.length ? i : list.length - 1));
        changed = true;
        break;
      }
      if (i < list.length) at = next + len(list[i]!);
    }
    if (!changed) break;
  }

  const out: Beat[] = [];
  let at = 0;
  for (const e of list) {
    out.push(...restsFor(e.start - at)!);
    out.push(...e.beats);
    at = e.start + len(e);
  }
  out.push(...(restsFor(total - at) ?? []));
  return out;
}

// ── Validator-driven clean-up ───────────────────────────────────────────────────────────────

const RHYTHM = new Set(['d', 'dots', 'tuplet', 'rest', 'notes', 'drums', 'pitches']);

const errorsOf = (song: Song): Diagnostic[] => validateSnapshot(song).diagnostics.filter((d) => d.severity === 'error');

/** Remove what the validator still rejects, smallest thing first. */
export const cleanUp = (song: Song): Song => cleanUpWith(song, errorsOf);

/**
 * `cleanUp` for a song that was valid before only `paths` (bar paths) changed: validates just
 * those bars with the bars written next to them, as a small song.
 */
function cleanUpBars(song: Song, ctx: FlatContext, paths: string[]): Song {
  const want = new Set(paths);
  const idx = new Set<number>();
  // Errors count in a changed bar and the bar after it (a tie into it); the bar before is only
  // context, and its own errors there would come from the bar before it, which isn't included.
  const judged = new Set<number>();
  ctx.written.forEach((w, i) => {
    if (!want.has(w.barPath)) return;
    for (const j of [i - 1, i, i + 1]) if (j >= 0 && j < ctx.written.length) idx.add(j);
    judged.add(i).add(i + 1);
  });
  const sorted = [...idx].sort((a, b) => a - b);
  const groups: number[][] = [];
  for (const i of sorted) {
    const g = groups[groups.length - 1];
    if (g && g[g.length - 1] === i - 1 && g.length < 64) g.push(i);
    else groups.push([i]);
  }
  if (groups.length > 48) return cleanUp(song);
  const check = (s: Song): Diagnostic[] => {
    const sections: Section[] = groups.map((g, n) => ({
      id: `m${n}`,
      name: 'M',
      bars: g.map((i, j) => {
        const { id: _id, ...bar } = getIn(s, ctx.written[i]!.barPath) as Bar;
        return j === 0 ? { ...bar, timeSignature: [...ctx.written[i]!.timeSignature] as Bar['timeSignature'] } : bar;
      }),
    }));
    const { arrangement: _a, ...rest } = s;
    const out: Diagnostic[] = [];
    for (const d of errorsOf({ ...rest, sections } as Song)) {
      const m = /^\/sections\/(\d+)\/bars\/(\d+)(.*)$/.exec(d.path);
      if (!m) {
        out.push(d);
        continue;
      }
      const i = groups[Number(m[1])]![Number(m[2])]!;
      if (judged.has(i)) out.push({ ...d, path: ctx.written[i]!.barPath + m[3] });
    }
    return out;
  };
  return cleanUpWith(song, check);
}

function cleanUpWith(song: Song, check: (s: Song) => Diagnostic[]): Song {
  for (let round = 0; round < 64; round++) {
    const errors = check(song);
    if (!errors.length) return song;
    const touched = new Set<string>();
    let fixed = false;
    // Deepest paths first, so removing an array item doesn't shift another fix in the same beat.
    for (const d of [...errors].sort((a, b) => cmp(b.path, a.path))) {
      const m = /^(.*\/beats\/\d+)(\/.*)?$/.exec(d.path);
      if (m) {
        const beatPath = m[1]!;
        if (touched.has(beatPath)) continue;
        touched.add(beatPath);
        const next = fixBeat(song, beatPath, m[2] ?? '');
        if (next !== song) {
          song = next;
          fixed = true;
        }
        continue;
      }
      const t = /^(\/sections\/\d+\/bars\/\d+\/tracks\/[^/]+)/.exec(d.path);
      if (t && !touched.has(t[1]!)) {
        touched.add(t[1]!);
        song = dropEntry(song, t[1]!);
        fixed = true;
      }
    }
    if (!fixed) return song;
  }
  return song;
}

function dropEntry(song: Song, entryPath: string): Song {
  const i = entryPath.lastIndexOf('/tracks/');
  const barPath = entryPath.slice(0, i);
  const tid = entryPath.slice(i + 8);
  return updateIn(song, barPath, (old) => {
    const { tracks, ...bar } = old as Bar;
    const { [tid]: _gone, ...restTracks } = tracks ?? {};
    return Object.keys(restTracks).length ? { ...bar, tracks: restTracks } : bar;
  });
}

const asRest = (b: Beat): Beat => ordered({ d: b.d, dots: b.dots, tuplet: b.tuplet, rest: true } as Beat, BEAT_FIELDS);

function fixBeat(song: Song, beatPath: string, sub: string): Song {
  const beat = getIn(song, beatPath) as Beat | undefined;
  if (!beat) return song;
  const note = /^\/notes\/(\d+)(?:\/([^/]+))?/.exec(sub);
  if (note && beat.notes) {
    const i = Number(note[1]);
    const field = note[2];
    let notes: Note[];
    if (field && field !== 's' && field !== 'f') {
      const { [field as keyof Note]: _x, ...n } = beat.notes[i]!;
      notes = beat.notes.map((x, j) => (j === i ? (n as Note) : x));
    } else notes = beat.notes.filter((_, j) => j !== i);
    return updateIn(song, beatPath, () => (notes.length ? { ...beat, notes } : asRest(beat)));
  }
  const field = /^\/([^/]+)/.exec(sub)?.[1];
  if (field && !RHYTHM.has(field)) {
    return updateIn(song, beatPath, () => {
      const { [field as keyof Beat]: _x, ...b } = beat;
      return b;
    });
  }
  if (!beat.rest) return updateIn(song, beatPath, () => asRest(beat));
  // A rest that is still wrong (rhythm): the whole track's bar goes.
  const entry = /^(\/sections\/\d+\/bars\/\d+\/tracks\/[^/]+)/.exec(beatPath)?.[1];
  return entry ? dropEntry(song, entry) : song;
}
