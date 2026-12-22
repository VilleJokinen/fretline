// Importing Guitar Pro / MusicXML / alphaTex scores (import-score.ts): MusicXML files, what can't be
// carried over and how it is reported, and files that can't be imported at all. The round trip of
// everything Song JSON can hold is in import-score.test.ts.

import { describe, expect, test } from 'bun:test';
import * as alphaTab from '@coderline/alphatab';
import { ImportError, scoreToSong } from '../src/import-score.ts';
import { parseAlphaTex } from '../src/roundtrip.ts';
import { validate } from '../src/validate.ts';

function load(text: string): alphaTab.model.Score {
  const settings = new alphaTab.Settings();
  settings.core.logLevel = alphaTab.LogLevel.None;
  return alphaTab.importer.ScoreLoader.loadScoreFromBytes(new TextEncoder().encode(text), settings);
}

const tex = (body: string) => parseAlphaTex(body).score!;
const GUITAR = `\\title "T"\n\\track "Gtr"\n\\staff {tabs}\n\\tuning (E4 B3 G3 D3 A2 E2)\n\\ts (4 4)\n`;
/** One guitar bar in 4/4 written as `bar`, imported. */
const guitarBar = (bar: string) => scoreToSong(tex(`${GUITAR}${bar} |`));
const beatsOf = (song: ReturnType<typeof scoreToSong>['song'], track = 'gtr', bar = 0) =>
  song.sections[0]!.bars[bar]!.tracks![track]!.beats!;

// ── MusicXML ────────────────────────────────────────────────────────────────

const pitch = (step: string, octave: number, type: string, duration: number) =>
  `<note><pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>${duration}</duration><voice>1</voice><type>${type}</type></note>`;
const tab = (step: string, octave: number, string: number, fret: number) =>
  `<note><pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type>` +
  `<notations><technical><string>${string}</string><fret>${fret}</fret></technical></notations></note>`;
const tuning = ['E2', 'A2', 'D3', 'G3', 'B3', 'E4']
  .map((p, i) => `<staff-tuning line="${i + 1}"><tuning-step>${p[0]}</tuning-step><tuning-octave>${p[1]}</tuning-octave></staff-tuning>`)
  .join('');

/** An original two-bar tune: piano melody and a tab guitar part (steel-string, GM 26), bar 2 repeated. */
const MUSICXML = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0">
  <work><work-title>Harbour Lights</work-title></work>
  <part-list>
    <score-part id="P1"><part-name>Piano</part-name><score-instrument id="P1-I1"><instrument-name>Piano</instrument-name></score-instrument>
      <midi-instrument id="P1-I1"><midi-program>1</midi-program></midi-instrument></score-part>
    <score-part id="P2"><part-name>Guitar</part-name><score-instrument id="P2-I1"><instrument-name>Guitar</instrument-name></score-instrument>
      <midi-instrument id="P2-I1"><midi-program>26</midi-program></midi-instrument></score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>
      <direction placement="above"><sound tempo="96"/></direction>
      ${pitch('C', 4, 'quarter', 1)}${pitch('E', 4, 'quarter', 1)}${pitch('G', 4, 'half', 2)}
    </measure>
    <measure number="2">
      <barline location="left"><repeat direction="forward"/></barline>
      ${pitch('A', 4, 'whole', 4)}
      <barline location="right"><repeat direction="backward"/></barline>
    </measure>
  </part>
  <part id="P2">
    <measure number="1">
      <attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>TAB</sign><line>5</line></clef>
        <staff-details><staff-lines>6</staff-lines>${tuning}</staff-details></attributes>
      ${tab('E', 2, 6, 0)}${tab('A', 2, 5, 0)}${tab('D', 3, 4, 0)}${tab('E', 3, 4, 2)}
    </measure>
    <measure number="2">
      <barline location="left"><repeat direction="forward"/></barline>
      ${tab('G', 3, 3, 0)}${tab('B', 3, 2, 0)}${tab('E', 4, 1, 0)}${tab('G', 4, 1, 3)}
      <barline location="right"><repeat direction="backward"/></barline>
    </measure>
  </part>
</score-partwise>`;

describe('MusicXML', () => {
  const { song, warnings } = scoreToSong(load(MUSICXML), { title: 'file name' });

  test('title, tempo and time signature come from the file', () => {
    expect(song.meta).toEqual({ title: 'Harbour Lights', author: 'import' });
    expect(song.tempo).toBe(96);
    expect(song.timeSignature).toEqual([4, 4]);
    expect(warnings).toEqual([]);
    expect(validate(song).ok).toBe(true);
  });

  test('a notation part becomes keys, a tab part a guitar with its tuning and instrument', () => {
    expect(song.tracks.map((t) => [t.id, t.kind, t.instrument])).toEqual([
      ['piano', 'keys', 'piano'],
      ['guitar', 'guitar', 'acoustic_guitar'],
    ]);
    expect(song.tracks[1]!.tuning).toEqual(['E4', 'B3', 'G3', 'D3', 'A2', 'E2']);
  });

  test('pitches, strings and frets', () => {
    expect(beatsOf(song, 'piano')).toEqual([
      { d: 4, pitches: ['C4'] },
      { d: 4, pitches: ['E4'] },
      { d: 2, pitches: ['G4'] },
    ]);
    // MusicXML string 1 is the highest, as in Song JSON.
    expect(beatsOf(song, 'guitar').map((b) => b.notes)).toEqual([[{ s: 6, f: 0 }], [{ s: 5, f: 0 }], [{ s: 4, f: 0 }], [{ s: 4, f: 2 }]]);
    expect(song.sections[1]!.bars[0]!.tracks!.guitar!.beats!.at(-1)!.notes).toEqual([{ s: 1, f: 3 }]);
  });

  test('the repeated bar becomes a section played twice', () => {
    expect(song.sections.map((s) => [s.bars.length, s.repeat])).toEqual([
      [1, undefined],
      [1, 2],
    ]);
    expect(song.arrangement).toBeUndefined();
  });

  // alphaTab reads MusicXML titles, creators and part names with every space as U+00A0.
  test('spaces in the title, artist and part names stay ordinary spaces', () => {
    const named = MUSICXML.replace('<work>', '<identification><creator type="composer">Kim Lee</creator></identification><work>').replace(
      '<part-name>Guitar</part-name>',
      '<part-name>Rhythm Guitar</part-name>',
    );
    const s = scoreToSong(load(named)).song;
    expect(s.meta.title).toBe('Harbour Lights');
    expect(s.meta.artist).toBe('Kim Lee');
    expect(s.tracks[1]!.name).toBe('Rhythm Guitar');
    expect(JSON.stringify(s)).not.toContain('\u00a0');
  });

  test('the title option is used when the file has none', () => {
    const untitled = MUSICXML.replace('<work><work-title>Harbour Lights</work-title></work>', '');
    expect(scoreToSong(load(untitled), { title: 'file name' }).song.meta.title).toBe('file name');
  });
});

// ── What can't be carried over ─────────────────────────────────────────────

describe('losses are reported, and the song stays valid', () => {
  const cases: [string, string, string][] = [
    ['grace notes', `3.1{gr}.8 0.6.4 0.6.4 0.6.4 0.6.4`, '1 grace note left out'],
    ['semi harmonics', `5.3{sh}.4 0.6.4 0.6.4 0.6.4`, '1 semi or feedback harmonic written as plain notes'],
    ['feedback harmonics', `5.3{fh}.4 0.6.4 0.6.4 0.6.4`, '1 semi or feedback harmonic written as plain notes'],
    ['pick slides', `5.3{psu}.4 0.6.4 0.6.4 0.6.4`, '1 pick slide left out'],
    ['notes past the last fret', `30.3.4 0.6.4 0.6.4 0.6.4`, '1 note above the last fret was left out'],
    ['a bar too short', `0.6.4 0.6.4`, '1 bar with the wrong length was padded or cut to fit'],
    ['a bar too long', `0.6.2 0.6.2 0.6.2`, '1 bar with the wrong length was padded or cut to fit'],
    ['an incomplete triplet', `0.6{tu 3}.8 0.6{tu 3}.8 0.6.4 0.6.4 0.6.4`, '1 incomplete tuplet group written as plain notes'],
  ];
  for (const [name, bar, warning] of cases) {
    test(name, () => {
      const { song, warnings } = guitarBar(bar);
      expect(warnings).toEqual([warning]);
      expect(validate(song).ok).toBe(true);
    });
  }

  test('counts add up, and the wording follows the count', () => {
    const { warnings } = scoreToSong(tex(`${GUITAR}30.3.4 31.2.4 0.6.4 0.6.4 | 0.6.4 |`));
    expect(warnings).toEqual(['2 notes above the last fret were left out', '1 bar with the wrong length was padded or cut to fit']);
  });

  test('a note past the last fret leaves a rest; the rest of the bar is kept', () => {
    expect(beatsOf(guitarBar('30.3.4 0.6.4 0.6.4 0.6.4').song)).toEqual([
      { d: 4, rest: true },
      { d: 4, notes: [{ s: 6, f: 0 }] },
      { d: 4, notes: [{ s: 6, f: 0 }] },
      { d: 4, notes: [{ s: 6, f: 0 }] },
    ]);
  });

  test('a short bar is padded with rests at the end, a long one cut', () => {
    expect(beatsOf(guitarBar('0.6.4 0.6.4').song)).toEqual([
      { d: 4, notes: [{ s: 6, f: 0 }] },
      { d: 4, notes: [{ s: 6, f: 0 }] },
      { d: 2, rest: true },
    ]);
    expect(beatsOf(guitarBar('0.6.2 0.6.2 0.6.2').song)).toEqual([
      { d: 2, notes: [{ s: 6, f: 0 }] },
      { d: 2, notes: [{ s: 6, f: 0 }] },
    ]);
  });

  test('an incomplete triplet loses its tuplet, not its notes', () => {
    expect(beatsOf(guitarBar('0.6{tu 3}.8 0.6{tu 3}.8 0.6.4 0.6.4 0.6.4').song).map((b) => [b.d, b.tuplet])).toEqual([
      [8, undefined],
      [8, undefined],
      [4, undefined],
      [4, undefined],
      [4, undefined],
    ]);
  });

  test('a track with a string count Song JSON has no kind for is left out', () => {
    const { song, warnings } = scoreToSong(
      tex(
        `\\title "T"\n\\track "Uke"\n\\staff {tabs}\n\\tuning (E4 B3 G3)\n\\ts (4 4) 0.1.1 |\n\\track "Gtr"\n\\staff {tabs}\n\\tuning (E4 B3 G3 D3 A2 E2)\n0.1.1 |`,
      ),
    );
    expect(song.tracks.map((t) => t.name)).toEqual(['Gtr']);
    expect(warnings).toEqual(["1 track left out (a string count Song JSON doesn't support, or more than 8 tracks)"]);
  });

  test('only the first staff of a track is imported', () => {
    const { song, warnings } = scoreToSong(tex(`${GUITAR}0.1.1 |\n\\staff {score}\n\\tuning (E4 B3 G3 D3 A2 E2)\n5.1.1 |`));
    expect(beatsOf(song)[0]!.notes).toEqual([{ s: 1, f: 0 }]);
    expect(warnings).toEqual(['1 track has more than one staff; only the first is imported']);
  });

  test('capo and keys tracks', () => {
    const capo = scoreToSong(
      tex(`\\title "T"\n\\track "Gtr"\n\\staff {tabs}\n\\tuning (E4 B3 G3 D3 A2 E2)\n\\capo 3\n\\ts (4 4) 0.6.1 |`),
    ).song;
    expect(capo.tracks[0]!.capo).toBe(3);
    const keys = scoreToSong(tex(`\\title "T"\n\\track "Keys"\n\\staff {score}\n\\instrument 0\n\\ts (4 4) C4.4 E4.4 G4.2 |`)).song;
    expect(keys.tracks[0]!.kind).toBe('keys');
    expect(beatsOf(keys, 'keys').map((b) => b.pitches)).toEqual([['C4'], ['E4'], ['G4']]);
  });
});

describe('files that cannot be imported', () => {
  test('no track Song JSON can hold', () => {
    const score = tex(`\\title "T"\n\\track "Uke"\n\\staff {tabs}\n\\tuning (E4 B3 G3)\n\\ts (4 4) 0.1.1 |`);
    expect(() => scoreToSong(score)).toThrow(ImportError);
    expect(() => scoreToSong(score)).toThrow(/none of the tracks can be imported/);
  });
});
