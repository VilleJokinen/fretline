import { describe, expect, test } from 'bun:test';
import { EditError, trackPitches, writtenBars, type Song } from '@fretline/song-core';
import { EditorSession } from '../src/editor/editor.ts';
import { barsOf, describeVoice, harmonize, refinePrompt, type HarmonizeRequest } from '../src/editor/harmonize.ts';

const STD = ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'];
// C major: C D E F on string 2 (frets 1 3 5 6 → C4 D4 E4 F4), two bars.
const bar = (frets: number[]) => ({ tracks: { lead: { beats: frets.map((f) => ({ d: 4, notes: [{ s: 2, f }] })) } } });

const song = (extra: Partial<Song> = {}): Song => ({
  format: 'fretline.song',
  version: 1,
  meta: { title: 'Harmonize' },
  tempo: 100,
  timeSignature: [4, 4],
  key: 'C',
  tracks: [
    { id: 'lead', name: 'Lead', kind: 'guitar', tuning: STD },
    { id: 'rhythm', name: 'Rhythm', kind: 'guitar', tuning: STD },
  ],
  sections: [{ id: 's', name: 'A', bars: [bar([1, 3, 5, 6]), bar([6, 5, 3, 1])] }],
  ...extra,
});

const req = (o: Partial<HarmonizeRequest> = {}): HarmonizeRequest => ({
  source: 'lead',
  range: null,
  voice: { interval: 3 },
  target: { new: true },
  keys: {},
  chords: [],
  chordAware: false,
  keepPedalTones: true,
  save: false,
  ...o,
});

describe('harmonize (dialog logic)', () => {
  test('a 3rd above on a new track', () => {
    const o = harmonize(song(), req());
    expect(o.trackName).toBe('Harmony (3rds)');
    expect(o.song.tracks).toHaveLength(3);
    const notes = trackPitches(o.song, o.track).map((b) => b.notes[0]!.midi);
    expect(notes.slice(0, 4)).toEqual([64, 65, 67, 69]); // E F G A over C D E F
    expect(o.message).toContain('bars 1–2');
  });

  test('other intervals and directions', () => {
    const o = harmonize(song(), req({ voice: { interval: 5, direction: 'below' } }));
    expect(
      trackPitches(o.song, o.track)
        .map((b) => b.notes[0]!.midi)
        .slice(0, 2),
    ).toEqual([53, 55]); // F G under C D
    expect(describeVoice({ interval: 5, direction: 'below' })).toBe('a 5th below');
    expect(describeVoice({ interval: 3 })).toBe('a 3rd above');
    expect(describeVoice({ interval: 8 })).toBe('an octave above');
  });

  test('refuses an existing track with notes unless overwrite is set, which the dialog always sets after asking', () => {
    const base = harmonize(song(), req({ target: { new: true } }));
    expect(() => harmonize(base.song, req({ target: { track: base.track } }))).toThrow(EditError);
    const over = harmonize(base.song, req({ voice: { interval: 5 }, target: { track: base.track, overwrite: true } }));
    expect(over.result.overwritten).toBeGreaterThan(0);
    expect(over.message).toContain('Replaced');
  });

  test('a corrected key steers the harmony; saving writes it, not saving leaves the song alone', () => {
    const noKey = song({ key: undefined });
    const a = harmonize(noKey, req({ keys: { s: 'A minor' } }));
    expect(a.song.sections[0]!.key).toBeUndefined();
    const b = harmonize(noKey, req({ keys: { s: 'A minor' }, save: true }));
    expect(b.song.sections[0]!.key).toBe('A minor');
    // C D E F in A minor is the same notes as in C major: only the steering differs, so the line stays diatonic.
    expect(
      trackPitches(b.song, b.track)
        .map((x) => x.notes[0]!.midi)
        .slice(0, 4),
    ).toEqual([64, 65, 67, 69]);
  });

  test('corrected chords are labels on the melody only when saved', () => {
    const chords = [{ bar: 0, offset: 0, symbol: 'C' }];
    const kept = harmonize(song(), req({ chords, save: true }));
    expect(kept.song.sections[0]!.bars[0]!.tracks!.lead!.beats![0]!.chord).toBe('C');
    const temp = harmonize(song(), req({ chords, save: false }));
    expect(temp.song.sections[0]!.bars[0]!.tracks!.lead!.beats![0]!.chord).toBeUndefined();
  });

  test('a range limits it to those bars', () => {
    const s = song();
    const range = { trackId: 'lead', from: { bar: 1, beat: 0 }, to: { bar: 1, beat: 3 } };
    const o = harmonize(s, req({ range }));
    expect(barsOf(s, range)).toEqual({ fromBar: 1, toBar: 1 });
    expect(trackPitches(o.song, o.track).every((b) => b.bar === 1)).toBe(true);
    expect(o.message).toContain('bars 2–2');
  });

  test('one undo step through the editor session', () => {
    const s = song();
    const ed = new EditorSession(s, 'lead');
    const o = harmonize(s, req());
    ed.run({ kind: 'harmonize', song: o.song, firstChangedBar: o.firstChangedBar, message: o.message });
    expect(ed.song.tracks).toHaveLength(3);
    ed.run({ kind: 'undo' });
    expect(ed.song).toBe(s);
  });

  test('the refine prompt names the tracks, bars and the way to change them', () => {
    const s = song();
    const r = req();
    const p = refinePrompt(s, harmonize(s, r), r);
    expect(p).toContain('"Harmony (3rds)"');
    expect(p).toContain('a 3rd above');
    expect(p).toContain('get_selection');
    expect(p).toContain('patch_song');
    expect(writtenBars(s).length).toBe(2);
  });
});
