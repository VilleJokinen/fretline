// The score an edit updates must be the score a full parse makes (src/player/scoreBuilder.ts).
import { describe, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import * as alphaTab from '@coderline/alphatab';
import {
  addSection,
  addTrack,
  beatsAt,
  cycleBend,
  deleteBar,
  deleteBeat,
  deleteNote,
  duplicateBar,
  EditError,
  insertBar,
  insertRest,
  makeRest,
  moveSection,
  removeSection,
  removeTrack,
  renameSection,
  setBarMarker,
  setBarTempo,
  setBeatProps,
  setDuration,
  setFret,
  setSectionRepeat,
  setSongInfo,
  setTimeSignature,
  setTrackProps,
  setTuplet,
  TECHNIQUES,
  toAlphaTex,
  toggleDrum,
  togglePitch,
  toggleTechnique,
  toggleTie,
  transpose,
  validate,
  writtenBars,
  type Caret,
  type Song,
} from '@fretline/song-core';
import { generateLongSong } from '../../../packages/fixtures/scripts/generate-long.ts';
import { loadFixtures } from '../../../packages/song-core/test/helpers.ts';
import { CHECKED_ALPHATAB, onlyTracks, ScoreBuilder, sendOnlyDrawn } from '../src/player/scoreBuilder.ts';

type Score = alphaTab.model.Score;
const settings = new alphaTab.Settings();

function parse(tex: string): Score {
  const importer = new alphaTab.importer.AlphaTexImporter();
  importer.initFromString(tex, settings);
  return importer.readScore();
}

const { Bar, Voice, Beat, Note } = alphaTab.model;
const hasId = (o: object) => o instanceof Bar || o instanceof Voice || o instanceof Beat || o instanceof Note;

/**
 * Where two object graphs differ, or null. Every object reachable from one, private fields included, must stand for exactly
 * one of the other, so a link to a note of an old score shows up as well. Only ids may differ.
 */
function difference(a: unknown, b: unknown): string | null {
  const there = new Map<object, object>();
  const back = new Map<object, object>();
  const todo: [unknown, unknown, () => string][] = [[a, b, () => 'score']];
  while (todo.length) {
    const [x, y, at] = todo.pop()!;
    if (typeof x !== 'object' || x === null || typeof y !== 'object' || y === null) {
      if (!Object.is(x, y) && typeof x !== 'function') return `${at()}: ${String(x)} / ${String(y)}`;
      continue;
    }
    const seen = there.get(x);
    if (seen || back.has(y)) {
      if (seen !== y || back.get(y) !== x) return `${at()}: linked to another object`;
      continue;
    }
    there.set(x, y);
    back.set(y, x);
    if (Object.getPrototypeOf(x) !== Object.getPrototypeOf(y)) return `${at()}: another class`;
    if (x instanceof Map || x instanceof Set) {
      const [p, q] = [[...x.entries()], [...(y as typeof x).entries()]];
      if (p.length !== q.length) return `${at()}: ${p.length} / ${q.length} entries`;
      p.forEach(([k, v], i) => todo.push([k, q[i]![0], () => `${at()} key ${i}`], [v, q[i]![1], () => `${at()}[${String(k)}]`]));
      continue;
    }
    const [p, q] = [Object.keys(x), Object.keys(y)];
    if (p.length !== q.length) return `${at()}: ${p.join()} / ${q.join()}`;
    for (const k of p) {
      if (k === 'id' && hasId(x)) continue;
      if (!(k in y)) return `${at()}.${k}: missing`;
      todo.push([(x as Record<string, unknown>)[k], (y as Record<string, unknown>)[k], () => `${at()}.${k}`]);
    }
  }
  return null;
}

/** As the render worker gets it. */
const sent = (score: Score) => alphaTab.model.JsonConverter.jsObjectToScore(alphaTab.model.JsonConverter.scoreToJsObject(score), settings);

function duplicateId(score: Score): string | null {
  const seen = { bar: new Set<number>(), voice: new Set<number>(), beat: new Set<number>(), note: new Set<number>() };
  const dup = (kind: keyof typeof seen, id: number) => seen[kind].size === seen[kind].add(id).size;
  for (const t of score.tracks)
    for (const s of t.staves)
      for (const b of s.bars) {
        if (dup('bar', b.id)) return `bar ${b.id}`;
        for (const v of b.voices) {
          if (dup('voice', v.id)) return `voice ${v.id}`;
          for (const e of v.beats) {
            if (dup('beat', e.id)) return `beat ${e.id}`;
            for (const n of e.notes) if (dup('note', n.id)) return `note ${n.id}`;
          }
        }
      }
  return null;
}

function random(seed: number) {
  return (n: number) => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
}

type Edit = (s: Song, c: Caret, r: (n: number) => number) => Song;
const of = <T>(r: (n: number) => number, xs: readonly T[]): T => xs[r(xs.length)]!;
const LINKS = ['h', 'sl', 'ss', 'lr', 'pm', 'v'].filter((t) => t in TECHNIQUES);
const NOTES: Edit[] = [
  (s, c, r) => setFret(s, c, r(20)).song,
  (s, c, r) => setFret(s, c, r(20)).song,
  (s, c, r) => setFret(s, { ...c, beat: 0 }, r(20)).song,
  (s, c) => setFret(s, c, 'x').song,
  (s, c) => toggleTie(s, c).song,
  (s, c) => toggleTie(s, { ...c, beat: 0 }).song,
  (s, c, r) => toggleTechnique(s, c, of(r, LINKS)).song,
  (s, c, r) => toggleTechnique(s, c, of(r, Object.keys(TECHNIQUES))).song,
  (s, c) => cycleBend(s, c).song,
  (s, c) => deleteNote(s, c).song,
  (s, c) => makeRest(s, c).song,
  (s, c, r) => transpose(s, c, null, r(2) ? 1 : -2).song,
  (s, c, r) =>
    setBeatProps(
      s,
      c,
      of(r, [
        { chord: 'A5' },
        { chord: undefined },
        { dynamic: 'ff' },
        { dynamic: undefined },
        { pick: 'up' },
        { text: 'a "b" |' },
        { tremolo: 16 },
        { whammy: { type: 'dip', amount: -4 } },
      ] as Parameters<typeof setBeatProps>[2][]),
    ).song,
  (s, c, r) => setDuration(s, c, of(r, [1, 2, 4, 8, 16, 32]), r(2)).song,
  (s, c, r) => insertRest(s, c, of(r, [4, 8, 16])).song,
  (s, c) => deleteBeat(s, c).song,
  (s, c, r) => setTuplet(s, c, of(r, [[3, 2], [5, 4], null] as const) as [number, number] | null).song,
];
const DRUMS: Edit[] = [(s, c) => toggleDrum(s, c).song, (s, c) => makeRest(s, c).song, ...NOTES.slice(-4)];
const KEYS: Edit[] = [(s, c, r) => togglePitch(s, { ...c, string: 30 + r(30) }).song, (s, c) => makeRest(s, c).song, ...NOTES.slice(-4)];
const STRUCTURE: Edit[] = [
  (s, c, r) => insertBar(s, c, r(2) ? 'before' : 'after').song,
  (s, c) => duplicateBar(s, c).song,
  (s, c) => deleteBar(s, c).song,
  (s, c, r) => setBarTempo(s, c, r(3) ? 60 + r(100) + 0.5 : null).song,
  (s, c, r) => setBarMarker(s, c, r(2) ? 'Solo' : null).song,
  (s, c, r) => setTimeSignature(s, c, of(r, [[3, 4], [7, 8], [4, 4], null] as const) as [number, 4] | null).song,
  (s, c, r) => addSection(s, c, 'New \\ "one"', 1 + r(3)).song,
  (s, c) => renameSection(s, c, 'Renamed (x)').song,
  (s, c, r) => setSectionRepeat(s, c, r(2) ? 2 : null).song,
  (s, c, r) => moveSection(s, c, r(2) ? 1 : -1).song,
  (s, c) => removeSection(s, c).song,
  (s, c, r) => setSongInfo(s, c, { title: `Title ${r(5)}` }).song,
  (s, c, r) => setTrackProps(s, c.trackId, { name: `Name ${r(5)}`, capo: undefined }).song,
  (s, _c, r) => addTrack(s, of(r, ['guitar', 'bass', 'drums', 'keys'] as const) as never).song,
  (s, c) => removeTrack(s, c.trackId).song,
];

function editOnce(s: Song, r: (n: number) => number): Song {
  const track = of(r, s.tracks);
  const bars = writtenBars(s);
  const bar = r(bars.length);
  const caret: Caret = {
    trackId: track.id,
    bar,
    beat: r(beatsAt(s, bars, track.id, bar).beats.length),
    string: 1 + r(track.tuning?.length ?? 4),
  };
  const edits = r(5) === 0 ? STRUCTURE : track.kind === 'drums' ? DRUMS : track.kind === 'keys' ? KEYS : NOTES;
  try {
    return of(r, edits)(s, caret, r);
  } catch (e) {
    if (e instanceof EditError) return s;
    throw e;
  }
}

/** Two sections of the long song (all four kinds of track), plus a track in ties and slides across every bar line. */
function band(): Song {
  const s = generateLongSong() as { tracks: unknown[]; sections: { repeat?: number; bars: { tracks: Record<string, unknown> }[] }[] };
  s.sections = s.sections.slice(0, 2);
  s.sections[0]!.repeat = undefined;
  for (const x of s.sections) {
    x.bars = x.bars.slice(0, 7);
    for (const b of x.bars)
      b.tracks.gtr1 = {
        beats: [
          { d: 2, notes: [{ s: 1, f: 5, tech: ['h'] }] },
          { d: 2, notes: [{ s: 1, f: 7, tech: ['lr'] }] },
        ],
      };
  }
  const song = validate(JSON.parse(JSON.stringify(s))).song;
  if (!song) throw new Error('the test song is not valid');
  return song;
}

describe('an updated score is the score a full parse makes', () => {
  const songs: [string, Song, number][] = [
    ['band', band(), 250],
    ...loadFixtures('valid').map((f): [string, Song, number] => [f.name, validate(f.json).song!, 60]),
  ];
  for (const [name, start, edits] of songs)
    test(
      name,
      () => {
        const r = random(name.length * 7919 + 1);
        const builder = new ScoreBuilder();
        const first = toAlphaTex(start).tex;
        builder.seed(first, parse(first), settings);
        let song = start;
        const history = [song];
        let updated = 0;
        for (let i = 0; i < edits; i++) {
          // A key of one's own; now and then undo, or a few edits at once, as bandmates' edits arrive.
          if (r(8) === 0) song = of(r, history.slice(-6));
          else for (let k = r(4) === 0 ? 4 : 1; k > 0; k--) song = editOnce(song, r);
          history.push(song);
          const tex = toAlphaTex(song).tex;
          const fresh = parse(tex);
          const shown = [r(fresh.tracks.length)];
          const score = builder.build(tex, settings, r(4) ? shown : undefined);
          if (builder.parsed < score.tracks.length) updated++;
          // What is drawn first, then the whole score; now and then the next edit comes before that.
          expect(difference(sent(onlyTracks(score, shown)), sent(onlyTracks(fresh, shown)))).toBeNull();
          if (r(4) === 0) continue;
          builder.fill(1);
          builder.fill();
          expect(difference(score, fresh)).toBeNull();
          expect(duplicateId(score)).toBeNull();
          if (i % 5 === 0) expect(difference(sent(score), sent(fresh))).toBeNull();
          // The mixer changes the sound of the score that plays; the next one starts from the song's again.
          score.tracks[r(score.tracks.length)]!.playbackInfo.program = 99;
        }
        if (start.tracks.length > 1) expect(updated).toBeGreaterThan(edits / 4);
        // CPU-bound (250 edits, each parsed twice): 2.8 s alone, 5.2 s beside the other files under
        // `bun test --parallel`. The timeout only has to catch a hang.
      },
      30_000,
    );
});

describe('ScoreBuilder', () => {
  const song = band();
  const tex = toAlphaTex(song).tex;
  const at: Caret = { trackId: 'gtr2', bar: 3, beat: 2, string: 1 };

  test('parses only the track a note changed, and keeps the ids of what stayed', () => {
    const builder = new ScoreBuilder();
    const before = parse(tex);
    builder.seed(tex, before, settings);
    const old = alphaTab.model.JsonConverter.scoreToJson(before);
    const after = builder.build(toAlphaTex(setFret(song, at, 19).song).tex, settings);
    expect(builder.parsed).toBe(1);
    expect(after).not.toBe(before);
    after.tracks.forEach((t, i) => expect(t === before.tracks[i]).toBe(i !== 1));
    const beat = (s: Score) => s.tracks[1]!.staves[0]!.bars[3]!.voices[0]!.beats[2]!;
    expect(beat(after)).not.toBe(beat(before));
    expect(beat(after).id).toBe(beat(before).id);
    expect(beat(after).notes[0]!.fret).toBe(19);
    // The worker may still be drawing the score before: its own notes haven't changed.
    expect(beat(before).notes[0]!.fret).not.toBe(19);
    expect(alphaTab.model.JsonConverter.scoreToJson(before) === old).toBe(true);
  });

  test('parses the whole song when the head or a track’s setup change', () => {
    for (const next of [setSongInfo(song, at, { title: 'Other' }).song, setTrackProps(song, 'gtr2', { capo: 2 }).song]) {
      const builder = new ScoreBuilder();
      builder.seed(tex, parse(tex), settings);
      builder.build(toAlphaTex(next).tex, settings);
      expect(builder.parsed).toBe(song.tracks.length);
    }
  });

  test('a new bar parses the shown track at once and the others when asked', () => {
    const builder = new ScoreBuilder();
    builder.seed(tex, parse(tex), settings);
    const score = builder.build(toAlphaTex(insertBar(song, at).song).tex, settings, [1]);
    expect(builder.parsed).toBe(1);
    expect(builder.missing).toBe(song.tracks.length - 1);
    expect(builder.fill(1)).toBe(false);
    expect(builder.fill()).toBe(true);
    expect(score.tracks.every((t) => t.staves[0]!.bars.length === score.masterBars.length)).toBe(true);
  });

  test('reads alphaTex it did not write', () => {
    const builder = new ScoreBuilder();
    builder.seed('3.3.4 4.3.4', parse('3.3.4 4.3.4'), settings);
    expect(builder.build('3.3.4 5.3.4', settings).tracks[0]!.staves[0]!.bars[0]!.voices[0]!.beats[1]!.notes[0]!.fret).toBe(5);
  });
});

describe('onlyTracks', () => {
  const score = parse(toAlphaTex(band()).tex);

  /** What alphaTab draws: every partial's SVG. It draws its own name with random path splits, so chance is fixed. */
  function draw(s: Score, tracks: number[], layout: alphaTab.LayoutMode): string[] {
    const set = new alphaTab.Settings();
    set.core.engine = 'svg';
    set.core.enableLazyLoading = false;
    set.display.layoutMode = layout;
    const renderer = new alphaTab.rendering.ScoreRenderer(set);
    renderer.width = 1000;
    const out: string[] = [];
    renderer.partialRenderFinished.on((e) => out.push(`${e.x} ${e.y} ${e.width} ${e.height} ${String(e.renderResult)}`));
    renderer.error.on((e) => {
      throw e;
    });
    const chance = Math.random;
    const r = random(1);
    Math.random = () => r(1000) / 1000;
    try {
      renderer.renderScore(s, tracks);
    } finally {
      Math.random = chance;
    }
    return out;
  }

  test('draws the same', () => {
    for (const layout of [alphaTab.LayoutMode.Page, alphaTab.LayoutMode.Horizontal])
      for (const tracks of [[1], [0], [7], [2, 5]]) {
        const full = draw(sent(score), tracks, layout);
        expect(full.join('').length).toBeGreaterThan(10_000);
        expect(draw(sent(onlyTracks(score, tracks)), tracks, layout)).toEqual(full);
      }
  });

  test('keeps the drawn tracks themselves, and a score with a pickup bar whole', () => {
    const light = onlyTracks(score, [1]);
    expect(light.tracks).toHaveLength(score.tracks.length);
    expect(light.tracks[1]).toBe(score.tracks[1]!);
    expect(light.tracks[0]!.staves[0]!.bars).toHaveLength(0);
    expect(score.tracks[0]!.staves[0]!.bars.length).toBeGreaterThan(0);
    const pickup = parse('\\ac 3.3.4 | 3.3.4 4.3.4 5.3.4 6.3.4 \\track "b" 3.3.4 | 3.3.1');
    expect(onlyTracks(pickup, [0])).toBe(pickup);
  });
});

describe('when alphaTab is not as expected', () => {
  const song = band();
  const tex = toAlphaTex(song).tex;
  const next = toAlphaTex(setFret(song, { trackId: 'gtr2', bar: 3, beat: 2, string: 1 }, 19).song).tex;

  test('the installed alphaTab is the one scoreBuilder.ts was checked against', () => {
    // It failed? alphaTab was updated. scoreBuilder.ts relies on how its model and renderer work, not on its public API:
    // tracks share nothing but the bars, chord ids end in the track's index, and the renderer sends the worker the score
    // renderScore is given and draws only the listed tracks. The tests above cover all of it with the new version. Look at its
    // changes to the model, the alphaTex importer and the renderer too, try a long song in Edit mode, then set CHECKED_ALPHATAB.
    const main = new URL(import.meta.resolve('@coderline/alphatab'));
    const { version } = JSON.parse(readFileSync(new URL('../package.json', main), 'utf8')) as { version: string };
    expect(version).toBe(CHECKED_ALPHATAB);
  });

  /** Edits a note while `readScore` first goes through `change`; the result must be the full parse. */
  function broken(change: (score: Score) => Score) {
    const builder = new ScoreBuilder();
    builder.seed(tex, parse(tex), settings);
    const fresh = parse(next);
    const { readScore } = alphaTab.importer.AlphaTexImporter.prototype;
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    let first = true;
    const read = spyOn(alphaTab.importer.AlphaTexImporter.prototype, 'readScore').mockImplementation(function (
      this: alphaTab.importer.AlphaTexImporter,
    ) {
      const score = readScore.call(this);
      if (!first) return score;
      first = false;
      return change(score);
    });
    try {
      const score = builder.build(next, settings, [1]);
      expect(builder.missing).toBe(0);
      expect(difference(score, fresh)).toBeNull();
    } finally {
      read.mockRestore();
      warn.mockRestore();
    }
  }

  test('a track that can’t be parsed alone: the whole song is', () =>
    broken(() => {
      throw new Error('no');
    }));
  test('a track with a bar too few: the whole song is parsed', () =>
    broken((score) => {
      score.tracks[0]!.staves[0]!.bars.pop();
      return score;
    }));
  test('a model without what the builder reads: the whole song is parsed', () =>
    broken((score) => {
      score.tracks[0]!.staves[0]!.bars[0]!.voices = undefined!;
      return score;
    }));

  test('a renderer without renderScore is left alone, and tracks out of place are sent whole', () => {
    const none = {} as alphaTab.rendering.IScoreRenderer;
    sendOnlyDrawn(none);
    expect(none).toEqual({} as typeof none);

    const got: (Score | null)[] = [];
    const renderer = { renderScore: (s: Score | null) => void got.push(s) } as unknown as alphaTab.rendering.IScoreRenderer;
    sendOnlyDrawn(renderer);
    const score = parse(tex);
    renderer.renderScore(score, [1]);
    expect(got.at(-1)!.tracks[0]!.staves[0]!.bars).toHaveLength(0);
    renderer.renderScore(score, [99]);
    expect(got.at(-1)).toBe(score);
    renderer.renderScore(score, null);
    expect(got.at(-1)).toBe(score);
    score.tracks[1]!.index = 4;
    renderer.renderScore(score, [1]);
    expect(got.at(-1)).toBe(score);
    renderer.renderScore(null, null);
    expect(got.at(-1)).toBeNull();
  });
});
