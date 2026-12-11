import { describe, expect, test } from 'bun:test';
import {
  buildDraft,
  cleanNotes,
  PRESETS,
  takeLevels,
  attackDb,
  decayDb,
  guideShift,
  validate,
  type CleanOptions,
  type LeveledNote,
} from '../src/index.ts';

const OFF: CleanOptions = {
  minAmpRel: 0,
  gateDb: Infinity,
  floorDb: -Infinity,
  maxDecayDb: Infinity,
  harmonicRatio: 0,
  harmonicLenRatio: 1,
  retriggerOnset: 0,
  maxPolyphony: 0,
};

const n = (startMs: number, midi: number, amp = 0.7, len = 400, extra: Partial<LeveledNote> = {}): LeveledNote => ({
  startMs,
  endMs: startMs + len,
  midi,
  amp,
  onset: 0.9,
  ...extra,
});

describe('cleanNotes', () => {
  test("drops delay echoes at the take's echo time, keeps loud played repeats", () => {
    const notes: LeveledNote[] = [];
    const pitches = [52, 55, 57, 59, 62, 64];
    pitches.forEach((m, i) => {
      const t = i * 900;
      notes.push(n(t, m, 0.8, 150, { levelDb: -10 }));
      notes.push(n(t + 300, m, 0.8, 150, { levelDb: -16 })); // first echo
      notes.push(n(t + 600, m, 0.7, 150, { levelDb: -22 })); // second echo
    });
    // A played repeat at the echo time but as loud as the first note, and one 3 s later.
    notes.push(n(6000, 52, 0.8, 150, { levelDb: -10 }), n(6301, 52, 0.8, 150, { levelDb: -10 }));
    const r = cleanNotes(notes, { ...OFF, echoDropDb: 4 });
    expect(r.removed.echo).toBe(12);
    expect(r.notes).toHaveLength(8);
    // No steady echo time: quieter repeats at scattered gaps stay.
    const scattered = [
      n(0, 52, 0.8, 150, { levelDb: -10 }),
      n(310, 52, 0.8, 150, { levelDb: -16 }),
      n(1000, 55, 0.8, 150, { levelDb: -10 }),
      n(1450, 55, 0.8, 150, { levelDb: -16 }),
    ];
    expect(cleanNotes(scattered, { ...OFF, echoDropDb: 4 }).removed.echo).toBe(0);
  });

  test('drops overtone ghosts above a stronger note, keeps a played octave', () => {
    const notes = [n(0, 45), n(0, 57, 0.3, 120), n(0, 64, 0.25, 100), n(1000, 45), n(1000, 57, 0.65)];
    const r = cleanNotes(notes, { ...OFF, harmonicRatio: 0.75 });
    expect(r.notes.map((x) => `${x.startMs}:${x.midi}`)).toEqual(['0:45', '1000:45', '1000:57']);
    expect(r.removed.harmonic).toBe(2);
  });

  test('a fifth above (a power chord) is never treated as an overtone', () => {
    const r = cleanNotes([n(0, 40), n(0, 47, 0.2)], { ...OFF, harmonicRatio: 0.9 });
    expect(r.notes).toHaveLength(2);
  });

  test('merges a ringing note picked up again by another string’s attack', () => {
    // 52 rings from 0 to 400; at 400 another string is struck and the model restarts 52 weakly.
    const notes = [n(0, 52), n(400, 55), n(400, 52, 0.5, 300, { onset: 0.55 })];
    const r = cleanNotes(notes, { ...OFF, retriggerOnset: 0.8 });
    expect(r.notes.map((x) => x.midi)).toEqual([52, 55]);
    expect(r.notes[0]!.endMs).toBe(700);
    expect(r.removed.retrigger).toBe(1);
  });

  test('keeps a repeated note picked on its own, even with a weak onset', () => {
    const notes = [n(0, 45, 0.7, 200), n(200, 45, 0.7, 200, { onset: 0.6 })];
    expect(cleanNotes(notes, { ...OFF, retriggerOnset: 0.8 }).notes).toHaveLength(2);
  });

  test('level gates: far below the playing, near the noise floor, or dying at once', () => {
    const notes = [
      n(0, 50, 0.7, 400, { levelDb: -20, decayDb: 5 }),
      n(500, 52, 0.7, 400, { levelDb: -55, decayDb: 5 }),
      n(900, 53, 0.7, 400, { levelDb: -44, decayDb: 5 }),
      n(1300, 55, 0.7, 400, { levelDb: -22, decayDb: 30 }),
    ];
    const r = cleanNotes(notes, { ...OFF, gateDb: 30, floorDb: 6, maxDecayDb: 18 }, { loudDb: -20, floorDb: -48 });
    expect(r.notes.map((x) => x.midi)).toEqual([50]);
    expect(r.removed).toMatchObject({ gate: 1, floor: 1, decay: 1 });
  });

  test('a take with no quiet moments has no noise floor to gate against', () => {
    const notes = [n(0, 50, 0.7, 400, { levelDb: -12, decayDb: 2 }), n(500, 52, 0.7, 400, { levelDb: -14, decayDb: 2 })];
    const r = cleanNotes(notes, { ...OFF, floorDb: 6 }, { loudDb: -11, floorDb: -15 });
    expect(r.notes).toHaveLength(2);
  });

  test('weak activations go relative to the take, not absolutely', () => {
    const notes = [...Array.from({ length: 10 }, (_, i) => n(i * 500, 50 + i, 0.3)), n(6000, 40, 0.1)];
    const r = cleanNotes(notes, { ...OFF, minAmpRel: 0.5 });
    expect(r.notes).toHaveLength(10);
  });

  test('caps the notes starting together, loudest kept', () => {
    const notes = [40, 45, 50, 55, 59, 64, 67].map((m, i) => n(i * 5, m, m === 67 ? 0.2 : 0.7));
    const r = cleanNotes(notes, { ...OFF, maxPolyphony: 6 });
    expect(r.notes.map((x) => x.midi)).toEqual([40, 45, 50, 55, 59, 64]);
  });

  test('presets get stricter from Loose to Strict', () => {
    expect(PRESETS.strict.decode.onsetThreshold!).toBeGreaterThan(PRESETS.normal.decode.onsetThreshold!);
    expect(PRESETS.normal.decode.onsetThreshold!).toBeGreaterThanOrEqual(PRESETS.loose.decode.onsetThreshold!);
    expect(PRESETS.strict.clean.harmonicRatio).toBeGreaterThan(PRESETS.loose.clean.harmonicRatio);
  });
});

describe('takeLevels', () => {
  test('finds the noise floor, the playing level and a note’s attack and decay', () => {
    const rate = 48000;
    const x = new Float32Array(rate * 2);
    for (let i = 0; i < x.length; i++) x[i] = 0.001 * Math.sin(i * 0.37);
    // A plucked tone at 1 s, decaying slowly; a click at 0.5 s that dies at once.
    for (let i = 0; i < rate; i++) x[rate + i]! += 0.3 * Math.exp(-i / rate) * Math.sin((2 * Math.PI * 110 * i) / rate);
    for (let i = 0; i < 200; i++) x[rate / 2 + i]! += 0.3 * Math.sin(i);
    const L = takeLevels(x, rate);
    expect(L.floorDb).toBeLessThan(-55);
    expect(L.loudDb).toBeGreaterThan(-15);
    expect(attackDb(L, 1000)).toBeGreaterThan(-15);
    expect(decayDb(L, 1000)).toBeLessThan(3);
    expect(decayDb(L, 500)).toBeGreaterThan(30);
  });
});

describe('capo', () => {
  test('frets are written from the capo and the track keeps it', () => {
    // Capo 2 in standard tuning: sounding F#2 (42) is the low string's capo "open".
    const r = buildDraft(
      [
        { startTick: 0, endTick: 960, midi: 42 },
        { startTick: 960, endTick: 1920, midi: 44 },
      ],
      [{ tick: 0, timeSignature: [4, 4], tempo: 120 }],
      { title: 'Capo', kind: 'guitar', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'], capo: 2 },
    );
    expect(r.song.tracks[0]!.capo).toBe(2);
    const notes = r.song.sections[0]!.bars[0]!.tracks!['gtr']!.beats!.flatMap((b) => b.notes ?? []);
    expect(notes.map((x) => [x.s, x.f])).toEqual([
      [6, 0],
      [6, 2],
    ]);
    expect(validate(r.song).ok).toBe(true);
  });
});

describe('fingering with the tab as a guide', () => {
  test('a note goes on the tab’s string when it can', async () => {
    const { assignFingering } = await import('../src/index.ts');
    const tuning = [64, 59, 55, 50, 45, 40];
    // E3 (52): blind it sits low (string 4 fret 2); the tab has it on string 5 fret 7.
    expect(assignFingering([{ ms: 0, notes: [{ midi: 52 }] }], tuning)[0]![0]).toMatchObject({ s: 4, f: 2 });
    expect(assignFingering([{ ms: 0, notes: [{ midi: 52, s: 5 }] }], tuning)[0]![0]).toMatchObject({ s: 5, f: 7 });
  });
});

describe('guideShift', () => {
  const tab = Array.from({ length: 24 }, (_, i) => ({ ms: i * 250, midi: [52, 55, 57, 59, 62, 64][i % 6]! }));
  const play = (shift: number, extra: { startMs: number; midi: number }[] = []) => [
    ...tab.map((t, i) => ({ startMs: t.ms + ((i * 7) % 21) - 10, midi: t.midi + shift })),
    ...extra,
  ];

  test('finds a take played a whole step down, or with a capo', () => {
    expect(guideShift(play(-2), tab)).toMatchObject({ shift: -2, matched: 24, total: 24 });
    expect(guideShift(play(3), tab)?.shift).toBe(3);
  });

  test('says nothing when the take matches the tab as tuned, or is too short to tell', () => {
    // Overtones and wrong notes a 4th up don't make a shift.
    expect(
      guideShift(
        play(
          0,
          tab.slice(0, 10).map((t) => ({ startMs: t.ms, midi: t.midi + 5 })),
        ),
        tab,
      ),
    ).toBeNull();
    expect(guideShift(play(-1).slice(0, 5), tab)).toBeNull();
    expect(guideShift([], tab)).toBeNull();
  });
});
