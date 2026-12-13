// Key-detection corpus: public-domain / traditional melodies with simple accompaniment.
// Melody bars use the keys-track notation of harmony.test.ts ("E4/4", "C4+E4/2", "r/4").
// Pitches are written from memory; rhythms are simplified (no dotted values).

export interface CorpusTune {
  title: string;
  /** Ground-truth key, as parseKey reads it: "G", "Am", "D dorian", "E minor"... */
  key: string;
  timeSignature: [number, number];
  /** Melody bars (keys-track notation above). */
  melody: string[];
  /** Accompaniment bars, same count as melody: bass note + chord, e.g. "A2+E3+A3+C4/2 E2+B2+E3+G#3/2". */
  backing: string[];
}

// Chord voicings (bass + upper voices, bass E2..E3 range, top voice <= ~E4).
const C = 'C3+G3+C4+E4';
const F = 'F2+C3+F3+A3';
const G = 'G2+D3+G3+B3';
const D = 'D3+A3+D4+F#4';
const A = 'A2+E3+A3+C#4';
const E = 'E2+B2+E3+G#3';
const B = 'B2+F#3+B3+D#4';
const Am = 'A2+E3+A3+C4';
const Em = 'E2+B2+E3+G3';
const Dm = 'D3+A3+D4+F4';
const Bm = 'B2+F#3+B3+D4';
const Cm = 'C3+G3+C4+Eb4';
const G7 = 'G2+D3+F3+B3';

/** Whole-note bar (4/4). */
const w = (c: string) => `${c}/1`;
/** Two half-note chords (4/4). */
const h = (a: string, b: string) => `${a}/2 ${b}/2`;
/** 3/4 bar on one chord (half + quarter). */
const t = (c: string) => `${c}/2 ${c}/4`;
/** 3/4 bar, chord change on beat 3. */
const t2 = (a: string, b: string) => `${a}/2 ${b}/4`;
/** 3/8 bar on one chord. */
const e3 = (c: string) => `${c}/4 ${c}/8`;
const rest34 = 'r/2 r/4';

export const CORPUS: CorpusTune[] = [
  {
    title: 'Twinkle Twinkle Little Star',
    key: 'C',
    timeSignature: [4, 4],
    melody: [
      'C4/4 C4/4 G4/4 G4/4',
      'A4/4 A4/4 G4/2',
      'F4/4 F4/4 E4/4 E4/4',
      'D4/4 D4/4 C4/2',
      'G4/4 G4/4 F4/4 F4/4',
      'E4/4 E4/4 D4/2',
      'G4/4 G4/4 F4/4 F4/4',
      'E4/4 E4/4 D4/2',
      'C4/4 C4/4 G4/4 G4/4',
      'A4/4 A4/4 G4/2',
      'F4/4 F4/4 E4/4 E4/4',
      'D4/4 D4/4 C4/2',
    ],
    backing: [w(C), h(F, C), h(F, C), h(G, C), h(C, F), h(C, G), h(C, F), h(C, G), w(C), h(F, C), h(F, C), h(G, C)],
  },
  {
    title: 'Ode to Joy',
    key: 'D',
    timeSignature: [4, 4],
    melody: [
      'F#4/4 F#4/4 G4/4 A4/4',
      'A4/4 G4/4 F#4/4 E4/4',
      'D4/4 D4/4 E4/4 F#4/4',
      'F#4/4 E4/4 E4/2',
      'F#4/4 F#4/4 G4/4 A4/4',
      'A4/4 G4/4 F#4/4 E4/4',
      'D4/4 D4/4 E4/4 F#4/4',
      'E4/4 D4/4 D4/2',
      'E4/4 E4/4 F#4/4 D4/4',
      'E4/4 F#4/8 G4/8 F#4/4 D4/4',
      'E4/4 F#4/8 G4/8 F#4/4 E4/4',
      'D4/4 E4/4 A3/2',
      'F#4/4 F#4/4 G4/4 A4/4',
      'A4/4 G4/4 F#4/4 E4/4',
      'D4/4 D4/4 E4/4 F#4/4',
      'E4/4 D4/4 D4/2',
    ],
    backing: [w(D), w(A), h(D, A), h(D, A), w(D), w(A), h(D, A), h(A, D), h(A, D), h(A, D), w(A), h(D, A), w(D), w(A), h(D, A), h(A, D)],
  },
  {
    title: 'Jingle Bells (chorus)',
    key: 'G',
    timeSignature: [4, 4],
    melody: [
      'B4/4 B4/4 B4/2',
      'B4/4 B4/4 B4/2',
      'B4/4 D5/4 G4/4 A4/4',
      'B4/1',
      'C5/4 C5/4 C5/4 C5/4',
      'C5/4 B4/4 B4/4 B4/8 B4/8',
      'B4/4 A4/4 A4/4 B4/4',
      'A4/2 D5/2',
    ],
    backing: [w(G), w(G), h(G, D), w(G), w(C), h(C, G), h(G, D), w(D)],
  },
  {
    title: 'Frere Jacques',
    key: 'F',
    timeSignature: [4, 4],
    melody: [
      'F4/4 G4/4 A4/4 F4/4',
      'F4/4 G4/4 A4/4 F4/4',
      'A4/4 Bb4/4 C5/2',
      'A4/4 Bb4/4 C5/2',
      'C5/8 D5/8 C5/8 Bb4/8 A4/4 F4/4',
      'C5/8 D5/8 C5/8 Bb4/8 A4/4 F4/4',
      'F4/4 C4/4 F4/2',
      'F4/4 C4/4 F4/2',
    ],
    backing: [w(F), w(F), w(F), w(F), h(C, F), h(C, F), w(F), w(F)],
  },
  {
    title: 'London Bridge Is Falling Down',
    key: 'A',
    timeSignature: [4, 4],
    melody: [
      'E5/4 F#5/4 E5/4 D5/4',
      'C#5/4 D5/4 E5/2',
      'B4/4 C#5/4 D5/2',
      'C#5/4 D5/4 E5/2',
      'E5/4 F#5/4 E5/4 D5/4',
      'C#5/4 D5/4 E5/2',
      'B4/2 E5/2',
      'C#5/2 A4/2',
    ],
    backing: [w(A), w(A), w(E), w(A), w(A), w(A), w(E), w(A)],
  },
  {
    title: 'Amazing Grace',
    key: 'G',
    timeSignature: [3, 4],
    melody: ['r/2 D4/4', 'G4/2 B4/8 G4/8', 'B4/2 A4/4', 'G4/2 E4/4', 'D4/2 D4/4', 'G4/2 B4/8 G4/8', 'B4/2 D5/4', 'D5/2 B4/4', 'G4/2 r/4'],
    backing: [rest34, t(G), t(G), t(C), t(D), t(G), t(G), t(G), t(G)],
  },
  {
    title: 'Minuet in G (Anh. 114)',
    key: 'G',
    timeSignature: [3, 4],
    melody: [
      'D5/4 G4/8 A4/8 B4/8 C5/8',
      'D5/4 G4/4 G4/4',
      'E5/4 C5/8 D5/8 E5/8 F#5/8',
      'G5/4 G4/4 G4/4',
      'C5/4 D5/8 C5/8 B4/8 A4/8',
      'B4/4 C5/8 B4/8 A4/8 G4/8',
      'F#4/4 G4/8 A4/8 B4/8 G4/8',
      'A4/2 r/4',
    ],
    backing: [t(G), t(G), t2(C, D), t(G), t2(C, D), t(G), t(D), t(D)],
  },
  {
    title: 'Greensleeves',
    key: 'Am',
    timeSignature: [3, 4],
    melody: [
      'r/2 A4/4',
      'C5/2 D5/4',
      'E5/2 F5/8 E5/8',
      'D5/2 B4/4',
      'G4/2 A4/4',
      'B4/2 C5/4',
      'A4/2 A4/8 G#4/8',
      'A4/2 B4/4',
      'G#4/4 E4/4 A4/4',
      'C5/2 D5/4',
      'E5/2 F5/8 E5/8',
      'D5/2 B4/4',
      'G4/2 A4/4',
      'B4/4 C5/4 B4/4',
      'A4/4 G#4/4 F#4/4',
      'G#4/4 A4/2',
    ],
    backing: [rest34, t(Am), t(C), t(G), t(Em), t(Em), t2(Am, E), t(Am), t2(E, Am), t(C), t(C), t(G), t(Em), t(E), t(E), t(Am)],
  },
  {
    title: 'Greensleeves (transposed to E minor)',
    key: 'Em',
    timeSignature: [3, 4],
    melody: [
      'r/2 E4/4',
      'G4/2 A4/4',
      'B4/2 C5/8 B4/8',
      'A4/2 F#4/4',
      'D4/2 E4/4',
      'F#4/2 G4/4',
      'E4/2 E4/8 D#4/8',
      'E4/2 F#4/4',
      'D#4/4 B3/4 E4/4',
      'G4/2 A4/4',
      'B4/2 C5/8 B4/8',
      'A4/2 F#4/4',
      'D4/2 E4/4',
      'F#4/4 G4/4 F#4/4',
      'E4/4 D#4/4 C#4/4',
      'D#4/4 E4/2',
    ],
    backing: [rest34, t(Em), t(G), t(D), t(Bm), t(Bm), t2(Em, B), t(Em), t2(B, Em), t(G), t(G), t(D), t(Bm), t(B), t(B), t(Em)],
  },
  {
    title: 'Fur Elise (opening)',
    key: 'Am',
    timeSignature: [3, 8],
    melody: [
      'r/4 E5/16 D#5/16',
      'E5/16 D#5/16 E5/16 B4/16 D5/16 C5/16',
      'A4/8 r/16 C4/16 E4/16 A4/16',
      'B4/8 r/16 E4/16 G#4/16 B4/16',
      'C5/8 r/16 E4/16 E5/16 D#5/16',
      'E5/16 D#5/16 E5/16 B4/16 D5/16 C5/16',
      'A4/8 r/16 C4/16 E4/16 A4/16',
      'B4/8 r/16 E4/16 C5/16 B4/16',
      'A4/4 r/8',
    ],
    backing: [e3('r'), e3(Am), e3(Am), e3(E), e3(Am), e3(Am), e3(Am), e3(E), e3(Am)],
  },
  {
    title: 'Beethoven Symphony 5 (motif)',
    key: 'C minor',
    timeSignature: [4, 4],
    melody: [
      'r/8 G4/8 G4/8 G4/8 Eb4/2',
      'r/8 F4/8 F4/8 F4/8 D4/2',
      'r/8 G4/8 G4/8 G4/8 Eb4/2',
      'r/8 F4/8 F4/8 F4/8 D4/2',
      'r/8 G4/8 G4/8 G4/8 Eb4/2',
      'r/8 F4/8 F4/8 F4/8 D4/2',
      'G4/4 F4/4 Eb4/4 D4/4',
      'C4/1',
    ],
    backing: [w(Cm), w(G7), w(Cm), w(G7), w(Cm), w(G7), h(Cm, G7), w(Cm)],
  },
  {
    title: 'God Rest Ye Merry Gentlemen',
    key: 'E minor',
    timeSignature: [4, 4],
    melody: [
      'E4/4 B4/4 B4/4 A4/4',
      'G4/4 F#4/4 E4/4 D4/4',
      'E4/4 F#4/4 G4/4 A4/4',
      'B4/2 E4/2',
      'G4/4 A4/4 B4/4 C5/4',
      'B4/4 A4/4 G4/4 F#4/4',
      'E4/4 F#4/4 G4/4 F#4/4',
      'E4/1',
    ],
    backing: [w(Em), h(G, D), w(Em), h(Bm, Em), h(G, C), h(G, D), h(Em, D), w(Em)],
  },
  {
    title: 'Scarborough Fair',
    key: 'E dorian',
    timeSignature: [3, 4],
    melody: [
      'r/2 E4/4',
      'B4/2 B4/4',
      'F#4/2 G4/4',
      'F#4/2 E4/4',
      'E4/2 r/4',
      'B4/4 B4/4 A4/4',
      'B4/2 C#5/4',
      'B4/2 A4/4',
      'G4/2 F#4/4',
      'E4/2 r/4',
    ],
    backing: [rest34, t(Em), t(Em), t(D), t(Em), t(Em), t(D), t(G), t(D), t(Em)],
  },
  {
    title: 'Drunken Sailor',
    key: 'D dorian',
    timeSignature: [4, 4],
    melody: [
      'A4/4 A4/4 A4/4 A4/4',
      'A4/4 A4/4 A4/4 F4/4',
      'G4/4 G4/4 G4/4 G4/4',
      'G4/4 G4/4 G4/4 E4/4',
      'D4/4 F4/4 A4/2',
      'D4/4 F4/4 A4/2',
      'D5/4 C5/4 B4/4 A4/4',
      'G4/4 F4/4 E4/4 D4/4',
    ],
    backing: [w(Dm), w(Dm), w(C), w(C), w(Dm), w(Dm), h(C, Dm), h(C, Dm)],
  },
  {
    title: 'Old Joe Clark',
    key: 'A mixolydian',
    timeSignature: [4, 4],
    melody: [
      'A4/8 A4/8 A4/8 B4/8 C#5/8 C#5/8 E5/4',
      'E5/8 E5/8 D5/8 C#5/8 B4/4 A4/4',
      'A4/8 A4/8 A4/8 B4/8 C#5/8 C#5/8 E5/4',
      'E5/8 D5/8 C#5/8 B4/8 A4/2',
      'G4/8 G4/8 G4/8 A4/8 B4/8 B4/8 D5/4',
      'D5/8 D5/8 B4/8 A4/8 G4/4 E4/4',
      'A4/8 B4/8 C#5/8 D5/8 E5/4 C#5/4',
      'D5/8 C#5/8 B4/8 G4/8 A4/2',
    ],
    backing: [w(A), w(A), w(A), w(A), w(G), w(G), w(A), h(G, A)],
  },
];
