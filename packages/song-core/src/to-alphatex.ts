// Song JSON → alphaTex. The only module that knows alphaTex syntax (pinned: alphaTab 1.9.0).
//
// Output layout: score metadata, then one block per track with one line per bar. Master-bar
// metadata (time signature, tempo, section, repeats) is written on the first track's bars.
// Metadata arguments are always parenthesized: without parentheses alphaTab reads a following
// bare identifier (a drum name such as `kick`) as one more argument.
// The arrangement is written out in full; section repeats become repeat signs.

import { BEND_AMOUNTS, DEFAULT_INSTRUMENT, DRUM_PIECES, INSTRUMENTS, TECHNIQUES } from './constants.ts';
import { expand, type ExpandedBar, type ExpandedBeat, type BeatSource } from './expand.ts';
import type { Bend, Note, Song, Track, Whammy } from './schema.ts';
import { restValuesFor } from './timing.ts';
import { parsePitch, pitchName } from './tuning.ts';

export interface SourceMapBar {
  sectionId: string;
  /** 0-based arrangement index. */
  occurrence: number;
  /** 0-based bar within the section. */
  sectionBar: number;
  barPath: string;
}

export interface SourceMapLine {
  trackId: string | null;
  /** 0-based written bar index, or null for header lines. */
  bar: number | null;
}

export interface SourceMap {
  /** Written bar index → section location. */
  bars: SourceMapBar[];
  /** trackId → written bar → alphaTex beat index → authored beat (null for generated rests). */
  beats: Record<string, (BeatSource | null)[][]>;
  /** 1-based line number → what that line holds. Index 0 is unused. */
  lines: SourceMapLine[];
}

export interface AlphaTexResult {
  tex: string;
  sourceMap: SourceMap;
}

/**
 * Convert a validated song. Behaviour on invalid input is undefined: run `validate` first.
 * `bars`: the song's written bars, when the caller has them already (`writtenBars` in edit/locate.ts).
 */
export function toAlphaTex(song: Song, bars: ExpandedBar[] = expand(song, { unrollRepeats: false }).bars): AlphaTexResult {
  const lines: string[] = [];
  const lineMap: SourceMapLine[] = [{ trackId: null, bar: null }];
  const push = (text: string, trackId: string | null = null, bar: number | null = null) => {
    lines.push(text);
    lineMap.push({ trackId, bar });
  };

  push(`\\title ${str(song.meta.title)}`);
  if (song.meta.artist) push(`\\artist ${str(song.meta.artist)}`);
  push(`\\tempo ${song.tempo}`);

  const sourceBeats: SourceMap['beats'] = {};
  song.tracks.forEach((track, ti) => {
    push('');
    push(`\\track ${str(track.name)} { volume ${volume(track)} balance ${balance(track)} }`, track.id);
    for (const line of trackHeader(track)) push(line, track.id);
    const perBar: (BeatSource | null)[][] = [];
    for (const bar of bars) {
      const parts: string[] = [];
      if (ti === 0) {
        if (bar.timeSignatureChanged) parts.push(`\\ts (${bar.timeSignature[0]} ${bar.timeSignature[1]})`);
        if (bar.tempoChange !== undefined && !(bar.index === 0 && bar.tempoChange === song.tempo))
          parts.push(`\\tempo (${bar.tempoChange})`);
        if (bar.sectionStart) parts.push(`\\section (${str(bar.sectionName)})`);
        if (bar.repeatStart) parts.push('\\ro');
        if (bar.repeatEnd) parts.push(`\\rc (${bar.repeatEnd})`);
      }
      const content = bar.tracks[track.id];
      const srcs: (BeatSource | null)[] = [];
      if (!content) {
        // The marker of a bar where the first track is silent goes on its rest.
        const marker = ti === 0 ? bar.marker : undefined;
        restValuesFor(bar.units).forEach((d, k) => {
          parts.push(`r.${d}` + (marker && k === 0 ? `{txt ${str(marker)}}` : ''));
          srcs.push(null);
        });
      } else {
        content.beats.forEach((b, k) => {
          // A bar marker shows as text above the first beat of the first track.
          const text = ti === 0 && k === 0 && bar.marker ? bar.marker : undefined;
          parts.push(beat(b, track, text));
          srcs.push(b.src);
        });
      }
      perBar.push(srcs);
      push(parts.join(' ') + ' |', track.id, bar.index);
    }
    sourceBeats[track.id] = perBar;
  });

  return {
    tex: lines.join('\n') + '\n',
    sourceMap: {
      bars: bars.map((b) => ({ sectionId: b.sectionId, occurrence: b.occurrence, sectionBar: b.sectionBar, barPath: b.barPath })),
      beats: sourceBeats,
      lines: lineMap,
    },
  };
}

function trackHeader(track: Track): string[] {
  if (track.kind === 'drums') {
    return ['\\instrument percussion', ...Object.entries(DRUM_PIECES).map(([name, n]) => `\\articulation ${name} ${n}`)];
  }
  const out = [track.kind === 'keys' ? '\\staff {score}' : '\\staff {tabs}'];
  out.push(`\\instrument ${INSTRUMENTS[track.instrument ?? DEFAULT_INSTRUMENT[track.kind]]}`);
  if (track.tuning) out.push(`\\tuning (${track.tuning.map((p) => pitchName(parsePitch(p)!)).join(' ')})`);
  if (track.capo) out.push(`\\capo ${track.capo}`);
  return out;
}

/** alphaTab track volume and balance are 0–16; balance 8 is centre. */
const volume = (t: Track): number => Math.round((t.volume ?? 0.8) * 16);
const balance = (t: Track): number => Math.round(8 + (t.pan ?? 0) * 8);

function beat(b: ExpandedBeat, track: Track, text?: string): string {
  const props: string[] = [];
  if (b.dots === 1) props.push('d');
  if (b.dots === 2) props.push('dd');
  if (b.tuplet) props.push(`tu (${b.tuplet[0]} ${b.tuplet[1]})`);
  if (b.chord) props.push(`ch ${str(b.chord)}`);
  if (b.pick === 'down') props.push('sd');
  if (b.pick === 'up') props.push('su');
  if (b.tremolo) props.push(`tp ${b.tremolo}`);
  if (b.whammy) props.push(`tbe (${curve(whammyPoints(b.whammy))})`);
  if (b.dynamic) props.push(`dy ${b.dynamic}`);
  const txt = [text, b.text].filter(Boolean).join(' · ');
  if (txt) props.push(`txt ${str(txt)}`);
  const suffix = `.${b.d}` + (props.length ? `{${props.join(' ')}}` : '');

  let notes: string[];
  if (b.rest) notes = ['r'];
  else if (track.kind === 'drums') notes = (b.drums ?? []).map((d) => (b.accent ? `${d}{ac}` : d));
  else if (track.kind === 'keys') notes = (b.pitches ?? []).map((p) => pitchName(parsePitch(p)!));
  else notes = (b.notes ?? []).map(note);
  return (notes.length === 1 ? notes[0] : `(${notes.join(' ')})`) + suffix;
}

function note(n: Note): string {
  const fx = (n.tech ?? []).map((t) => TECHNIQUES[t]!);
  if (n.bend) fx.push(`be (${curve(bendPoints(n.bend))})`);
  const fret = n.tie ? '-' : n.f === 'x' ? 'x' : String(n.f);
  return `${fret}.${n.s}` + (fx.length ? `{${fx.join(' ')}}` : '');
}

/** alphaTex doesn't read exponents ("1e-7"), so point numbers are written with three decimals at most. */
const curve = (values: number[]): string => values.map((v) => Math.round(v * 1000) / 1000).join(' ');

/** Flattened [offset, value, offset, value, …] in alphaTab's bend model (offset 0–60, quarter-tones). */
function bendPoints(b: Bend): number[] {
  switch (b.type) {
    case 'custom':
      return keepPoints(b.points).flat();
    case 'bendRelease': {
      const a = BEND_AMOUNTS[b.amount];
      return [0, 0, 20, a, 40, a, 60, 0];
    }
    case 'prebend': {
      const a = BEND_AMOUNTS[b.amount];
      return [0, a, 60, a];
    }
    default:
      return [0, 0, 60, BEND_AMOUNTS[b.type]];
  }
}

/**
 * alphaTab 1.9.0 (Note.finish / Beat.finish) classifies a custom bend or whammy of 3 or 4 points
 * as a preset and drops its middle points, so [[0,0],[30,4],[60,4]] plays as one glide over the
 * whole note. It never touches 5 or more points, so a curve that isn't a straight line gets its
 * last point repeated up to 5. The repeats are zero-length and play nothing.
 */
function keepPoints(points: [number, number][]): [number, number][] {
  if (points.length < 3 || points.length > 4) return points;
  const [o0, v0] = points[0]!;
  const [o1, v1] = points.at(-1)!;
  const straight = points.every(([o, v]) => o1 === o0 || Math.abs(v - (v0 + ((v1 - v0) * (o - o0)) / (o1 - o0))) < 1e-9);
  if (straight) return points;
  return [...points, ...Array<[number, number]>(5 - points.length).fill(points.at(-1)!)];
}

function whammyPoints(w: Whammy): number[] {
  switch (w.type) {
    case 'custom':
      return keepPoints(w.points).flat();
    case 'dive':
      return [0, 0, 60, w.amount];
    case 'dip':
      return [0, 0, 30, w.amount, 60, 0];
  }
}

/** alphaTex string literal. */
const str = (s: string): string =>
  `"${s
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/[\r\n]+/g, ' ')
    // alphaTex ends at a NUL: one in a pasted text would keep the whole song from opening.
    .replaceAll('\0', '')}"`;
