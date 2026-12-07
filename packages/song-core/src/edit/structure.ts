// Structure edits: insert, delete and duplicate bars, and a bar's tempo, time signature and
// marker. Bars are edited in their section, so a section that is written more than once in the
// arrangement changes everywhere it appears. Every bar stays exactly full: when a bar's meter
// changes, its authored beats are cut at the new barline or padded with rests.

import type { ExpandedBar } from '../expand.ts';
import type { Bar, Beat, Section, Song } from '../schema.ts';
import { TIME_SIGNATURE_DENOMINATORS, barUnits, beatUnits, type TimeSignature } from '../timing.ts';
import { validate } from '../validate.ts';
import { clampCaret, writtenBars } from './locate.ts';
import { explode, fitToBar, repair, sounding } from './rhythm.ts';
import { getIn, setIn, updateIn } from './tree.ts';
import { EditError, type Caret, type EditResult } from './types.ts';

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

/** Repair ties, refuse a result the validator rejects, and put the caret on a beat that exists. */
function finish(song: Song, caret: Caret, dropped: number): StructureResult {
  song = repair(song);
  const err = validate(song).diagnostics.find((d) => d.severity === 'error');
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
  const { marker: _m, tempo: _t, timeSignature: _ts, ...copy } = structuredClone(a.section.bars[a.wb.sectionBar]!);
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
      throw new EditError(`${n}/${d} isn't a time signature Fretline can write.`);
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
