import { describe, expect, test } from 'bun:test';
import { addTrack, EditError, removeTrack, retuneTrack, setTrackProps } from '../src/edit/index.ts';
import type { Song } from '../src/schema.ts';
import { validate } from '../src/validate.ts';
import { baseSong } from './helpers.ts';

const ok = (s: Song) => expect(validate(s).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);

/** Standard-tuned guitar: bar 1 = E5 power chord (s6 f0, s5 f2), a dead note on s4, then B on s5 f2. */
function song(): Song {
  const s = baseSong();
  s.tracks.push({ id: 'bass', name: 'Bass', kind: 'bass', tuning: ['G2', 'D2', 'A1', 'E1'] });
  s.patterns = { root: { kind: 'bass', beats: [{ d: 1, notes: [{ s: 4, f: 0 }] }] } };
  s.sections[0].bars = [
    {
      tracks: {
        gtr: {
          beats: [
            {
              d: 2,
              notes: [
                { s: 6, f: 0 },
                { s: 5, f: 2 },
              ],
              chord: 'E5',
            },
            { d: 4, notes: [{ s: 4, f: 'x' }] },
            { d: 4, notes: [{ s: 5, f: 2 }] },
          ],
        },
        bass: { pattern: 'root' },
      },
    },
  ];
  return s;
}
const gtrBeats = (s: Song) => s.sections[0]!.bars[0]!.tracks!.gtr!.beats!;

describe('track ops', () => {
  test('add: empty track, unique id and name, tuning from the song', () => {
    const r = addTrack(song(), 'guitar');
    ok(r.song);
    expect(r.song.tracks[2]).toEqual({ id: 'guitar-2', name: 'Guitar 2', kind: 'guitar', tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'] });
    expect(r.trackId).toBe('guitar-2');
    expect(addTrack(song(), 'bass', { name: 'Low end' }).song.tracks[2]).toMatchObject({ id: 'low-end', tuning: ['G2', 'D2', 'A1', 'E1'] });
    expect(() => addTrack(song(), 'bass', { tuning: ['E1', 'A1', 'D2', 'G2'] })).toThrow(/higher than string/);
  });

  test('remove: its bars and the patterns only it used go; the last track stays', () => {
    const r = removeTrack(song(), 'bass');
    ok(r.song);
    expect(r.song.tracks.map((t) => t.id)).toEqual(['gtr']);
    expect(r.song.patterns).toBeUndefined();
    expect(r.song.sections[0]!.bars[0]!.tracks).not.toHaveProperty('bass');
    expect(() => removeTrack(r.song, 'gtr')).toThrow(EditError);
  });

  test('props: name, capo (0 removes), frets, role', () => {
    let s = setTrackProps(song(), 'gtr', { name: ' Lead ', capo: 2, role: 'lead' }).song;
    expect(s.tracks[0]).toMatchObject({ name: 'Lead', capo: 2, role: 'lead' });
    s = setTrackProps(s, 'gtr', { capo: 0, role: undefined }).song;
    expect(s.tracks[0]).not.toHaveProperty('capo');
    expect(s.tracks[0]).not.toHaveProperty('role');
    expect(() => setTrackProps(s, 'gtr', { capo: 13 })).toThrow(/0–12/);
    expect(() => setTrackProps(s, 'gtr', { frets: 12 })).not.toThrow();
  });

  test('retune keeping frets: same tab; fewer strings drop their notes', () => {
    const r = retuneTrack(song(), 'gtr', ['E4', 'B3', 'G3', 'D3', 'A2', 'D2'], 'frets', 'Drop D');
    ok(r.song);
    expect(gtrBeats(r.song)).toEqual(gtrBeats(song()));
    expect(r.song.tracks[0]).toMatchObject({ tuning: ['E4', 'B3', 'G3', 'D3', 'A2', 'D2'], tuningName: 'Drop D' });
    const bass = retuneTrack(song(), 'bass', ['G2', 'D2', 'A1', 'E1', 'B0'], 'frets');
    expect(bass.song.patterns?.root).toBeDefined(); // nothing to move: the pattern stays shared
  });

  test('retune keeping pitches: frets follow the tuning, notes with no room move string', () => {
    // Drop D: the low E (s6 f0) is now s6 f2; s5 stays.
    const r = retuneTrack(song(), 'gtr', ['E4', 'B3', 'G3', 'D3', 'A2', 'D2'], 'pitches');
    ok(r.song);
    expect(gtrBeats(r.song)[0]!.notes).toEqual([
      { s: 5, f: 2 },
      { s: 6, f: 2 },
    ]);
    expect(gtrBeats(r.song)[1]!.notes).toEqual([{ s: 4, f: 'x' }]);
    // Up a whole step (F# standard): the open low E is below every string, so it goes.
    const up = retuneTrack(song(), 'gtr', ['F#4', 'C#4', 'A3', 'E3', 'B2', 'F#2'], 'pitches');
    ok(up.song);
    expect(up.dropped).toBe(1); // E2 is below every string now
    expect(gtrBeats(up.song)[0]!.notes).toEqual([{ s: 5, f: 0 }]); // B2 = old s5 f2 = new open s5
  });

  test('keeping pitches, a note below its string moves to the closest free string', () => {
    const s = song();
    gtrBeats(s)[2] = {
      d: 4,
      notes: [
        { s: 1, f: 0 },
        { s: 2, f: 5 },
      ],
    }; // E4 on s1 and on s2
    const r = retuneTrack(s, 'gtr', ['F#4', 'C#4', 'A3', 'E3', 'B2', 'F#2'], 'pitches');
    ok(r.song);
    // Neither E4 fits on s1 (F#4): one takes s2 f3, the other the next free string, s3 f7.
    expect(gtrBeats(r.song)[2]!.notes).toEqual([
      { s: 2, f: 3 },
      { s: 3, f: 7 },
    ]);
  });

  test('retuning a track that shares a pattern gives it its own copy', () => {
    const s = song();
    s.tracks.push({ id: 'bass2', name: 'Bass 2', kind: 'bass', tuning: ['G2', 'D2', 'A1', 'E1'] });
    s.sections[0]!.bars[0]!.tracks!.bass2 = { pattern: 'root' };
    const r = retuneTrack(s, 'bass', ['G2', 'D2', 'A1', 'D1'], 'pitches');
    ok(r.song);
    expect(r.song.sections[0]!.bars[0]!.tracks!.bass).toEqual({ beats: [{ d: 1, notes: [{ s: 4, f: 2 }] }] });
    expect(r.song.sections[0]!.bars[0]!.tracks!.bass2).toEqual({ pattern: 'root' });
  });
});

describe('custom tunings', () => {
  test('retunes to a tuning that is no preset, keeping pitches, with a name or without', () => {
    const tuning = ['D4', 'A3', 'F3', 'C3', 'G2', 'C2'];
    const r = retuneTrack(song(), 'gtr', tuning, 'pitches', 'My open C');
    expect(r.song.tracks[0]).toMatchObject({ tuning, tuningName: 'My open C' });
    ok(r.song);
    const un = retuneTrack(r.song, 'gtr', tuning, 'frets');
    expect(un.song.tracks[0]!.tuningName).toBeUndefined();
  });
  test('refuses a pitch that is not one, and strings listed low to high', () => {
    expect(() => retuneTrack(song(), 'gtr', ['E4', 'B3', 'G3', 'D3', 'A2', 'H2'], 'frets')).toThrow(EditError);
    expect(() => retuneTrack(song(), 'gtr', ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'], 'frets')).toThrow(EditError);
  });
});
