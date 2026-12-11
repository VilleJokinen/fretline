import { describe, expect, test } from 'bun:test';
import {
  assignFingering,
  fingerPassage,
  BP_BINS,
  BP_MIDI_OFFSET,
  buildDraft,
  decodeNotes,
  expand,
  frameMs,
  parsePitch,
  validate,
  type DraftBar,
  type DraftNote,
} from '../src/index.ts';

const STD = ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'];
const STD_MIDI = STD.map((p) => parsePitch(p)!);

describe('decodeNotes', () => {
  /** Activations with notes [startFrame, endFrame, midi]. */
  function act(frames: number, notes: [number, number, number][]) {
    const note = new Float32Array(frames * BP_BINS);
    const onset = new Float32Array(frames * BP_BINS);
    for (const [s, e, m] of notes) {
      const k = m - BP_MIDI_OFFSET;
      for (let t = s; t < e; t++) note[t * BP_BINS + k] = 0.8;
      onset[s * BP_BINS + k] = 0.9;
      if (s > 0) onset[(s - 1) * BP_BINS + k] = 0.3;
    }
    return { frames, note, onset };
  }

  test('finds notes with their pitches and times', () => {
    const out = decodeNotes(
      act(300, [
        [10, 40, 40],
        [40, 80, 45],
        [100, 140, 52],
        [100, 140, 47],
      ]),
    );
    expect(out.map((n) => n.midi)).toEqual([40, 45, 47, 52]);
    expect(out[0]!.startMs).toBeCloseTo(frameMs(10), 5);
    expect(out[1]!.startMs).toBeCloseTo(frameMs(40), 5);
    expect(out[0]!.amp).toBeCloseTo(0.8, 2);
  });

  test('drops notes shorter than the minimum and outside the range', () => {
    const out = decodeNotes(
      act(200, [
        [10, 13, 40],
        [50, 90, 30],
        [100, 140, 64],
      ]),
      { minMidi: 40, maxMidi: 86 },
    );
    expect(out.map((n) => n.midi)).toEqual([64]);
  });

  test('frame times account for the window overlap', () => {
    // Window 1's first kept frame is at the second window's hop, not 142 hops in.
    expect(frameMs(142)).toBeCloseTo(((43844 - 7680) / 22050) * 1000, 6);
    expect(frameMs(1)).toBeCloseTo((256 / 22050) * 1000, 6);
  });
});

describe('assignFingering', () => {
  test('keeps a riff in one position instead of jumping to open strings', () => {
    // A minor pentatonic box at the 5th fret: A2+5 = D3 … each note has an open-string alternative.
    const line = [45, 48, 50, 52, 55, 57].map((m, i) => ({ ms: i * 150, notes: [{ midi: m }] }));
    const out = assignFingering(line, STD_MIDI);
    const frets = out.map((g) => g[0]!.f);
    expect(Math.max(...frets) - Math.min(...frets.filter((f) => f > 0))).toBeLessThanOrEqual(3);
  });

  test('chords go on distinct strings within a stretch; unplayable notes drop', () => {
    const out = assignFingering(
      [
        { ms: 0, notes: [{ midi: 40 }, { midi: 47 }, { midi: 52 }] }, // E5 power chord + octave, open
        { ms: 500, notes: [{ midi: 43 }, { midi: 50 }, { midi: 55 }] }, // G5 at the 3rd fret
        { ms: 1000, notes: [{ midi: 30 }] }, // below the low E
      ],
      STD_MIDI,
    );
    for (const g of out.slice(0, 2)) {
      expect(new Set(g.map((n) => n.s)).size).toBe(g.length);
      const fretted = g.map((n) => n.f).filter((f) => f > 0);
      if (fretted.length) expect(Math.max(...fretted) - Math.min(...fretted)).toBeLessThanOrEqual(3);
      for (const n of g) expect(STD_MIDI[n.s - 1]! + n.f).toBe(n.midi);
    }
    expect(out[1]!.map((n) => `${n.s}:${n.f}`)).toContain('6:3');
    expect(out[2]).toEqual([]);
  });

  test('power chords stay on adjacent strings, not split around an open string', () => {
    // G5 = G2 D3 G3: 6/3 5/5 4/5, not 6/3 4/0 3/0.
    const out = assignFingering([{ ms: 0, notes: [{ midi: 43 }, { midi: 50 }, { midi: 55 }] }], STD_MIDI);
    expect(out[0]!.map((n) => `${n.s}/${n.f}`)).toEqual(['4/5', '5/5', '6/3']);
  });

  test('no stretch over five frets when another voicing exists', () => {
    const wide = { maxSpan: 5 };
    const out = assignFingering([{ ms: 0, notes: [{ midi: 41 }, { midi: 64 }] }], STD_MIDI, { weights: wide });
    const fretted = out[0]!.map((n) => n.f).filter((f) => f > 0);
    expect(Math.max(...fretted) - Math.min(...fretted)).toBeLessThanOrEqual(5);
  });

  test('a repeated riff gets the same fingering every time', () => {
    const riff = [50, 52, 55, 57, 55, 52];
    const groups = Array.from({ length: 4 }, (_, r) =>
      riff.map((m, i) => ({ ms: (r * riff.length + i) * 160, notes: [{ midi: m }] })),
    ).flat();
    // A high note between repeats pulls the hand up the neck for some of them.
    groups.splice(12, 0, { ms: 12 * 160 - 80, notes: [{ midi: 79 }] });
    const out = assignFingering(groups, STD_MIDI).map((g) => g.map((n) => `${n.s}/${n.f}`).join());
    const reps = [out.slice(0, 6), out.slice(6, 12), out.slice(13, 19), out.slice(19, 25)].map((x) => x.join(' '));
    expect(new Set(reps).size).toBe(1);
  });

  test('alternatives are other valid positions of the same notes, ranked by extra cost', () => {
    const res = fingerPassage([{ ms: 0, notes: [{ midi: 57 }] }], STD_MIDI, { alternatives: 3 });
    expect(res[0]!.notes).toHaveLength(1);
    const alts = res[0]!.alternatives;
    expect(alts.length).toBeGreaterThan(0);
    for (const a of alts) {
      expect(STD_MIDI[a.notes[0]!.s - 1]! + a.notes[0]!.f).toBe(57);
      expect(a.notes[0]!.s).not.toBe(res[0]!.notes[0]!.s);
    }
    expect(alts.map((a) => a.cost)).toEqual([...alts.map((a) => a.cost)].sort((x, y) => x - y));
  });
});

describe('buildDraft', () => {
  const bars4: DraftBar[] = Array.from({ length: 8 }, (_, i) => ({ tick: 1000 + i * 3840, timeSignature: [4, 4], tempo: 120 }));
  const at = (bar: number, sixteenth: number) => 1000 + bar * 3840 + sixteenth * 240;

  function check(song: unknown) {
    const v = validate(song);
    expect(v.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    return v;
  }

  test('quantizes slightly late and early 8ths in bar 3 onward, trims leading bars, validates', () => {
    const notes: DraftNote[] = [];
    for (let k = 0; k < 8; k++) {
      const jitter = [12, -25, 30, -8, 0, 20, -30, 15][k]!;
      notes.push({ startTick: at(2, k * 2) + jitter, endTick: at(2, k * 2) + 420, midi: 40 + (k % 3) * 2 });
    }
    const { song, written, firstBar } = buildDraft(notes, bars4, { title: 'T', kind: 'guitar', tuning: STD });
    check(song);
    expect(firstBar).toBe(2);
    expect(written).toBe(8);
    const beats = song.sections[0]!.bars[0]!.tracks!['gtr']!.beats!;
    expect(beats.every((b) => b.d === 8 && !b.rest)).toBe(true);
    expect(beats).toHaveLength(8);
  });

  test('long notes become ties, gaps become rests, chords stay together', () => {
    const notes: DraftNote[] = [
      { startTick: at(0, 0), endTick: at(0, 6), midi: 40 },
      { startTick: at(0, 0) + 10, endTick: at(0, 6), midi: 47 },
      { startTick: at(0, 10), endTick: at(0, 12), midi: 52 },
    ];
    const { song } = buildDraft(notes, bars4, { title: 'T', kind: 'guitar', tuning: STD });
    check(song);
    const beats = song.sections[0]!.bars[0]!.tracks!['gtr']!.beats!;
    // Dotted quarter chord, then rests to the 11th 16th, an 8th note, then rests.
    expect(beats[0]).toMatchObject({ d: 4, dots: 1 });
    expect(beats[0]!.notes).toHaveLength(2);
    expect(beats.some((b) => b.rest)).toBe(true);
    expect(beats.find((b) => b.notes?.length === 1 && !b.notes[0]!.tie)).toMatchObject({ d: 8 });
  });

  test('a swung beat becomes triplets, the rest stays straight', () => {
    const t = 1000 + 3840; // bar 1
    const notes: DraftNote[] = [
      { startTick: t, endTick: t + 300, midi: 45 },
      { startTick: t + 325, endTick: t + 620, midi: 47 },
      { startTick: t + 635, endTick: t + 950, midi: 48 },
      { startTick: t + 960, endTick: t + 2870, midi: 50 },
    ];
    const { song } = buildDraft(notes, bars4, { title: 'T', kind: 'guitar', tuning: STD });
    check(song);
    const beats = song.sections[0]!.bars[0]!.tracks!['gtr']!.beats!;
    expect(beats.slice(0, 3).every((b) => b.tuplet?.[0] === 3)).toBe(true);
    expect(beats[3]).toMatchObject({ d: 2 });
  });

  test('tempo and meter changes carry over; bass tunings work; expands', () => {
    const bars: DraftBar[] = [
      { tick: 0, timeSignature: [4, 4], tempo: 100 },
      { tick: 3840, timeSignature: [7, 8], tempo: 140 },
      { tick: 3840 + 3360, timeSignature: [4, 4], tempo: 140 },
    ];
    const notes: DraftNote[] = [];
    for (let k = 0; k < 7; k++) notes.push({ startTick: 3840 + k * 480, endTick: 3840 + k * 480 + 400, midi: 28 + k });
    notes.push({ startTick: 0, endTick: 960, midi: 28 });
    notes.push({ startTick: 3840 + 3360 + 1920, endTick: 3840 + 3360 + 3840, midi: 33 });
    const { song } = buildDraft(notes, bars, { title: 'B', kind: 'bass', tuning: ['G2', 'D2', 'A1', 'E1'] });
    check(song);
    expect(song.sections[0]!.bars[1]).toMatchObject({ tempo: 140, timeSignature: [7, 8] });
    expect(song.sections[0]!.bars[2]!.timeSignature).toEqual([4, 4]);
    expect(expand(song).bars).toHaveLength(3);
  });

  test('random input always validates', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    for (let run = 0; run < 30; run++) {
      const notes: DraftNote[] = Array.from({ length: 60 }, () => {
        const s = 1000 + rnd() * 8 * 3840;
        return { startTick: s, endTick: s + 50 + rnd() * 3000, midi: 30 + Math.floor(rnd() * 60), amp: rnd() };
      });
      const { song } = buildDraft(notes, bars4, { title: 'R', kind: 'guitar', tuning: STD });
      check(song);
    }
  });
});
