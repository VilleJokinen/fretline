import { describe, expect, test } from 'bun:test';
import { newSong, type Song } from '@fretline/song-core';
import { changeWords, songChanges } from '../src/library/changes.ts';

const TUNING = ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'];
const base = (bars = 8): Song => {
  const s = newSong({ title: 'Song', kind: 'guitar', tuning: TUNING, tempo: 120, timeSignature: [4, 4], bars });
  s.sections[0]!.name = 'Verse';
  s.sections[0]!.bars.forEach((b, i) => (b.tracks = { gtr: { beats: [{ d: 1, notes: [{ s: 1, f: i }] }] } }));
  return s;
};
const changed = (edit: (s: Song) => void, from = base()): string[] => {
  const to = structuredClone(from);
  edit(to);
  return songChanges(from, to);
};
const note = (f: number) => ({ gtr: { beats: [{ d: 1 as const, notes: [{ s: 6, f }] }] } });

describe('what changed between two versions', () => {
  test('notes: which track, which bars, which part', () => {
    expect(changed((s) => [2, 3].forEach((i) => (s.sections[0]!.bars[i]!.tracks = note(9))))).toEqual(['Guitar in bars 3–4 of Verse']);
    expect(changed((s) => (s.sections[0]!.bars[4]!.tracks = note(9)))).toEqual(['Guitar in bar 5 of Verse']);
    expect(changed((s) => [0, 2, 3].forEach((i) => (s.sections[0]!.bars[i]!.tracks = note(9))))).toEqual([
      'Guitar in bars 1, 3–4 of Verse',
    ]);
    expect(changed((s) => [0, 2, 4, 6].forEach((i) => (s.sections[0]!.bars[i]!.tracks = note(9))))).toEqual([
      'Guitar in 4 bars between 1 and 7 of Verse',
    ]);
  });
  test('the same change on several tracks is one', () => {
    const two = base();
    two.tracks.push({ id: 'b', name: 'Bass', kind: 'bass', tuning: ['G2', 'D2', 'A1', 'E1'] });
    expect(
      changed((s) => (s.sections[0]!.bars[0]!.tracks = { ...note(9), b: { beats: [{ d: 1, notes: [{ s: 1, f: 1 }] }] } }), two),
    ).toEqual(['Guitar and Bass in bar 1 of Verse']);
  });
  test('bars that came or went', () => {
    expect(changed((s) => s.sections[0]!.bars.splice(2, 0, { tracks: note(20) }, { tracks: note(21) }))).toEqual([
      'added bars 3–4 of Verse',
    ]);
    expect(changed((s) => s.sections[0]!.bars.splice(7, 1))).toEqual(['removed bar 8 of Verse']);
    expect(changed((s) => s.sections[0]!.bars.splice(2, 1, { tracks: note(20) }, { tracks: note(21) }))).toEqual([
      'bars 3–4 of Verse',
      '1 bar longer',
    ]);
  });
  test('parts: a new one is not said again as its bars', () => {
    const chorus = { id: 'c', name: 'Chorus', bars: [{ tracks: note(20) }, { tracks: note(21) }] };
    expect(changed((s) => s.sections.push(chorus))).toEqual(['added the part Chorus, 2 bars']);
    expect(changed((s) => (s.sections[0]!.name = 'Riff'))).toEqual(['renamed Verse to Riff']);
    expect(changed((s) => (s.sections[0]!.repeat = 2))).toEqual(['Verse played 2×']);
  });
  test('tracks: a new one is not said again as its notes', () => {
    expect(
      changed((s) => {
        s.tracks.push({ id: 'b', name: 'Bass', kind: 'bass', tuning: ['G2', 'D2', 'A1', 'E1'] });
        s.sections[0]!.bars[0]!.tracks!.b = { beats: [{ d: 1, notes: [{ s: 1, f: 1 }] }] };
      }),
    ).toEqual(['added Bass']);
    expect(changed((s) => (s.tracks[0]!.name = 'Lead'))).toEqual(['renamed Guitar to Lead']);
    expect(changed((s) => (s.tracks[0]!.tuning = [...TUNING.slice(0, 5), 'D2']))).toEqual(['Guitar tuned to Drop D']);
    expect(changed((s) => (s.tracks[0]!.capo = 2))).toEqual(['capo 2 on Guitar']);
  });
  test('the song: name, speed, meter, and a bar’s own speed', () => {
    expect(changed((s) => ((s.meta.title = 'New'), (s.tempo = 140), (s.timeSignature = [3, 4])))).toEqual([
      'speed 120 to 140 BPM',
      'meter 4/4 to 3/4',
      'named “New”',
    ]);
    expect(changed((s) => (s.sections[0]!.bars[3]!.tempo = 90))).toEqual(['the speed in bar 4']);
  });
  test('only who saved it and when: nothing; written another way: said as that', () => {
    expect(changed((s) => Object.assign(s.meta, { revision: 9, updatedBy: 'claude', updatedAt: '2026-01-01' }))).toEqual([]);
    const four = base();
    four.sections[0]!.bars[0]!.tracks = { gtr: { beats: [{ d: 4, notes: [{ s: 1, f: 1 }], times: 4 }] } };
    const written = changed(
      (s) => (s.sections[0]!.bars[0]!.tracks!.gtr!.beats = Array.from({ length: 4 }, () => ({ d: 4 as const, notes: [{ s: 1, f: 1 }] }))),
      four,
    );
    expect(written).toEqual(['how it is written, not how it sounds']);
  });
});

test('the line has the first few', () => {
  expect(changeWords([])).toBe('Nothing in the song changed');
  expect(changeWords(['added Bass'])).toBe('Added Bass');
  expect(changeWords(['a', 'b', 'c', 'd'])).toBe('A; b; c; d');
  expect(changeWords(['a', 'b', 'c', 'd', 'e'])).toBe('A; b; c; and 2 more');
});
