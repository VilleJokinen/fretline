import { describe, expect, test } from 'bun:test';
import { expand, playedBarCount } from '../src/expand.ts';
import { validate } from '../src/validate.ts';
import { baseSong, loadFixtures } from './helpers.ts';

const parse = (json: unknown) => {
  const r = validate(json);
  if (!r.song) throw new Error(JSON.stringify(r.diagnostics));
  return r.song;
};

describe('expand', () => {
  test('played length = Σ bars × repeat over the arrangement', () => {
    for (const fx of loadFixtures('valid')) {
      const song = parse(fx.json);
      const byId = new Map(song.sections.map((s) => [s.id, s]));
      const order = song.arrangement ?? song.sections.map((s) => s.id);
      const want = order.reduce((n, id) => n + byId.get(id)!.bars.length * (byId.get(id)!.repeat ?? 1), 0);
      expect(expand(song).bars.length).toBe(want);
      expect(playedBarCount(song)).toBe(want);
    }
  });

  test('written order keeps repeats as signs', () => {
    const s = baseSong();
    s.sections[0].repeat = 3;
    s.sections[0].bars.push(structuredClone(s.sections[0].bars[0]));
    const bars = expand(parse(s), { unrollRepeats: false }).bars;
    expect(bars.length).toBe(2);
    expect(bars[0]!.repeatStart).toBe(true);
    expect(bars[1]!.repeatEnd).toBe(3);
  });

  test('times expands, chord only on the first copy', () => {
    const s = baseSong();
    s.sections[0].bars[0].tracks.gtr.beats = [{ d: 8, chord: 'E5', notes: [{ s: 6, f: 0 }], times: 8 }];
    const beats = expand(parse(s)).bars[0]!.tracks.gtr!.beats;
    expect(beats.length).toBe(8);
    expect(beats.filter((b) => b.chord).length).toBe(1);
    expect(beats.map((b) => b.src.copy)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(new Set(beats.map((b) => b.src.path)).size).toBe(1);
  });

  test('time signature follows written order, tempo follows played order', () => {
    const s = baseSong();
    s.sections[0].repeat = 2;
    s.sections[0].bars.push({ tempo: 90, timeSignature: [3, 4], tracks: { gtr: { beats: [{ d: 2, dots: 1, notes: [{ s: 6, f: 0 }] }] } } });
    const bars = expand(parse(s)).bars;
    expect(bars.map((b) => b.timeSignature.join('/'))).toEqual(['4/4', '3/4', '4/4', '3/4']);
    // The song's first bar starts at the song's tempo again on the repeat, as playback does.
    expect(bars.map((b) => b.tempo)).toEqual([120, 90, 120, 90]);
    expect(bars.map((b) => b.timeSignatureChanged)).toEqual([true, true, true, true]);
  });

  test('patterns resolve and point at the pattern', () => {
    const song = parse(loadFixtures('valid').find((f) => f.name === 'riff-drop-c-sharp')!.json);
    const drums = expand(song).bars[0]!.tracks.drums!;
    expect(drums.patternId).toBe('beat-8ths');
    expect(drums.beats[0]!.src.path).toBe('/patterns/beat-8ths/beats/0');
  });

  test('omitted track is absent from the bar', () => {
    const song = parse(loadFixtures('valid').find((f) => f.name === 'claude-m0-three-section-song')!.json);
    expect(expand(song).bars[0]!.tracks.drums).toBeUndefined();
  });
});
