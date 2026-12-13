import { describe, expect, test } from 'bun:test';
import { EditError } from '../src/edit/types.ts';
import { findPedal, harmonizeLine, hasNotesIn, scaleStep, trackPitches, voiceName, scaleOf, parseKey } from '../src/harmony/index.ts';
import type { Beat, Note, Song, Track } from '../src/schema.ts';
import { pitchName } from '../src/tuning.ts';
import { validate } from '../src/validate.ts';

// ── Builders ────────────────────────────────────────────────────────────────────────────────
// A guitar bar is space-separated beats: "1:5/8" = string 1 fret 5 as an eighth, "3:7h/8" adds a
// technique, "2:x/8" a dead note, "r/4" a rest, "1:7~/4" a tie, "2:8b/4" a full bend.

const STD = ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'];

function gbeats(bar: string): Beat[] {
  return bar
    .trim()
    .split(/\s+/)
    .map((tok) => {
      const [body, d] = tok.split('/');
      if (body === 'r') return { d: Number(d), rest: true };
      const notes = body!.split('+').map((n): Note => {
        const m = /^(\d+):(x|\d+)(h|sl|pm|v)?(~)?(b)?$/.exec(n)!;
        const note: Note = { s: Number(m[1]), f: m[2] === 'x' ? 'x' : Number(m[2]) };
        if (m[3]) note.tech = [m[3]];
        if (m[4]) note.tie = true;
        if (m[5]) note.bend = { type: 'full' };
        return note;
      });
      return { d: Number(d), notes };
    });
}

function gsong(parts: Record<string, string[]>, opts: { key?: string; sections?: number[]; extraTracks?: number } = {}): Song {
  const ids = Object.keys(parts);
  const n = Math.max(...Object.values(parts).map((b) => b.length));
  const cuts = opts.sections ?? [n];
  const tracks: Track[] = ids.map((id) => ({ id, name: id, kind: 'guitar', tuning: STD }));
  for (let i = 0; i < (opts.extraTracks ?? 0); i++) tracks.push({ id: `x${i}`, name: `X${i}`, kind: 'guitar', tuning: STD });
  let at = 0;
  const s: Song = {
    format: 'fretline.song',
    version: 1,
    meta: { title: 'Harmonize test', author: 'user' },
    tempo: 120,
    timeSignature: [4, 4],
    tracks,
    sections: cuts.map((len, k) => {
      const bars = Array.from({ length: len }, (_, i) => ({
        tracks: Object.fromEntries(ids.filter((id) => parts[id]![at + i]).map((id) => [id, { beats: gbeats(parts[id]![at + i]!) }])),
      }));
      at += len;
      return { id: `s${k}`, name: `S${k}`, bars };
    }),
  };
  if (opts.key) s.key = opts.key;
  return s;
}

const names = (s: Song, track: string) => trackPitches(s, track).map((b) => b.notes.map((n) => pitchName(n.midi)).join('+'));
const errors = (s: Song) => validate(s).diagnostics.filter((d) => d.severity === 'error');

// A minor (C major notes): A B C D E F G on strings 1–3.
const AM_LINE = ['3:2/4 2:0/4 2:1/4 2:3/4', '1:0/4 1:1/4 1:3/4 1:5/4'];

describe('scale steps', () => {
  const c = scaleOf(parseKey('C')!);
  test('3rds are major or minor by where they fall', () => {
    expect(scaleStep(60, 2, c)).toBe(64); // C → E
    expect(scaleStep(62, 2, c)).toBe(65); // D → F
    expect(scaleStep(71, 2, c)).toBe(74); // B → D, over the octave
    expect(scaleStep(64, -2, c)).toBe(60); // E → C below
    expect(scaleStep(60, -2, c)).toBe(57); // C → A below
    expect(scaleStep(60, 7, c)).toBe(72); // octave
    expect(scaleStep(61, 2, c)).toBeNull(); // C# isn't in C
  });
  test('voice names', () => {
    expect(voiceName({})).toBe('Harmony (3rds)');
    expect(voiceName({ interval: 6, direction: 'below' })).toBe('Harmony (6ths below)');
    expect(voiceName({ interval: 8 })).toBe('Harmony (octaves)');
    expect(voiceName({ semitones: 7 })).toBe('Harmony (+7 st)');
  });
  test('pedal tones', () => {
    expect(findPedal([40, 47, 40, 48, 40, 50, 40, 52])).toBe(40);
    expect(findPedal([60, 62, 64, 65, 67, 69])).toBeNull();
  });
});

describe('harmonizeLine', () => {
  test('3rds above in A minor, on a new track that mirrors the source', () => {
    const s = gsong({ lead: AM_LINE }, { key: 'Am' });
    const r = harmonizeLine(s, { source: 'lead' });
    expect(errors(r.song)).toEqual([]);
    expect(r.created).toHaveLength(1);
    const t = r.song.tracks.find((x) => x.id === r.tracks[0])!;
    expect(t).toMatchObject({ name: 'Harmony (3rds)', kind: 'guitar', role: 'lead', tuning: STD });
    expect(t.pan).toBeDefined();
    expect(names(r.song, t.id)).toEqual(['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5']);
    expect(r.keys).toEqual([{ sectionId: 's0', key: 'Am', source: 'song' }]);
    expect(r.warnings.filter((w) => w.code === 'W115')).toEqual([]);
  });

  test('6ths below, 5ths and 4ths above in a major key', () => {
    const line = ['2:1/4 2:3/4 1:0/4 1:1/4']; // C D E F, C major
    const s = gsong({ lead: line }, { key: 'C' });
    const six = harmonizeLine(s, { source: 'lead', voices: [{ interval: 6, direction: 'below' }] });
    expect(names(six.song, six.tracks[0]!)).toEqual(['E3', 'F3', 'G3', 'A3']);
    const five = harmonizeLine(s, { source: 'lead', voices: [{ interval: 5 }] });
    expect(names(five.song, five.tracks[0]!)).toEqual(['G4', 'A4', 'B4', 'C5']);
    const four = harmonizeLine(s, { source: 'lead', voices: [{ interval: 4 }] });
    expect(names(four.song, four.tracks[0]!)).toEqual(['F4', 'G4', 'A4', 'B4']);
  });

  test('a key override changes the 3rds; harmonic minor raises the 7th', () => {
    const s = gsong({ lead: ['1:0/4 1:2/4 1:3/4 1:5/4'] }); // E F# G A
    const em = harmonizeLine(s, { source: 'lead', key: 'Em' });
    expect(names(em.song, em.tracks[0]!)).toEqual(['G4', 'A4', 'B4', 'C5']);
    const d = harmonizeLine(s, { source: 'lead', key: 'D' });
    expect(names(d.song, d.tracks[0]!)).toEqual(['G4', 'A4', 'B4', 'C#5']);
    expect(() => harmonizeLine(s, { source: 'lead', key: 'H minor' })).toThrow(EditError);
    // A harmonic: G# in the scale, so E's 3rd above is G#.
    const ah = harmonizeLine(s, { source: 'lead', key: 'A harmonic minor', voices: [{ interval: 3 }] });
    expect(names(ah.song, ah.tracks[0]!)[0]).toBe('G#4');
  });

  test('a chromatic passing note moves in parallel, or rests', () => {
    const s = gsong({ lead: ['2:1/4 2:2/4 2:3/4 1:0/4'] }, { key: 'C' }); // C C# D E
    const par = harmonizeLine(s, { source: 'lead' });
    expect(names(par.song, par.tracks[0]!)).toEqual(['E4', 'F4', 'F4', 'G4']);
    const rest = harmonizeLine(s, { source: 'lead', chromatic: 'rest' });
    expect(names(rest.song, rest.tracks[0]!)).toEqual(['E4', 'F4', 'G4']);
  });

  test('a fixed semitone voice ignores the scale', () => {
    const s = gsong({ lead: ['2:1/4 2:3/4 1:0/4 1:1/4'] }, { key: 'C' });
    const r = harmonizeLine(s, { source: 'lead', voices: [{ semitones: 7, direction: 'below' }] });
    expect(names(r.song, r.tracks[0]!)).toEqual(['F3', 'G3', 'A3', 'A#3']);
  });

  test('pedal tones are doubled, the moving notes harmonized', () => {
    // Low E pedal with notes on top, E minor.
    const riff = ['6:0/8 4:2/8 6:0/8 4:4/8 6:0/8 4:5/8 6:0/8 4:4/8'];
    const s = gsong({ lead: riff }, { key: 'Em' });
    const r = harmonizeLine(s, { source: 'lead' });
    expect(names(r.song, r.tracks[0]!)).toEqual(['E2', 'G3', 'E2', 'A3', 'E2', 'B3', 'E2', 'A3']);
    const off = harmonizeLine(s, { source: 'lead', keepPedalTones: false });
    expect(names(off.song, off.tracks[0]!)[0]).toBe('G2');
  });

  test('a phrase that runs off the neck flips an octave as a whole', () => {
    // High notes at the top of a 22-fret neck: a 3rd above would go past fret 22 on string 1.
    const s = gsong({ lead: ['1:19/4 1:20/4 1:22/4 r/4'] }, { key: 'C' }); // B5 C6 D6
    s.tracks[0]!.frets = 22;
    const r = harmonizeLine(s, { source: 'lead' });
    expect(names(r.song, r.tracks[0]!)).toEqual(['D5', 'E5', 'F5']);
    expect(r.dropped).toBe(0);
  });

  test('bends are recomputed: a half-step bend from B to C becomes a whole step from D to E', () => {
    const s = gsong({ lead: ['3:4b/4 r/4 r/2'] }, { key: 'C' }); // B3
    s.sections[0]!.bars[0]!.tracks!.lead!.beats![0]!.notes![0]!.bend = { type: 'half' };
    const r = harmonizeLine(s, { source: 'lead' });
    const harm = trackPitches(r.song, r.tracks[0]!);
    expect(pitchName(harm[0]!.notes[0]!.midi)).toBe('D4');
    expect(harm[0]!.notes[0]!.bend).toEqual({ type: 'full' });
  });

  test('a hammer-on pair stays on one string; ties and techniques carry over', () => {
    const s = gsong({ lead: ['2:5h/8 2:6/8 2:8pm/4 2:8~/4 2:x/4'] }, { key: 'C' }); // E F G G(tied) x
    const r = harmonizeLine(s, { source: 'lead' });
    expect(errors(r.song)).toEqual([]);
    const beats = r.song.sections[0]!.bars[0]!.tracks![r.tracks[0]!]!.beats!;
    const [a, b, c, d, e] = beats;
    expect(a!.notes![0]!.tech).toEqual(['h']);
    expect(a!.notes![0]!.s).toBe(b!.notes![0]!.s);
    expect(c!.notes![0]!.tech).toEqual(['pm']);
    expect(d!.notes![0]!.tie).toBe(true);
    expect(d!.notes![0]!.s).toBe(c!.notes![0]!.s);
    expect(e!.notes![0]!.f).toBe('x');
    expect(names(r.song, r.tracks[0]!)).toEqual(['G4', 'A4', 'B4', 'B4']);
  });

  test('a partial selection writes only those beats; the rest of the new track rests', () => {
    const s = gsong({ lead: AM_LINE }, { key: 'Am' });
    const r = harmonizeLine(s, { source: 'lead', range: { trackId: 'lead', from: { bar: 0, beat: 2 }, to: { bar: 1, beat: 1 } } });
    expect(errors(r.song)).toEqual([]);
    expect(names(r.song, r.tracks[0]!)).toEqual(['E4', 'F4', 'G4', 'A4']);
    const bar0 = r.song.sections[0]!.bars[0]!.tracks![r.tracks[0]!]!.beats!;
    expect(bar0[0]!.rest).toBe(true);
  });

  test('an existing target: refused when it has notes unless overwrite; overwrite replaces only the range', () => {
    const s = gsong({ lead: AM_LINE, rhythm: ['5:0/1', '5:0/1'] }, { key: 'Am' });
    expect(hasNotesIn(s, 'rhythm', { fromBar: 1, toBar: 1 }, 'lead')).toEqual([1]);
    expect(() => harmonizeLine(s, { source: 'lead', target: { track: 'rhythm' } })).toThrow(/bars 1–2/);
    const r = harmonizeLine(s, { source: 'lead', range: { fromBar: 1, toBar: 1 }, target: { track: 'rhythm', overwrite: true } });
    expect(r.created).toEqual([]);
    expect(r.overwritten).toBe(1);
    expect(names(r.song, 'rhythm')).toEqual(['A2', 'G4', 'A4', 'B4', 'C5']);
    expect(r.song.tracks).toHaveLength(2);
  });

  test('an empty existing track needs no overwrite', () => {
    const s = gsong({ lead: AM_LINE, empty: [] }, { key: 'Am' });
    const r = harmonizeLine(s, { source: 'lead', target: { track: 'empty' } });
    expect(names(r.song, 'empty')).toHaveLength(8);
  });

  test('refusals: the melody track itself, a full song, no notes', () => {
    const s = gsong({ lead: AM_LINE }, { key: 'Am' });
    expect(() => harmonizeLine(s, { source: 'lead', target: { track: 'lead', overwrite: true } })).toThrow(EditError);
    const full = gsong({ lead: AM_LINE }, { key: 'Am', extraTracks: 7 });
    expect(() => harmonizeLine(full, { source: 'lead' })).toThrow(/at most 8 tracks/);
    expect(() => harmonizeLine(gsong({ lead: ['r/1'] }), { source: 'lead' })).toThrow(/No notes/);
  });

  test('two voices write two tracks (three-part harmony)', () => {
    const s = gsong({ lead: AM_LINE }, { key: 'Am' });
    const r = harmonizeLine(s, { source: 'lead', voices: [{ interval: 3 }, { interval: 5 }] });
    expect(r.created).toHaveLength(2);
    expect(names(r.song, r.tracks[1]!)).toEqual(['E4', 'F4', 'G4', 'A4', 'B4', 'C5', 'D5', 'E5']);
    expect(r.song.tracks.find((t) => t.id === r.tracks[0])!.pan).toBe(-r.song.tracks.find((t) => t.id === r.tracks[1])!.pan!);
  });

  test('clashes on strong beats are flagged, and chord aware moves them to a chord tone', () => {
    // C major, chord label C on beat 1; melody D on the downbeat: its 3rd above is F, a minor 2nd from E.
    const s = gsong({ lead: ['2:3/2 2:1/2'] }, { key: 'C' });
    s.sections[0]!.bars[0]!.tracks!.lead!.beats![0]!.chord = 'C';
    const r = harmonizeLine(s, { source: 'lead' });
    expect(r.warnings.map((w) => w.code)).toEqual(['W114']);
    expect(r.warnings[0]!.path).toMatch(/\/beats\/0\/notes\/0$/);
    const aware = harmonizeLine(s, { source: 'lead', chordAware: true });
    expect(aware.warnings).toEqual([]);
    expect(names(aware.song, aware.tracks[0]!)[0]).toBe('E4');
  });

  test('a key change between sections uses each section key', () => {
    const s = gsong({ lead: ['1:2/4 1:4/4 r/2', '1:2/4 1:4/4 r/2'] }, { sections: [1, 1] }); // F# G#
    s.sections[0]!.key = 'E';
    s.sections[1]!.key = 'D';
    const r = harmonizeLine(s, { source: 'lead' });
    expect(names(r.song, r.tracks[0]!)).toEqual(['A4', 'B4', 'A4', 'B4']);
    // In D, G# isn't in the scale: parallel with the F#'s 3rd.
    expect(r.keys.map((k) => k.key)).toEqual(['E', 'D']);
  });

  test('a section the arrangement plays twice is written once', () => {
    const s = gsong({ lead: AM_LINE, empty: [] }, { key: 'Am' });
    s.arrangement = ['s0', 's0'];
    const r = harmonizeLine(s, { source: 'lead', target: { track: 'empty' } });
    expect(errors(r.song)).toEqual([]);
    expect(r.overwritten).toBe(0);
    expect(names(r.song, 'empty')).toHaveLength(16);
  });

  test('every valid fixture with a guitar track harmonizes without breaking', async () => {
    const { loadFixtures } = await import('./helpers.ts');
    for (const f of loadFixtures('valid')) {
      const song = f.json as Song;
      const g = song.tracks.find((t) => t.kind === 'guitar');
      if (!g || song.tracks.length >= 8) continue;
      try {
        const r = harmonizeLine(song, { source: g.id });
        expect(errors(r.song)).toEqual([]);
      } catch (e) {
        expect(e).toBeInstanceOf(EditError);
        expect(String(e)).toMatch(/No notes/);
      }
    }
  });
});
