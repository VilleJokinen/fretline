// One key for a whole song, for a list of songs. Apart from key.ts, which the app loads at its start.

import { expand } from '../expand.ts';
import type { Song } from '../schema.ts';
import { beatUnits } from '../timing.ts';
import { parsePitch } from '../tuning.ts';
import { emptyHistogram, estimateKey, keyName, MODES, noteWeight, type Histogram } from './key.ts';
import { isPitched } from './pitches.ts';

/**
 * The whole song's histogram, the same as `histograms(song).song`, read straight from the authored
 * beats. A song list asks for every song's key, and this takes a tenth of the time.
 */
export function songHistogram(song: Song): Histogram {
  const h = emptyHistogram();
  let lastStart = -1;
  let lastLow = 0;
  const tracks = song.tracks.filter(isPitched).map((t) => ({ id: t.id, open: (t.tuning ?? []).map(parsePitch), capo: t.capo ?? 0, t }));
  for (const bar of expand(song, { unrollRepeats: false, beats: false }).bars) {
    const content = song.sections[bar.sectionIndex]!.bars[bar.sectionBar]!.tracks ?? {};
    let downbeat = Infinity;
    for (const { id, open, capo, t } of tracks) {
      const entry = Object.hasOwn(content, id) ? content[id] : undefined;
      const pattern = entry?.pattern;
      const beats = !pattern
        ? entry?.beats
        : !entry.beats && Object.hasOwn(song.patterns ?? {}, pattern)
          ? song.patterns![pattern]!.beats
          : undefined;
      let at = 0;
      for (const b of beats ?? []) {
        const units = beatUnits(b);
        const times = b.times ?? 1;
        const w = noteWeight(units) * times;
        let low = Infinity;
        const add = (midi: number) => {
          h.pcs[midi % 12]! += w;
          h.total += w;
          if (midi < low) low = midi;
        };
        if (!b.rest && t.kind === 'keys')
          for (const p of b.pitches ?? []) {
            const midi = parsePitch(p);
            if (midi !== null) add(midi);
          }
        else if (!b.rest)
          for (const n of b.notes ?? []) {
            const string = open[n.s - 1];
            if (typeof n.f === 'number' && string !== undefined && string !== null) add(string + capo + n.f);
          }
        if (low < Infinity) {
          if (at === 0) downbeat = Math.min(downbeat, low);
          const start = bar.startUnits + at + units * (times - 1);
          if (start > lastStart || (start === lastStart && low < lastLow)) [lastStart, lastLow] = [start, low];
        }
        at += units * times;
      }
    }
    if (downbeat < Infinity) {
      h.bass[downbeat % 12]! += 1;
      h.first ??= downbeat % 12;
    }
  }
  if (lastStart >= 0) h.last = lastLow % 12;
  return h;
}

/** From here up the finder's `confidence` counts as sure. */
const SURE = 0.9;
/** Fewer bars than this are an excerpt or an exercise: too little to know the key of. */
const MIN_BARS = 8;
/** Share of the bars whose lowest first note must be the tonic. */
const HOME = 0.5;
/** A scale note counts as played from this share of all notes up, not when it only passes by. */
const HEARD = 0.01;
/** Notes outside the scale may be this share of all notes. */
const OUTSIDE = 0.05;

/**
 * The key a histogram gives when there is no real doubt, as "Am" or "D", else null. The finder's
 * confidence alone isn't enough: music that rests on another chord for a while can score full marks for
 * that chord's key. Keys a fifth apart share six of their seven notes, so all seven must be heard, and a
 * minor key shares all of them with its relative major, so the bass must be at home. Sure means all of this:
 * - the confidence is at least 0.9 (the runner-up and the relative key are far behind);
 * - at least 8 bars have a note on their first beat;
 * - the lowest note at the start and at the end is the key's tonic, and so is that of half the bars;
 * - all seven notes of the scale are played, and next to nothing else.
 *
 * Most songs get no key this way, which is meant: a wrong one is worse (summary.test.ts tries it on
 * every cut of the tunes in harmony-corpus.ts and of the demo songs). Only major or minor is claimed, never a mode.
 */
export function sureKey(h: Histogram): string | null {
  const k = estimateKey(h);
  if (!k || k.confidence < SURE) return null;
  const { tonic } = k.key;
  const bars = h.bass.reduce((n, x) => n + x, 0);
  if (h.first !== tonic || h.last !== tonic || bars < MIN_BARS || h.bass[tonic]! < HOME * bars) return null;
  const mode = MODES[k.key.mode][2] === 4 ? 'major' : 'minor';
  const scale = MODES[mode].map((i) => h.pcs[(tonic + i) % 12]! / h.total);
  if (Math.min(...scale) < HEARD || 1 - scale.reduce((n, x) => n + x, 0) > OUTSIDE) return null;
  return keyName({ tonic, mode });
}
