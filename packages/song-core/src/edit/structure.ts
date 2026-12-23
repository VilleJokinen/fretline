// Structure edits: insert, delete and duplicate bars, and a bar's tempo, time signature and
// marker. Bars are edited in their section, so a section that is written more than once in the
// arrangement changes everywhere it appears. Every bar stays exactly full: when a bar's meter
// changes, its authored beats are cut at the new barline or padded with rests.

import type { ExpandedBar } from '../expand.ts';
import type { Bar, Beat, Section, Song } from '../schema.ts';
import { TIME_SIGNATURE_DENOMINATORS, barUnits, beatUnits, type TimeSignature } from '../timing.ts';
import { validateSnapshot } from '../validate.ts';
import { clampCaret, writtenBars } from './locate.ts';
import { explode, fitToBar, repair, sounding } from './rhythm.ts';
import { getIn, setIn, updateIn } from './tree.ts';
import { EditError, type Caret, type EditResult } from './types.ts';
import { PRODUCT_NAME } from '../product.ts';

export interface StructureResult extends EditResult {
  /** Beats with notes that were removed (a deleted bar, or beats cut off by a shorter meter). */
  dropped: number;
}

/** The most bars a section can hold (SectionSchema). */
export const MAX_SECTION_BARS = 64;

interface At {
  wb: ExpandedBar;
  section: Section;
  barsPath: string;
}

function at(song: Song, caret: Caret): At {
  const wb = writtenBars(song)[caret.bar];
  if (!wb) throw new EditError(`Bar ${caret.bar + 1} doesn't exist.`);
  return { wb, section: song.sections[wb.sectionIndex]!, barsPath: `/sections/${wb.sectionIndex}/bars` };
}

const sumUnits = (beats: Beat[]) => beats.reduce((n, b) => n + beatUnits(b), 0);

/** Beats that sound in an authored bar (patterns counted where the bar uses them). */
function soundingIn(song: Song, bar: Bar): number {
  let n = 0;
  for (const entry of Object.values(bar.tracks ?? {})) {
    const beats = entry.beats ?? (entry.pattern ? song.patterns?.[entry.pattern]?.beats : undefined) ?? [];
    n += explode(beats).filter(sounding).length;
  }
  return n;
}

/**
 * Make every authored bar exactly as long as its meter (in its first written place). A bar that
 * uses a pattern of the wrong length gets its own copy of the pattern's beats first.
 */
function refit(song: Song): { song: Song; dropped: number } {
  let dropped = 0;
  const seen = new Set<string>();
  for (const wb of writtenBars(song)) {
    if (seen.has(wb.barPath)) continue;
    seen.add(wb.barPath);
    const total = barUnits(wb.timeSignature);
    const bar = getIn(song, wb.barPath) as Bar;
    for (const [trackId, entry] of Object.entries(bar.tracks ?? {})) {
      const beats = entry.beats ?? (entry.pattern ? song.patterns?.[entry.pattern]?.beats : undefined);
      if (!beats) continue;
      const flat = explode(beats);
      if (sumUnits(flat) === total) continue;
      const f = fitToBar(flat, total);
      dropped += f.dropped;
      song = setIn(song, `${wb.barPath}/tracks/${trackId}`, { beats: f.beats });
    }
  }
  return { song, dropped };
}

/**
 * Keep every section in one meter wherever it plays. A section's first bar usually inherits the
 * meter of the bar before it, so moving sections around (or changing a meter earlier on) could
 * make the same bars play in two meters. Where a section's first bar would inherit another
 * meter, it gets its time signature explicitly: the meter it had in `before` (for a copy, its
 * source's, via `alias`), else the meter of its first place in `after`.
 */
export function pinMeters(before: Song | null, after: Song, alias: Record<string, string> = {}): Song {
  const meter = new Map<string, TimeSignature>();
  if (before)
    for (const b of writtenBars(before)) if (b.sectionBar === 0 && !meter.has(b.sectionId)) meter.set(b.sectionId, b.timeSignature);
  for (const [copy, source] of Object.entries(alias)) if (meter.has(source)) meter.set(copy, meter.get(source)!);
  for (const b of writtenBars(after)) if (b.sectionBar === 0 && !meter.has(b.sectionId)) meter.set(b.sectionId, b.timeSignature);
  for (let guard = 0; guard <= after.sections.length; guard++) {
    const wrong = writtenBars(after).find((b) => {
      const m = meter.get(b.sectionId);
      return b.sectionBar === 0 && m && (m[0] !== b.timeSignature[0] || m[1] !== b.timeSignature[1]);
    });
    if (!wrong) return after;
    const first = after.sections[wrong.sectionIndex]!.bars[0]!;
    if (first.timeSignature) return after; // explicit already: the validator decides
    after = setIn(after, `/sections/${wrong.sectionIndex}/bars/0`, { timeSignature: [...meter.get(wrong.sectionId)!], ...first });
  }
  return after;
}

/** Repair ties, refuse a result the validator rejects, and put the caret on a beat that exists. */
function finish(song: Song, caret: Caret, dropped: number): StructureResult {
  song = repair(pinMeters(null, song));
  const err = validateSnapshot(song).diagnostics.find((d) => d.severity === 'error');
  if (err) throw new EditError(`That would break the song: ${err.message}`);
  return { song, caret: clampCaret(song, { ...caret, beat: Math.max(0, caret.beat) }), firstChangedBar: 0, dropped };
}

const withBars = (song: Song, a: At, fn: (bars: Bar[]) => void): Song =>
  updateIn(song, a.barsPath, (old) => {
    const bars = [...(old as Bar[])];
    fn(bars);
    return bars;
  });

const full = (a: At) => {
  if (a.section.bars.length >= MAX_SECTION_BARS)
    throw new EditError(`“${a.section.name}” already has ${MAX_SECTION_BARS} bars, the most a section can hold.`);
};

/** Insert an empty bar (every track rests) before or after the caret's bar; the caret moves to it. */
export function insertBar(song: Song, caret: Caret, where: 'before' | 'after' = 'after'): StructureResult {
  const a = at(song, caret);
  full(a);
  const cur = a.section.bars[a.wb.sectionBar]!;
  const fresh: Bar = {};
  // Inserted before a meter change, the new bar takes the new meter too.
  if (where === 'before' && cur.timeSignature) fresh.timeSignature = cur.timeSignature;
  const index = a.wb.sectionBar + (where === 'after' ? 1 : 0);
  const out = withBars(song, a, (bars) => bars.splice(index, 0, fresh));
  return finish(out, { ...caret, bar: caret.bar + (where === 'after' ? 1 : 0), beat: 0 }, 0);
}

/** Copy the caret's bar (without its marker) right after it; the caret moves to the copy. */
export function duplicateBar(song: Song, caret: Caret): StructureResult {
  const a = at(song, caret);
  full(a);
  // Tempo and meter carry on into the next bar anyway, so the copy doesn't repeat them.
  // The copy is a new bar: it doesn't keep the original's stable id (docs/22).
  const { id: _id, marker: _m, tempo: _t, timeSignature: _ts, ...copy } = structuredClone(a.section.bars[a.wb.sectionBar]!);
  const out = withBars(song, a, (bars) => bars.splice(a.wb.sectionBar + 1, 0, copy));
  return finish(out, { ...caret, bar: caret.bar + 1 }, 0);
}

/**
 * Delete the caret's bar. A tempo or meter change on it moves to the next bar, so the bars after
 * it keep their tempo and meter. A section's last bar can't go (delete the section instead).
 */
export function deleteBar(song: Song, caret: Caret): StructureResult {
  const a = at(song, caret);
  if (a.section.bars.length === 1) throw new EditError(`This is the only bar in “${a.section.name}”. Delete the section instead.`);
  const gone = a.section.bars[a.wb.sectionBar]!;
  const dropped = soundingIn(song, gone);
  let out = withBars(song, a, (bars) => {
    bars.splice(a.wb.sectionBar, 1);
    const next = bars[a.wb.sectionBar];
    if (!next) return;
    const carry: Bar = {};
    if (gone.tempo !== undefined && next.tempo === undefined) carry.tempo = gone.tempo;
    if (gone.timeSignature && !next.timeSignature) carry.timeSignature = gone.timeSignature;
    if (Object.keys(carry).length) bars[a.wb.sectionBar] = { ...carry, ...next };
  });
  const r = refit(out);
  out = r.song;
  // The caret stays in the section: on the bar that took the deleted one's place, or the one before it.
  const wasLast = a.wb.sectionBar === a.section.bars.length - 1;
  return finish(out, { ...caret, bar: wasLast ? caret.bar - 1 : caret.bar, beat: 0 }, dropped + r.dropped);
}

/** Set (or with null, remove) the tempo change on the caret's bar. */
export function setBarTempo(song: Song, caret: Caret, bpm: number | null): StructureResult {
  const a = at(song, caret);
  if (bpm !== null && (!Number.isFinite(bpm) || bpm < 20 || bpm > 400)) throw new EditError('Tempo must be 20–400 BPM.');
  const out = updateIn(song, `${a.barsPath}/${a.wb.sectionBar}`, (old) => {
    const { tempo: _t, ...bar } = old as Bar;
    return bpm === null ? bar : { ...bar, tempo: Math.round(bpm * 100) / 100 };
  });
  return finish(out, caret, 0);
}

/** Set (or with null or "", remove) the marker text on the caret's bar. */
export function setBarMarker(song: Song, caret: Caret, text: string | null): StructureResult {
  const a = at(song, caret);
  const t = text?.trim() ?? '';
  if (t.length > 120) throw new EditError('A marker can be at most 120 characters.');
  const out = updateIn(song, `${a.barsPath}/${a.wb.sectionBar}`, (old) => {
    const { marker: _m, ...bar } = old as Bar;
    return t ? { ...bar, marker: t } : bar;
  });
  return finish(out, caret, 0);
}

/**
 * Change the meter from the caret's bar on (until the next bar with its own time signature).
 * With null, the bar goes back to the meter before it. Bars whose length changes are cut at the
 * new barline or padded with rests; `dropped` counts the notes cut off.
 */
export function setTimeSignature(song: Song, caret: Caret, ts: TimeSignature | null): StructureResult {
  const a = at(song, caret);
  if (ts) {
    const [n, d] = ts;
    if (!Number.isInteger(n) || n < 1 || n > 32 || !(TIME_SIGNATURE_DENOMINATORS as readonly number[]).includes(d))
      throw new EditError(`${n}/${d} isn't a time signature ${PRODUCT_NAME} can write.`);
  }
  const prev = caret.bar > 0 ? writtenBars(song)[caret.bar - 1]!.timeSignature : song.timeSignature;
  const same = (x: TimeSignature, y: TimeSignature) => x[0] === y[0] && x[1] === y[1];
  // A meter equal to the one before is no change: store none.
  const value = ts && !same(ts, prev) ? ([ts[0], ts[1]] as TimeSignature) : null;
  let out = updateIn(song, `${a.barsPath}/${a.wb.sectionBar}`, (old) => {
    const { timeSignature: _ts, ...bar } = old as Bar;
    return value ? { timeSignature: value, ...bar } : bar;
  });
  const r = refit(out);
  out = r.song;
  return finish(out, { ...caret, beat: 0 }, r.dropped);
}

/** Check a time signature the way every meter edit does. */
function checkMeter(ts: TimeSignature): void {
  const [n, d] = ts;
  if (!Number.isInteger(n) || n < 1 || n > 32 || !(TIME_SIGNATURE_DENOMINATORS as readonly number[]).includes(d))
    throw new EditError(`${n}/${d} isn't a time signature ${PRODUCT_NAME} can write.`);
}

/** Set the song's starting tempo (bars with their own tempo keep it). */
export function setSongTempo(song: Song, caret: Caret, bpm: number): StructureResult {
  if (!Number.isFinite(bpm) || bpm < 20 || bpm > 400) throw new EditError('Tempo must be 20–400 BPM.');
  return finish({ ...song, tempo: Math.round(bpm * 100) / 100 }, caret, 0);
}

/**
 * Set the song's own time signature: the meter of every bar that doesn't write one itself.
 * Bars whose length changes are cut or padded with rests; `dropped` counts the notes cut off.
 */
export function setSongTimeSignature(song: Song, caret: Caret, ts: TimeSignature): StructureResult {
  checkMeter(ts);
  const r = refit({ ...song, timeSignature: [ts[0], ts[1]] as Song['timeSignature'] });
  return finish(r.song, { ...caret, beat: 0 }, r.dropped);
}

/** Title, artist and description: `undefined` leaves a field alone, "" removes artist or description. */
export interface SongInfo {
  title?: string;
  artist?: string;
  description?: string;
}

export function setSongInfo(song: Song, caret: Caret, info: SongInfo): StructureResult {
  const meta = { ...song.meta };
  if (info.title !== undefined) {
    const t = info.title.trim();
    if (!t) throw new EditError('A song needs a title.');
    if (t.length > 120) throw new EditError('A title can be at most 120 characters.');
    meta.title = t;
  }
  if (info.artist !== undefined) {
    const a = info.artist.trim();
    if (a.length > 120) throw new EditError('An artist can be at most 120 characters.');
    if (a) meta.artist = a;
    else delete meta.artist;
  }
  if (info.description !== undefined) {
    const d = info.description.trim();
    if (d.length > 2000) throw new EditError('A description can be at most 2000 characters.');
    if (d) meta.description = d;
    else delete meta.description;
  }
  return finish({ ...song, meta }, caret, 0);
}

// ── Sections and the arrangement ───────────────────────────────────────────

/** An id for a new section from its name, unique in the song ("Verse 2" → "verse-2", then "verse-2-b"). */
function sectionId(song: Song, name: string): string {
  const base =
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32) || 'section';
  const taken = new Set(song.sections.map((s) => s.id));
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

/** A section name not used yet: "Verse" → "Verse 2". */
function freshName(song: Song, name: string): string {
  const taken = new Set(song.sections.map((s) => s.name));
  const stem = name.replace(/ \d+$/, '').slice(0, 36);
  if (!taken.has(name)) return name;
  for (let i = 2; ; i++) if (!taken.has(`${stem} ${i}`)) return `${stem} ${i}`;
}

function checkName(name: string): string {
  const n = name.trim();
  if (!n) throw new EditError('A section needs a name.');
  if (n.length > 40) throw new EditError('A section name can be at most 40 characters.');
  return n;
}

/** The arrangement written out (sections in order when the song has none). */
const arrangement = (song: Song): string[] => [...(song.arrangement ?? song.sections.map((s) => s.id))];

/** Store an arrangement; one equal to the sections in order is left implicit. */
function withArrangement(song: Song, arr: string[]): Song {
  const { arrangement: _a, ...rest } = song;
  const implicit = arr.length === song.sections.length && arr.every((id, i) => song.sections[i]!.id === id);
  return implicit ? (rest as Song) : { ...rest, arrangement: arr };
}

/** The caret on the first bar of arrangement entry `occurrence`. */
function caretAtEntry(song: Song, caret: Caret, occurrence: number): Caret {
  const bars = writtenBars(song);
  const i = bars.findIndex((b) => b.occurrence === occurrence);
  return { ...caret, bar: i < 0 ? bars.length - 1 : i, beat: 0 };
}

function checkSections(song: Song) {
  if (song.sections.length >= 64) throw new EditError('The song already has 64 sections, the most it can hold.');
}

/**
 * Add a section of `bars` empty bars right after the caret's arrangement entry (and after its
 * section in the section list). The caret moves to it.
 */
export function addSection(song: Song, caret: Caret, name = 'Section', bars = 4): StructureResult {
  const { wb } = at(song, caret);
  checkSections(song);
  const n = Math.max(1, Math.min(MAX_SECTION_BARS, Math.round(bars)));
  const title = freshName(song, checkName(name));
  const section: Section = { id: sectionId(song, title), name: title, bars: Array.from({ length: n }, (): Bar => ({})) };
  const arr = arrangement(song);
  arr.splice(wb.occurrence + 1, 0, section.id);
  const sections = [...song.sections];
  sections.splice(wb.sectionIndex + 1, 0, section);
  const out = pinMeters(song, withArrangement({ ...song, sections }, arr));
  return finish(out, caretAtEntry(out, caret, wb.occurrence + 1), 0);
}

/** Rename the caret's section (its id stays, so loops and links to it keep working). */
export function renameSection(song: Song, caret: Caret, name: string): StructureResult {
  const { wb } = at(song, caret);
  const out = updateIn(song, `/sections/${wb.sectionIndex}/name`, () => checkName(name));
  return finish(out, caret, 0);
}

/** Play the caret's section `times` times in a row (repeat signs); 1 or null removes the repeat. */
export function setSectionRepeat(song: Song, caret: Caret, times: number | null): StructureResult {
  const { wb } = at(song, caret);
  if (times !== null && (!Number.isInteger(times) || times < 1 || times > 16)) throw new EditError('A section can repeat 1–16 times.');
  const out = updateIn(song, `/sections/${wb.sectionIndex}`, (old) => {
    const { repeat: _r, ...sec } = old as Section;
    return times && times > 1 ? { ...sec, repeat: times } : sec;
  });
  return finish(out, caret, 0);
}

/**
 * Copy the caret's section. `after` puts the copy in the arrangement right after this entry;
 * `unique` replaces this entry with the copy, so editing it no longer changes the other times
 * the section plays. The caret moves to the copy.
 */
export function duplicateSection(song: Song, caret: Caret, mode: 'after' | 'unique' = 'after'): StructureResult {
  const { wb, section } = at(song, caret);
  checkSections(song);
  const name = freshName(song, section.name);
  // Copied bars are new bars: they don't keep the originals' stable ids (docs/22).
  const bars = structuredClone(section.bars).map(({ id: _id, ...bar }) => bar);
  const copy: Section = { ...structuredClone(section), id: sectionId(song, name), name, bars };
  const arr = arrangement(song);
  const sections = [...song.sections];
  sections.splice(wb.sectionIndex + 1, 0, copy);
  let target = wb.occurrence;
  if (mode === 'unique') {
    if (!arr.some((id, i) => id === section.id && i !== wb.occurrence))
      throw new EditError(`“${section.name}” plays only here, so it's already unique.`);
    arr[wb.occurrence] = copy.id;
  } else {
    arr.splice(wb.occurrence + 1, 0, copy.id);
    target = wb.occurrence + 1;
  }
  const out = pinMeters(song, withArrangement({ ...song, sections }, arr), { [copy.id]: section.id });
  return finish(out, caretAtEntry(out, caret, target), 0);
}

/** Play the caret's section once more, right after this arrangement entry (the same bars, not a copy). */
export function playSectionAgain(song: Song, caret: Caret): StructureResult {
  const { wb, section } = at(song, caret);
  const arr = arrangement(song);
  arr.splice(wb.occurrence + 1, 0, section.id);
  const out = pinMeters(song, withArrangement(song, arr));
  return finish(out, caretAtEntry(out, caret, wb.occurrence + 1), 0);
}

/** Move the caret's arrangement entry one place earlier (-1) or later (+1). */
export function moveSection(song: Song, caret: Caret, dir: -1 | 1): StructureResult {
  const { wb } = at(song, caret);
  const arr = arrangement(song);
  const to = wb.occurrence + dir;
  if (to < 0 || to >= arr.length) throw new EditError(dir < 0 ? 'This is already the first section.' : 'This is already the last section.');
  [arr[wb.occurrence], arr[to]] = [arr[to]!, arr[wb.occurrence]!];
  let out: Song;
  if (!song.arrangement) {
    // No arrangement: the sections' own order is the song order, so reorder that.
    const sections = arr.map((id) => song.sections.find((s) => s.id === id)!);
    out = { ...song, sections };
  } else out = withArrangement(song, arr);
  const r = refit(pinMeters(song, out));
  return finish(r.song, caretAtEntry(r.song, caret, to), r.dropped);
}

/**
 * Take the caret's arrangement entry out of the song. When it was the section's only entry,
 * the section itself is deleted too. The song's last entry can't go.
 */
export function removeSection(song: Song, caret: Caret): StructureResult {
  const { wb, section } = at(song, caret);
  const arr = arrangement(song);
  if (arr.length === 1) throw new EditError('A song needs at least one section.');
  arr.splice(wb.occurrence, 1);
  let sections = song.sections;
  let dropped = 0;
  if (!arr.includes(section.id)) {
    sections = sections.filter((s) => s.id !== section.id);
    dropped = section.bars.reduce((n, b) => n + soundingIn(song, b), 0);
  }
  let out = pinMeters(song, withArrangement({ ...song, sections }, arr));
  const r = refit(out);
  out = r.song;
  return finish(out, caretAtEntry(out, caret, Math.min(wb.occurrence, arr.length - 1)), dropped + r.dropped);
}
