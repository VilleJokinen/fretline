// A part played again after a different one (a repeat or a jump back) must play in its own time
// signature and tempo, not in those of the part before it. Sections are written in the order they
// are first played, so the importer writes them out where the carry-over would be wrong.
import { describe, expect, test } from 'bun:test';
import { parseAlphaTex, validateFull } from '../src/roundtrip.ts';
import { scoreToSong } from '../src/import-score.ts';
import { expand } from '../src/expand.ts';

const importTex = (body: string, tempo = 120) => {
  const parsed = parseAlphaTex(`\\tempo ${tempo}\n.\n${body}`);
  expect(parsed.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return scoreToSong(parsed.score!, { title: 't' });
};
/** Time signature and tempo of every bar as played. */
const played = (song: Parameters<typeof expand>[0]) => expand(song).bars.map((b) => `${b.timeSignature.join('/')}@${b.tempo}`);

describe('import: a part played again keeps its own time signature and tempo', () => {
  test('a jump back to a 4/4 part after a 3/4 bar imports, and plays the 4/4 bar in 4/4', () => {
    // Bars: 4/4, 3/4 (repeat to the start), 3/4 (repeat to the start again).
    const { song } = importTex('3.3.1 | \\ts 3 4 \\rc 2 3.3.2{d} | \\rc 2 3.3.2{d} |');
    expect(validateFull(song).ok).toBe(true);
    const bars = played(song);
    expect(bars.length).toBeGreaterThan(3);
    // Every whole-note bar is 4/4 and every dotted-half bar 3/4, wherever it is played.
    expand(song).bars.forEach((b) => {
      const beat = b.tracks[song.tracks[0]!.id]!.beats[0]!;
      expect(b.timeSignature).toEqual(beat.d === 1 ? [4, 4] : [3, 4]);
    });
  });

  test('the bar after a tempo change plays at its own tempo when the part repeats', () => {
    const { song } = importTex('3.3.1 | \\tempo 160 \\rc 2 3.3.1 | 3.3.1 |');
    expect(played(song)).toEqual(['4/4@120', '4/4@160', '4/4@120', '4/4@160', '4/4@160']);
  });

  test('a part entered from different parts gets its tempo written out', () => {
    // A (120) B (90) A C: C is written after B but played after A.
    const { song } = importTex(
      '\\section A 3.3.1 | \\section B \\tempo 90 3.3.1 | \\section C \\tempo 90 3.3.1 \\jump DaCapoAlFine | \\section A2 \\tempo 120 3.3.1 \\jump Fine |',
    );
    expect(validateFull(song).ok).toBe(true);
    const order = expand(song).bars;
    for (const b of order) {
      const beatTempo = { A: 120, B: 90, C: 90, A2: 120 }[b.sectionName] ?? 0;
      if (beatTempo) expect(`${b.sectionName}@${b.tempo}`).toBe(`${b.sectionName}@${beatTempo}`);
    }
  });

  test('songs without repeats are unchanged: no extra tempo or time signature marks', () => {
    const { song } = importTex('3.3.1 | \\ts 3 4 3.3.2{d} | \\tempo 90 3.3.2{d} | \\ts 4 4 3.3.1 |');
    const marks = song.sections.flatMap((s) => s.bars.map((b) => [b.timeSignature?.join('/') ?? '', b.tempo ?? ''].join(' ').trim()));
    expect(marks).toEqual(['', '3/4', '90', '4/4']);
  });
});
