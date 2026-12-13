import { describe, expect, test } from 'bun:test';
import {
  analyzeChords,
  analyzeHarmony,
  analyzeKeys,
  guessMelodyTrack,
  keyName,
  labelChord,
  parseKey,
  scaleOf,
  trackPitches,
  type Key,
} from '../src/harmony/index.ts';
import { assignBarIds, flatten, project } from '../src/live/index.ts';
import type { Beat, Song } from '../src/schema.ts';
import { validate } from '../src/validate.ts';
import { loadFixtures } from './helpers.ts';

// ── Song builders ───────────────────────────────────────────────────────────────────────────
// Hand-written Fretline melodies. A bar is a string of space-separated beats in 4/4:
// "E4/4" = E4 as a quarter, "C4+E4+G4/2" = a chord as a half note, "r/4" = a rest.

function beats(bar: string): Beat[] {
  return bar
    .trim()
    .split(/\s+/)
    .map((tok) => {
      const [p, d] = tok.split('/');
      const dur = Number(d);
      return p === 'r' ? { d: dur, rest: true } : { d: dur, pitches: p!.split('+') };
    });
}

/** One keys track per part; each section is a list of bars per part. */
function song(sections: { id: string; key?: string; parts: Record<string, string[]> }[], key?: string): Song {
  const parts = [...new Set(sections.flatMap((s) => Object.keys(s.parts)))];
  const s: Song = {
    format: 'fretline.song',
    version: 1,
    meta: { title: 'Harmony test', author: 'user' },
    tempo: 120,
    timeSignature: [4, 4],
    tracks: parts.map((id) => ({ id, name: id, kind: 'keys' as const })),
    sections: sections.map((sec) => {
      const n = Math.max(...Object.values(sec.parts).map((b) => b.length));
      return {
        id: sec.id,
        name: sec.id,
        ...(sec.key ? { key: sec.key } : {}),
        bars: Array.from({ length: n }, (_, i) => ({
          tracks: Object.fromEntries(
            Object.entries(sec.parts)
              .filter(([, bars]) => bars[i])
              .map(([id, bars]) => [id, { beats: beats(bars[i]!) }]),
          ),
        })),
      };
    }),
  };
  if (key) s.key = key;
  return s;
}

const errors = (s: Song) => validate(s).diagnostics.filter((d) => d.severity === 'error');
const sameScale = (a: Key, b: Key) => [...scaleOf(a)].sort().join() === [...scaleOf(b)].sort().join();
const k = (text: string) => parseKey(text)!;

// A G major melody (8 bars) over a I–V–vi–IV progression.
const G_MELODY = [
  'G4/4 A4/4 B4/4 D5/4',
  'D5/4 C5/4 B4/4 A4/4',
  'B4/4 C5/4 D5/4 E5/4',
  'E5/2 C5/2',
  'G4/4 B4/4 D5/4 G5/4',
  'F#5/4 E5/4 D5/4 A4/4',
  'B4/4 A4/4 F#4/4 A4/4',
  'G4/1',
];
const G_CHORDS = [
  'G3+B3+D4/1',
  'D3+F#3+A3/1',
  'E3+G3+B3/1',
  'C3+E3+G3/1',
  'G3+B3+D4/1',
  'D3+F#3+A3/1',
  'C3+E3+G3/2 D3+F#3+A3/2',
  'G3+B3+D4/1',
];

describe('parseKey / keyName', () => {
  test('reads the usual spellings', () => {
    expect(parseKey('Am')).toEqual({ tonic: 9, mode: 'minor' });
    expect(parseKey('C#m')).toEqual({ tonic: 1, mode: 'minor' });
    expect(parseKey('Bb')).toEqual({ tonic: 10, mode: 'major' });
    expect(parseKey('F# minor')).toEqual({ tonic: 6, mode: 'minor' });
    expect(parseKey('Eb major')).toEqual({ tonic: 3, mode: 'major' });
    expect(parseKey('E dorian')).toEqual({ tonic: 4, mode: 'dorian' });
    expect(parseKey('A harmonic minor')).toEqual({ tonic: 9, mode: 'harmonic minor' });
    expect(parseKey('DM')).toEqual({ tonic: 2, mode: 'major' });
    expect(parseKey('dm')).toEqual({ tonic: 2, mode: 'minor' });
  });

  test('rejects what it does not understand', () => {
    for (const bad of ['', 'H minor', 'Am/C', 'C blues', '7']) expect(parseKey(bad)).toBeNull();
  });

  test('names round-trip', () => {
    for (const name of ['C', 'Db', 'F#', 'Am', 'C#m', 'Ebm', 'A harmonic minor', 'D dorian', 'G mixolydian']) {
      expect(keyName(parseKey(name)!)).toBe(name);
    }
  });

  test('scales', () => {
    expect(scaleOf(k('C'))).toEqual([0, 2, 4, 5, 7, 9, 11]);
    expect(scaleOf(k('Am'))).toEqual([9, 11, 0, 2, 4, 5, 7]);
    expect(scaleOf(k('A harmonic minor'))).toContain(8);
  });
});

describe('trackPitches', () => {
  test('guitar pitch is tuning + capo + fret; dead notes and rests are left out', () => {
    const s: Song = {
      format: 'fretline.song',
      version: 1,
      meta: { title: 'T', author: 'user' },
      tempo: 120,
      timeSignature: [4, 4],
      tracks: [{ id: 'gtr', name: 'Guitar', kind: 'guitar', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'], capo: 2 }],
      sections: [
        {
          id: 'a',
          name: 'A',
          bars: [
            {
              tracks: {
                gtr: {
                  beats: [
                    {
                      d: 4,
                      notes: [
                        { s: 6, f: 0 },
                        { s: 5, f: 2, tech: ['pm'] },
                      ],
                    },
                    { d: 4, rest: true },
                    { d: 4, notes: [{ s: 1, f: 'x' }] },
                    { d: 4, notes: [{ s: 1, f: 3 }], chord: 'G' },
                  ],
                },
              },
            },
          ],
        },
      ],
    };
    const p = trackPitches(s, 'gtr');
    expect(p.map((b) => b.notes.map((n) => n.midi))).toEqual([[42, 49], [69]]);
    expect(p[0]!.notes[1]!.tech).toEqual(['pm']);
    expect(p[1]).toMatchObject({ tick: 2880, ticks: 960, chord: 'G', path: '/sections/0/bars/0/tracks/gtr/beats/3' });
  });
});

describe('key per section', () => {
  test('a G major melody with chords', () => {
    const a = analyzeKeys(song([{ id: 'a', parts: { mel: G_MELODY, pad: G_CHORDS } }]));
    expect(a.song.name).toBe('G');
    expect(a.song.source).toBe('inferred');
    expect(a.song.inferred!.scaleConfidence).toBeGreaterThan(0.7);
    expect(a.sections[0]).toMatchObject({ name: 'G', source: 'inferred', scale: [7, 9, 11, 0, 2, 4, 6] });
  });

  test('the melody alone is enough for the scale', () => {
    const a = analyzeKeys(song([{ id: 'a', parts: { mel: G_MELODY } }]));
    expect(sameScale(a.song.key!, k('G'))).toBe(true);
    expect(a.song.inferred!.scaleConfidence).toBeGreaterThan(0.5);
  });

  test('relative minor: an A minor tune that starts and ends on A', () => {
    const a = analyzeKeys(
      song([
        {
          id: 'a',
          parts: {
            mel: ['A4/4 C5/4 E5/4 C5/4', 'D5/4 F5/4 E5/4 D5/4', 'C5/4 B4/4 A4/4 G4/4', 'A4/1'],
            bass: ['A2/1', 'D2/1', 'F2/2 G2/2', 'A2/1'],
          },
        },
      ]),
    );
    expect(a.song.key).toEqual({ tonic: 9, mode: 'minor' });
  });

  test('harmonic minor when the raised 7th is played over the V chord', () => {
    const a = analyzeKeys(
      song([
        {
          id: 'a',
          parts: {
            mel: ['A4/4 B4/4 C5/4 E5/4', 'G#4/4 B4/4 E5/4 D5/4', 'C5/4 B4/4 A4/4 G#4/4', 'A4/1'],
            pad: ['A3+C4+E4/1', 'E3+G#3+B3/1', 'D3+F3+A3/2 E3+G#3+B3/2', 'A3+C4+E4/1'],
          },
        },
      ]),
    );
    expect(a.song.name).toBe('A harmonic minor');
    expect(a.song.key!.mode).toBe('harmonic minor');
    expect(a.sections[0]!.scale).toContain(8); // G#
    expect(a.sections[0]!.scale).not.toContain(7); // no G
  });

  test('a key change at a section boundary', () => {
    const E_MELODY = G_MELODY.map((bar) =>
      bar.replace(/([A-G]#?)(\d)/g, (_, n: string, o: string) => {
        // Transpose G major → E major (up a major 6th = down a minor 3rd, + an octave).
        const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
        const m = names.indexOf(n) + 12 * (Number(o) + 1) - 3;
        return `${names[m % 12]}${Math.floor(m / 12) - 1}`;
      }),
    );
    const a = analyzeKeys(
      song([
        { id: 'verse', parts: { mel: G_MELODY, pad: G_CHORDS } },
        { id: 'chorus', parts: { mel: E_MELODY } },
      ]),
    );
    expect(a.sections.map((s) => s.name)).toEqual(['G', 'E']);
  });

  test('a short section that says little keeps the song key', () => {
    const a = analyzeKeys(
      song([
        { id: 'verse', parts: { mel: G_MELODY, pad: G_CHORDS } },
        { id: 'end', parts: { mel: ['D5/4 r/4 r/2'] } },
      ]),
    );
    expect(a.sections[1]).toMatchObject({ name: 'G', source: 'inferred' });
  });

  test('a single-note riff on an E pedal is E minor', () => {
    const riff = ['E2/8 E2/8 G2/8 E2/8 E2/8 A2/8 E2/8 B2/8', 'E2/8 E2/8 D3/8 E2/8 E2/8 B2/8 G2/8 A2/8'];
    const a = analyzeKeys(song([{ id: 'riff', parts: { gtr: [...riff, ...riff] } }]));
    expect(a.song.name).toBe('Em');
  });

  test('explicit keys win: the section, then the song; the inference is still returned', () => {
    const s = song(
      [
        { id: 'verse', parts: { mel: G_MELODY } },
        { id: 'chorus', key: 'D', parts: { mel: G_MELODY } },
      ],
      'Em',
    );
    expect(errors(s)).toEqual([]);
    const a = analyzeKeys(s);
    expect(a.song).toMatchObject({ name: 'Em', source: 'song' });
    expect(a.sections[0]).toMatchObject({ name: 'Em', source: 'song' });
    expect(a.sections[0]!.inferred!.name).toBe('G');
    expect(a.sections[1]).toMatchObject({ name: 'D', source: 'section' });
  });

  test('an unreadable song key falls back to the notes', () => {
    const s = song([{ id: 'a', parts: { mel: G_MELODY } }], 'H minor');
    const a = analyzeKeys(s);
    expect(a.song.source).toBe('inferred');
    expect(validate(s).diagnostics.map((d) => d.code)).toContain('W113');
  });

  test('sections the arrangement never plays are left out; a song without pitched notes has no key', () => {
    const s = song([
      { id: 'a', parts: { mel: G_MELODY } },
      { id: 'b', parts: { mel: G_MELODY } },
    ]);
    s.arrangement = ['a'];
    expect(analyzeKeys(s).sections.map((x) => x.sectionId)).toEqual(['a']);
    const silent = song([{ id: 'a', parts: { mel: ['r/1'] } }]);
    expect(analyzeKeys(silent)).toMatchObject({ song: { key: null, source: 'none' }, sections: [{ key: null, source: 'none' }] });
  });
});

describe('key: fixtures that set a key (ground truth)', () => {
  const fixtures = Object.fromEntries(loadFixtures('valid').map((f) => [f.name, f.json as unknown as Song]));
  const strip = (s: Song): Song => {
    const { key: _k, ...rest } = s;
    return rest as Song;
  };

  test('claude-m0-backing-track is A minor', () => {
    const a = analyzeKeys(strip(fixtures['claude-m0-backing-track']!));
    expect(a.song.name).toBe('Am');
    expect(a.sections.every((s) => s.name === 'Am')).toBe(true);
  });

  test('claude-m0-three-section-song has the E minor scale (tonic is ambiguous with G)', () => {
    const a = analyzeKeys(strip(fixtures['claude-m0-three-section-song']!));
    expect(sameScale(a.song.key!, k('Em'))).toBe(true);
    expect(a.sections[0]!.name).toBe('Em');
    // It starts on E but its last chorus ends on G: either reading is fair, so the tonic confidence is low.
    expect(a.song.inferred!.confidence).toBeLessThanOrEqual(0.5);
  });

  test('seven-string (a chromatic B riff) is on B, with a low confidence', () => {
    const a = analyzeKeys(strip(fixtures['seven-string']!));
    expect(a.song.key!.tonic).toBe(11);
    expect(a.song.inferred!.scaleConfidence).toBeLessThan(0.3);
  });

  test('with their key set, every section uses it', () => {
    for (const name of ['claude-m0-backing-track', 'claude-m0-three-section-song', 'seven-string']) {
      const s = fixtures[name]!;
      const a = analyzeKeys(s);
      expect(a.sections.every((x) => x.source === 'song' && x.key!.tonic === parseKey(s.key!)!.tonic)).toBe(true);
    }
  });
});

describe('chords', () => {
  test('a strummed progression is named per bar and half bar, with a high confidence', () => {
    const c = analyzeChords(song([{ id: 'a', parts: { mel: G_MELODY, pad: G_CHORDS } }]));
    expect(c.map((x) => `${x.bar}:${x.tick}:${x.symbol}`)).toEqual([
      '0:0:G',
      '1:0:D',
      '2:0:Em',
      '3:0:C',
      '4:0:G',
      '5:0:D',
      '6:0:C',
      '6:1920:D',
      '7:0:G',
    ]);
    expect(c.every((x) => x.source === 'inferred' && x.confidence >= 0.5)).toBe(true);
    expect(c[2]!.tones).toEqual([4, 7, 11]);
  });

  test('an arpeggio is a chord too', () => {
    const c = analyzeChords(
      song([{ id: 'a', parts: { gtr: ['A3/8 C4/8 E4/8 C4/8 A3/8 C4/8 E4/8 C4/8', 'F3/8 A3/8 C4/8 A3/8 F3/8 A3/8 C4/8 A3/8'] } }]),
    );
    expect(c.map((x) => x.symbol)).toEqual(['Am', 'F']);
  });

  test('labels win and hold until the next label within the section', () => {
    const s = song([{ id: 'a', parts: { pad: G_CHORDS.slice(0, 4) } }]);
    // A deliberately different label on bar 1, nothing on bar 2: bar 2 keeps the label.
    s.sections[0]!.bars[0]!.tracks!.pad!.beats![0]!.chord = 'Gmaj7';
    s.sections[0]!.bars[2]!.tracks!.pad!.beats![0]!.chord = 'N.C.';
    const c = analyzeChords(s);
    expect(c.map((x) => `${x.symbol}/${x.source}`)).toEqual(['Gmaj7/label', 'Gmaj7/label', 'null/label', 'null/label']);
    expect(c[0]!.tones).toEqual([7, 11, 2, 6]);
    expect(c[0]!.confidence).toBe(1);
  });

  test('a label does not carry into the next section', () => {
    const s = song([
      { id: 'a', parts: { pad: ['G3+B3+D4/1'] } },
      { id: 'b', parts: { pad: ['C3+E3+G3/1'] } },
    ]);
    s.sections[0]!.bars[0]!.tracks!.pad!.beats![0]!.chord = 'G';
    expect(analyzeChords(s).map((x) => `${x.symbol}/${x.source}`)).toEqual(['G/label', 'C/inferred']);
  });

  test('a capo shape label becomes the sounding chord', () => {
    const s: Song = {
      format: 'fretline.song',
      version: 1,
      meta: { title: 'T', author: 'user' },
      tempo: 120,
      timeSignature: [4, 4],
      tracks: [{ id: 'gtr', name: 'Guitar', kind: 'guitar', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'], capo: 2 }],
      sections: [
        {
          id: 'a',
          name: 'A',
          bars: [
            {
              tracks: {
                gtr: {
                  beats: [
                    {
                      d: 1,
                      chord: 'Em',
                      notes: [
                        { s: 6, f: 0 },
                        { s: 5, f: 2 },
                        { s: 4, f: 2 },
                        { s: 3, f: 0 },
                      ],
                    },
                  ],
                },
              },
            },
          ],
        },
      ],
    };
    const [c] = analyzeChords(s);
    expect(c).toMatchObject({ symbol: 'F#m', root: 6, quality: 'minor', source: 'label' });
  });

  test('a single-note riff is rooted on its pedal note, with a low confidence', () => {
    const riff = ['E2/8 E2/8 G2/8 E2/8 E2/8 A2/8 E2/8 B2/8'];
    const c = analyzeChords(song([{ id: 'riff', parts: { gtr: riff } }]));
    expect(['E5', 'Em']).toContain(c[0]!.symbol!);
    expect(c[0]!.confidence).toBeLessThanOrEqual(0.4);
  });

  test('power chords played as chords are named as such', () => {
    const c = analyzeChords(song([{ id: 'a', parts: { gtr: ['E2+B2/4 E2+B2/4 G2+D3/4 A2+E3/4'] } }]));
    expect(c[0]!.symbol).toBe('E5');
  });

  test('rests give no chord', () => {
    const c = analyzeChords(song([{ id: 'a', parts: { pad: ['r/1', 'C3+E3+G3/1'] } }]));
    expect(c.map((x) => `${x.symbol}/${x.source}`)).toEqual(['null/none', 'C/inferred']);
  });

  test('labelChord', () => {
    expect(labelChord('Am7')).toEqual({ root: 9, quality: 'm7', tones: [9, 0, 4, 7] });
    expect(labelChord('E5')).toEqual({ root: 4, quality: 'power', tones: [4, 11] });
    expect(labelChord('G7')!.quality).toBe('7');
    expect(labelChord('Dsus2')!.tones).toEqual([2, 4, 9]);
    expect(labelChord('Bm7b5')!.quality).toBe('m7b5');
    expect(labelChord('N.C.')).toBeNull();
  });
});

describe('analyzeHarmony', () => {
  test('keys, chords and the melody track in one call', () => {
    const s = song([{ id: 'a', parts: { pad: G_CHORDS, mel: G_MELODY } }]);
    const a = analyzeHarmony(s);
    expect(a.song.name).toBe('G');
    expect(a.chords).toHaveLength(9);
    expect(a.melodyTrack).toBe('mel');
  });

  test('melody track: role lead first, then the highest line; never bass or drums', () => {
    const s = song([{ id: 'a', parts: { low: ['C4/1'], high: ['C6/1'] } }]);
    expect(guessMelodyTrack(s)).toBe('high');
    s.tracks[0]!.role = 'lead';
    expect(guessMelodyTrack(s)).toBe('low');
    s.tracks = s.tracks.map((t) => ({ ...t, kind: 'bass' as const, tuning: ['G2', 'D2', 'A1', 'E1'] }));
    expect(guessMelodyTrack(s)).toBeNull();
  });

  test('every valid fixture analyses without throwing', () => {
    for (const fx of loadFixtures('valid')) {
      const a = analyzeHarmony(fx.json as unknown as Song);
      for (const c of a.chords) expect(c.confidence).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('sections[].key in the format', () => {
  test('validates, and survives the live keyed view', () => {
    const s = assignBarIds(
      song(
        [
          { id: 'verse', parts: { mel: G_MELODY } },
          { id: 'chorus', key: 'E', parts: { mel: G_MELODY } },
        ],
        'G',
      ),
    );
    expect(validate(s).diagnostics.filter((d) => d.severity !== 'info')).toEqual([]);
    const back = flatten(project(s));
    expect(back.sections.map((x) => x.key)).toEqual([undefined, 'E']);
  });
});
