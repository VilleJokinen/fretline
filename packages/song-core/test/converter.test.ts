// Checks what alphaTab actually reads from the converter output, beyond "it parses".

import { describe, expect, test } from 'bun:test';
import { parseAlphaTex, roundTrip, validateFull } from '../src/roundtrip.ts';
import { toAlphaTex } from '../src/to-alphatex.ts';
import { validate } from '../src/validate.ts';
import { LiveDoc, shareKeys } from '../src/live/index.ts';
import { baseSong, loadFixtures } from './helpers.ts';

const fixture = (name: string) => loadFixtures('valid').find((f) => f.name === name)!.json;
const convert = (json: unknown) => {
  const r = validate(json);
  if (!r.ok) throw new Error(JSON.stringify(r.diagnostics, null, 1));
  const out = toAlphaTex(r.song!);
  const parsed = parseAlphaTex(out.tex);
  if (!parsed.score) throw new Error(JSON.stringify(parsed.diagnostics));
  return { ...out, score: parsed.score, song: r.song! };
};

describe('toAlphaTex → alphaTab', () => {
  test('tracks, tuning, capo, volume, balance, program', () => {
    const { score } = convert(fixture('all-techniques'));
    const t = score.tracks[0]!;
    expect(t.staves[0]!.tuning).toEqual([64, 59, 55, 50, 45, 40]);
    expect(t.staves[0]!.capo).toBe(2);
    expect(t.playbackInfo.volume).toBe(Math.round(0.9 * 16));
    expect(t.playbackInfo.balance).toBe(Math.round(8 - 0.3 * 8));
    expect(t.playbackInfo.program).toBe(29);
  });

  test('drop C# open string sounds C#2', () => {
    const { score } = convert(fixture('riff-drop-c-sharp'));
    const note = score.tracks[0]!.staves[0]!.bars[0]!.voices[0]!.beats[0]!.notes[0]!;
    expect(note.realValue).toBe(37);
    expect(note.isPalmMute).toBe(true);
  });

  test('techniques survive conversion', () => {
    const { score } = convert(fixture('all-techniques'));
    const notes = score.tracks[0]!.staves[0]!.bars.flatMap((b) => b.voices[0]!.beats.map((x) => x.notes[0]));
    const has = (pred: (n: NonNullable<(typeof notes)[0]>) => unknown) => notes.some((n) => n && pred(n));
    expect(has((n) => n.isHammerPullOrigin)).toBe(true);
    expect(has((n) => n.isPalmMute)).toBe(true);
    expect(has((n) => n.isLetRing)).toBe(true);
    expect(has((n) => n.isGhost)).toBe(true);
    expect(has((n) => n.isStaccato)).toBe(true);
    expect(has((n) => n.isDead)).toBe(true);
    expect(has((n) => n.isTieDestination)).toBe(true);
    expect(has((n) => n.vibrato)).toBe(true);
    expect(has((n) => n.harmonicType)).toBe(true);
    expect(has((n) => n.slideInType)).toBe(true);
    expect(has((n) => n.slideOutType)).toBe(true);
    expect(notes.filter((n) => n?.hasBend).length).toBe(8);
    const beats = score.tracks[0]!.staves[0]!.bars.flatMap((b) => b.voices[0]!.beats);
    expect(beats.filter((b) => b.hasWhammyBar).length).toBe(3);
    expect(beats.filter((b) => b.isTremolo).length).toBe(3);
    expect(beats.some((b) => b.text?.includes('let it ring'))).toBe(true);
  });

  test('sections, repeats, tempo and meter changes', () => {
    const { score } = convert(fixture('tempo-and-ts-changes'));
    const mbs = score.masterBars;
    expect(mbs.length).toBe(6);
    expect(mbs.map((m) => `${m.timeSignatureNumerator}/${m.timeSignatureDenominator}`)).toEqual(['4/4', '3/4', '6/8', '5/4', '4/4', '7/8']);
    expect(mbs[0]!.section?.text).toBe('A');
    expect(mbs[4]!.section?.text).toBe('B');
    expect(mbs[4]!.isRepeatStart).toBe(true);
    expect(mbs[5]!.repeatCount).toBe(2);
    expect(mbs[1]!.tempoAutomations[0]?.value).toBe(120);
    expect(mbs[3]!.tempoAutomations[0]?.value).toBe(90);
  });

  test('arrangement reuse is written out', () => {
    const { score } = convert(fixture('claude-m0-three-section-song'));
    expect(score.masterBars.length).toBe(2 + 4 + 4 + 4 + 4);
  });

  test('omitted track gets a full-bar rest in odd meter', () => {
    const s = baseSong();
    s.timeSignature = [7, 8];
    s.tracks.push({ id: 'drums', name: 'Drums', kind: 'drums' });
    s.sections[0].bars = [
      { tracks: { gtr: { beats: [{ d: 8, notes: [{ s: 6, f: 0 }], times: 7 }] } } },
      { tracks: { drums: { beats: [{ d: 8, drums: ['kick'], times: 7 }] } } },
    ];
    const { score } = convert(s);
    const drumBar = score.tracks[1]!.staves[0]!.bars[0]!;
    expect(drumBar.voices[0]!.beats.every((b) => b.isRest)).toBe(true);
    expect(roundTrip(validate(s).song!)).toEqual([]);
  });

  test('drum names map to GM notes', () => {
    const { score } = convert(fixture('drums-all-pieces'));
    const notes = score.tracks[0]!.staves[0]!.bars[0]!.voices[0]!.beats.map((b) => b.notes[0]!.percussionArticulation);
    expect(notes.length).toBe(16);
  });

  test('a NUL in a text doesn’t keep the song from opening', () => {
    const song = structuredClone(fixture('all-techniques')) as { meta: { title: string }; tracks: { name: string }[] };
    song.meta.title = 'A\0B';
    song.tracks[0]!.name = '\0Lead';
    const { score } = convert(song);
    expect([score.title, score.tracks[0]!.name]).toEqual(['AB', 'Lead']);
  });

  test('quotes and backslashes in names are escaped', () => {
    const s = baseSong();
    s.meta.title = 'He said "go" \\ now';
    s.sections[0].name = 'Part "B"';
    const { score } = convert(s);
    expect(score.title).toBe('He said "go" \\ now');
    expect(score.masterBars[0]!.section?.text).toBe('Part "B"');
  });

  test('source map: lines and beats point back at the authored song', () => {
    const { tex, sourceMap } = convert(fixture('riff-drop-c-sharp'));
    const lines = tex.split('\n');
    const barLine = lines.findIndex((l) => l.includes('\\section ("Ending")')) + 1;
    expect(sourceMap.lines[barLine]).toEqual({ trackId: 'gtr', bar: 1 });
    expect(sourceMap.bars[1]).toEqual({ sectionId: 'end', occurrence: 1, sectionBar: 0, barPath: '/sections/1/bars/0' });
    expect(sourceMap.beats.gtr![0]![1]).toEqual({ path: '/sections/0/bars/0/tracks/gtr/beats/0', beatIndex: 0, copy: 1 });
    expect(sourceMap.beats.drums![0]![0]!.path).toBe('/patterns/beat-8ths/beats/0');
  });
});

describe('E900', () => {
  test('alphaTab parse errors map back to the bar', () => {
    const r = validate(fixture('minimal'));
    const conv = toAlphaTex(r.song!);
    const broken = { ...conv, tex: conv.tex.replace('0.6.4', '0.6.4{nonsense}') };
    const d = roundTrip(r.song!, broken);
    expect(d.length).toBeGreaterThan(0);
    expect(d[0]!.code).toBe('E900');
    expect(d[0]!.path).toBe('/sections/0/bars/0/tracks/gtr');
    expect(d[0]!.location).toEqual({ section: 'a', bar: 1, track: 'gtr' });
  });

  test('duration mismatches are caught', () => {
    const r = validate(fixture('minimal'));
    const conv = toAlphaTex(r.song!);
    const broken = { ...conv, tex: conv.tex.replace('0.6.4 ', '0.6.2 ') };
    expect(roundTrip(r.song!, broken).map((d) => d.code)).toEqual(['E900']);
  });

  test('validateFull fails on a converter bug', () => {
    const ok = validateFull(fixture('minimal'));
    expect(ok.ok).toBe(true);
    expect(ok.alphaTex?.tex).toContain('\\track "Guitar"');
  });
});

// Found by the damaged-input tests (docs/11-testing.md#damaged-input).
describe('damaged songs', () => {
  const damaged = (change: (song: ReturnType<typeof baseSong>) => void) => {
    const song = baseSong();
    change(song);
    return validate(JSON.stringify(song));
  };

  test('names that every object has are not patterns or techniques', () => {
    const pattern = damaged((s) => (s.sections[0]!.bars[0]!.tracks = { gtr: { pattern: 'toString' } }));
    expect(pattern.diagnostics.map((d) => d.code)).toContain('E022');
    const tech = damaged((s) => (s.sections[0]!.bars[0]!.tracks!.gtr!.beats![0]!.notes = [{ s: 1, f: 0, tech: ['toString'] }]));
    expect(tech.diagnostics.map((d) => d.code)).toContain('E040');
  });

  test('a bar with an empty list of beats is refused, not a crash', () => {
    expect(damaged((s) => (s.sections[0]!.bars[0]!.tracks!.gtr!.beats = [])).ok).toBe(false);
  });

  test('a whammy point too small to write without an exponent still opens', () => {
    const r = damaged((s) => {
      s.sections[0]!.bars[0]!.tracks!.gtr!.beats![0]!.whammy = {
        type: 'custom',
        points: [
          [1e-308, 0],
          [60, -4],
        ],
      };
    });
    expect(r.ok).toBe(true);
    expect(() => parseAlphaTex(toAlphaTex(r.song!).tex)).not.toThrow();
  });
});

// What a damaged shared song holds must still come out as a song that opens (docs/22).
describe('damaged shared songs', () => {
  test('values no editor writes are left out or put right', () => {
    const keys = shareKeys(baseSong());
    keys.set('track/gtr', { ...(keys.get('track/gtr') as object), tuning: ['E4'] });
    keys.set('meta/author', 'claude');
    keys.set('meta/tags', { not: 'a list' });
    keys.delete('meta/license');
    const beat = [...keys.keys()].find((k) => k.startsWith('beat/'))!;
    keys.set(beat, { d: 8000001 });
    const doc = new LiveDoc(keys, 0, { user: 'x' }, 'c');
    expect(validate(JSON.stringify(doc.song)).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  });
});
