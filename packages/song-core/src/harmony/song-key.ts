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

/**
 * The key a histogram gives when there is no real doubt, as "Am" or "D", else null. Sure means the
 * confidence is at least 0.9 (the runner-up and the relative key are far behind, and there are enough
 * notes) and the music both starts and ends on the key's tonic. The confidence alone isn't enough: a
 * piece that rests on another chord can score full marks for that chord's key (harmony-corpus.test.ts).
 * Only major or minor is claimed: which mode (Dorian, harmonic minor) hangs on a few notes.
 */
export function sureKey(h: Histogram): string | null {
  const k = estimateKey(h);
  if (!k || k.confidence < SURE || h.first !== k.key.tonic || h.last !== k.key.tonic) return null;
  return keyName({ tonic: k.key.tonic, mode: MODES[k.key.mode][2] === 4 ? 'major' : 'minor' });
}
