// Generates the eight practice songs for the transcription eval (songs/*.json).
// Run: bun apps/desktop/scripts/transcribe-eval/songs/build.ts
// Guitar only, standard tuning, no techniques, so the tab is exact ground truth for a recorded take.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

type N = [s: number, f: number];
type Beat = { d: number; notes?: { s: number; f: number }[]; rest?: true; chord?: string };

const note = (d: number, ns: N[], chord?: string): Beat => ({
  d,
  notes: ns.map(([s, f]) => ({ s, f })),
  ...(chord ? { chord } : {}),
});
const rest = (d: number): Beat => ({ d, rest: true });
/** One bar per entry, beats as given. */
const bar = (beats: Beat[]) => ({ tracks: { gtr: { beats } } });
/** Single notes of one duration, grouped into bars of `per`. */
function run(d: number, per: number, seq: (N | null)[]): ReturnType<typeof bar>[] {
  const bars = [];
  for (let i = 0; i < seq.length; i += per) {
    bars.push(bar(seq.slice(i, i + per).map((n) => (n ? note(d, [n]) : rest(d)))));
  }
  return bars;
}

interface Def {
  file: string;
  title: string;
  description: string;
  notes: string;
  tags: string[];
  tempo: number;
  sections: { id: string; name: string; repeat?: number; bars: ReturnType<typeof bar>[] }[];
}

const E6 = (f: number): N => [6, f];
const A5 = (f: number): N => [5, f];

const defs: Def[] = [
  {
    file: '01-open-string-riff',
    title: 'Eval 1: One-string riff',
    description: 'Eval exercise. Single notes on the A string only: open, 2nd, 3rd and 5th fret.',
    notes: 'Alternate pick (down-up) on the eighths. Stay on the A string.',
    tags: ['eval', 'single-string', 'beginner'],
    tempo: 80,
    sections: [
      {
        id: 'quarters',
        name: 'Quarter notes',
        repeat: 2,
        bars: run(4, 4, [A5(0), A5(0), A5(2), A5(0), A5(3), A5(0), A5(2), A5(0), A5(5), A5(3), A5(2), A5(0), A5(0), A5(0), A5(0), A5(0)]),
      },
      {
        id: 'eighths',
        name: 'Eighth notes',
        repeat: 2,
        bars: run(8, 8, [
          A5(0),
          A5(0),
          A5(2),
          A5(3),
          A5(2),
          A5(0),
          A5(0),
          A5(0),
          A5(0),
          A5(0),
          A5(2),
          A5(3),
          A5(5),
          A5(3),
          A5(2),
          A5(0),
          A5(0),
          A5(2),
          A5(3),
          A5(5),
          A5(3),
          A5(2),
          A5(0),
          A5(0),
          A5(5),
          A5(3),
          A5(2),
          A5(0),
          A5(2),
          A5(0),
          null,
          null,
        ]),
      },
    ],
  },
  {
    file: '02-two-string-melody',
    title: 'Eval 2: Two-string melody',
    description: 'Eval exercise. A slow melody on the B and high E strings.',
    notes: 'Fretting hand stays in the first five frets. One note at a time.',
    tags: ['eval', 'melody', 'beginner'],
    tempo: 76,
    sections: [
      {
        id: 'melody',
        name: 'Melody',
        repeat: 2,
        bars: [
          bar([note(4, [[2, 1]]), note(4, [[2, 3]]), note(4, [[1, 0]]), note(4, [[2, 3]])]),
          bar([note(4, [[1, 1]]), note(4, [[1, 0]]), note(4, [[2, 3]]), note(4, [[2, 1]])]),
          bar([note(4, [[2, 3]]), note(4, [[1, 0]]), note(4, [[1, 3]]), note(4, [[1, 1]])]),
          bar([note(2, [[1, 0]]), note(2, [[2, 1]])]),
          bar([note(4, [[2, 0]]), note(4, [[2, 1]]), note(4, [[2, 3]]), note(4, [[1, 0]])]),
          bar([note(4, [[1, 1]]), note(4, [[1, 3]]), note(4, [[1, 1]]), note(4, [[1, 0]])]),
          bar([note(4, [[2, 3]]), note(4, [[1, 0]]), note(4, [[2, 3]]), note(4, [[2, 1]])]),
          bar([note(1, [[2, 0]])]),
        ],
      },
    ],
  },
  {
    file: '03-chromatic-run',
    title: 'Eval 3: Chromatic run',
    description: 'Eval exercise. The 1-2-3-4 finger exercise (frets 5, 6, 7, 8) on each string, low to high and back.',
    notes: 'One finger per fret, alternate picking. Slow first.',
    tags: ['eval', 'chromatic', 'finger-exercise', 'beginner'],
    tempo: 72,
    sections: [
      {
        id: 'up',
        name: 'Low to high',
        repeat: 2,
        bars: run(
          8,
          8,
          [6, 5, 4, 3, 2, 1].flatMap(
            (s) =>
              [
                [s, 5],
                [s, 6],
                [s, 7],
                [s, 8],
              ] as N[],
          ),
        ),
      },
      {
        id: 'down',
        name: 'High to low',
        repeat: 2,
        bars: run(
          8,
          8,
          [1, 2, 3, 4, 5, 6].flatMap(
            (s) =>
              [
                [s, 8],
                [s, 7],
                [s, 6],
                [s, 5],
              ] as N[],
          ),
        ),
      },
    ],
  },
  {
    file: '04-power-chords',
    title: 'Eval 4: Power chord progression',
    description: 'Eval exercise. E5, A5, D5, B5 power chords on the low strings, half notes then quarters.',
    notes: 'Strum the three strings together, let each chord ring until the next.',
    tags: ['eval', 'power-chords', 'beginner'],
    tempo: 80,
    sections: [
      {
        id: 'half',
        name: 'Half notes',
        repeat: 2,
        bars: [
          { sym: 'E5', n: [E6(0), A5(2), [4, 2]] as N[] },
          { sym: 'A5', n: [A5(0), [4, 2], [3, 2]] as N[] },
          {
            sym: 'D5',
            n: [
              [4, 0],
              [3, 2],
              [2, 3],
            ] as N[],
          },
          { sym: 'A5', n: [A5(0), [4, 2], [3, 2]] as N[] },
        ].map((c) => bar([note(2, c.n, c.sym), note(2, c.n)])),
      },
      {
        id: 'quarter',
        name: 'Quarter notes',
        repeat: 2,
        bars: [
          { sym: 'E5', n: [E6(0), A5(2), [4, 2]] as N[] },
          { sym: 'G5', n: [E6(3), A5(5), [4, 5]] as N[] },
          { sym: 'A5', n: [E6(5), A5(7), [4, 7]] as N[] },
          { sym: 'E5', n: [E6(0), A5(2), [4, 2]] as N[] },
        ].map((c) => bar([note(4, c.n, c.sym), note(4, c.n), note(4, c.n), note(4, c.n)])),
      },
    ],
  },
  {
    file: '05-open-chords',
    title: 'Eval 5: Open chords Em Am C G',
    description: 'Eval exercise. Strum Em, Am, C and G, two strums per bar, then one per bar.',
    notes: 'Strum all notes in the chord together. Mute the low E string on Am and C.',
    tags: ['eval', 'open-chords', 'strumming', 'beginner'],
    tempo: 76,
    sections: [
      {
        id: 'strum',
        name: 'Two strums per bar',
        repeat: 2,
        bars: [
          { sym: 'Em', n: [E6(0), A5(2), [4, 2], [3, 0], [2, 0], [1, 0]] as N[] },
          { sym: 'Am', n: [A5(0), [4, 2], [3, 2], [2, 1], [1, 0]] as N[] },
          { sym: 'C', n: [A5(3), [4, 2], [3, 0], [2, 1], [1, 0]] as N[] },
          { sym: 'G', n: [E6(3), A5(2), [4, 0], [3, 0], [2, 0], [1, 3]] as N[] },
        ].map((c) => bar([note(2, c.n, c.sym), note(2, c.n)])),
      },
      {
        id: 'hold',
        name: 'One strum per bar',
        repeat: 2,
        bars: [
          { sym: 'C', n: [A5(3), [4, 2], [3, 0], [2, 1], [1, 0]] as N[] },
          { sym: 'G', n: [E6(3), A5(2), [4, 0], [3, 0], [2, 0], [1, 3]] as N[] },
          { sym: 'Am', n: [A5(0), [4, 2], [3, 2], [2, 1], [1, 0]] as N[] },
          { sym: 'Em', n: [E6(0), A5(2), [4, 2], [3, 0], [2, 0], [1, 0]] as N[] },
        ].map((c) => bar([note(1, c.n, c.sym)])),
      },
    ],
  },
  {
    file: '06-pentatonic-scale',
    title: 'Eval 6: A minor pentatonic up and down',
    description: 'Eval exercise. A minor pentatonic, first position (5th fret), eighth notes up and back down.',
    notes: 'Alternate pick. Index on the 5th fret, ring finger or pinky on the 7th/8th.',
    tags: ['eval', 'scale', 'pentatonic', 'beginner'],
    tempo: 72,
    sections: [
      {
        id: 'scale',
        name: 'Up and down',
        repeat: 4,
        bars: (() => {
          const up: N[] = [
            [6, 5],
            [6, 8],
            [5, 5],
            [5, 7],
            [4, 5],
            [4, 7],
            [3, 5],
            [3, 7],
            [2, 5],
            [2, 8],
            [1, 5],
            [1, 8],
          ];
          const down = [...up].reverse().slice(1);
          return run(8, 8, [...up, ...down, null]);
        })(),
      },
    ],
  },
  {
    file: '07-arpeggio',
    title: 'Eval 7: Open-chord arpeggio',
    description: 'Eval exercise. Am, C, G, Em picked one string at a time in eighth notes.',
    notes: 'Same picking pattern in every bar: bass note first, then up through the high strings. Let notes ring.',
    tags: ['eval', 'arpeggio', 'fingerpicking', 'beginner'],
    tempo: 76,
    sections: [
      {
        id: 'arp',
        name: 'Arpeggio',
        repeat: 2,
        bars: [
          {
            sym: 'Am',
            b: A5(0),
            t: [
              [3, 2],
              [2, 1],
              [1, 0],
            ],
          },
          {
            sym: 'C',
            b: A5(3),
            t: [
              [3, 0],
              [2, 1],
              [1, 0],
            ],
          },
          {
            sym: 'G',
            b: E6(3),
            t: [
              [3, 0],
              [2, 0],
              [1, 3],
            ],
          },
          {
            sym: 'Em',
            b: E6(0),
            t: [
              [3, 0],
              [2, 0],
              [1, 0],
            ],
          },
        ]
          .flatMap((c) => [c, c])
          .map((c, i) => {
            const [s3, s2, s1] = c.t as [N, N, N];
            const seq = [c.b, s3, s2, s1, s2, s3, s2, s3];
            return bar(seq.map((n, j) => note(8, [n], i % 2 === 0 && j === 0 ? c.sym : undefined)));
          }),
      },
    ],
  },
  {
    file: '08-plain-riff',
    title: 'Eval 8: Plain rock riff',
    description: 'Eval exercise. A simple riff on the low E and A strings, eighths with a rest, no techniques.',
    notes: 'Pick every note. No slides, hammer-ons or bends. Count 1 & 2 & 3 & 4 &.',
    tags: ['eval', 'riff', 'beginner'],
    tempo: 84,
    sections: [
      {
        id: 'riff',
        name: 'Riff',
        repeat: 4,
        bars: [
          ...run(8, 8, [E6(0), E6(0), E6(3), E6(0), E6(5), E6(0), E6(3), null]),
          ...run(8, 8, [E6(0), E6(0), E6(3), E6(0), E6(5), E6(3), E6(0), null]),
          ...run(8, 8, [A5(0), A5(0), A5(2), A5(0), A5(3), A5(0), A5(2), null]),
          ...run(8, 8, [E6(0), E6(3), E6(5), A5(0), E6(5), E6(3), E6(0), null]),
        ],
      },
    ],
  },
];

const dir = dirname(fileURLToPath(import.meta.url));
for (const d of defs) {
  const song = {
    format: 'fretline.song',
    version: 1,
    meta: {
      title: d.title,
      artist: 'Fretline eval',
      author: 'user',
      license: 'original',
      description: d.description,
      tags: d.tags,
      difficulty: 1,
      practice: { focus: ['timing', 'clean-notes'], notes: d.notes },
    },
    tempo: d.tempo,
    timeSignature: [4, 4],
    tracks: [
      {
        id: 'gtr',
        name: 'Guitar',
        kind: 'guitar',
        role: 'lead',
        instrument: 'clean_guitar',
        tuningName: 'Standard E',
        tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'],
      },
    ],
    sections: d.sections,
  };
  writeFileSync(join(dir, `${d.file}.json`), JSON.stringify(song, null, 2) + '\n');
}
console.log(`wrote ${defs.length} songs`);
