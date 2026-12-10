import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as alphaTab from '@coderline/alphatab';
import { parseAlphaTex } from '../src/roundtrip.ts';
import { scoreToSong } from '../src/import-score.ts';
import { toAlphaTex } from '../src/to-alphatex.ts';
import { validate } from '../src/validate.ts';
import { FIXTURES, loadFixtures } from './helpers.ts';

/** What a listener would get: per track, per played bar, each beat's length, pitches and note effects. */
function performance(score: alphaTab.model.Score): string[][] {
  const settings = new alphaTab.Settings();
  settings.core.logLevel = alphaTab.LogLevel.None;
  const gen = new alphaTab.midi.MidiFileGenerator(
    score,
    settings,
    new alphaTab.midi.AlphaSynthMidiFileHandler(new alphaTab.midi.MidiFile()),
  );
  gen.generate();
  const order = gen.tickLookup.masterBars.map((m) => m.masterBar.index);
  return score.tracks.map((t) =>
    order.map((i) => {
      const bar = t.staves[0]!.bars[i]!;
      return bar.voices[0]!.beats.map((b) => {
        const notes = b.notes
          .map((n) =>
            [
              t.staves[0]!.isPercussion ? t.percussionArticulations[n.percussionArticulation]?.outputMidiNumber : n.realValue,
              n.isTieDestination ? 'T' : '',
              n.isPalmMute ? 'pm' : '',
              n.isHammerPullOrigin ? 'h' : '',
              n.slideOutType,
              n.slideInType,
              n.vibrato,
              n.harmonicType,
              n.isGhost ? 'g' : '',
              n.accentuated,
              n.isDead ? 'x' : '',
              JSON.stringify(n.bendPoints?.map((p) => [p.offset, p.value]) ?? []),
            ].join(','),
          )
          .sort();
        return `${b.duration}.${b.dots}/${b.tupletNumerator}:${b.tupletDenominator}[${notes.join(';')}]${b.pickStroke}${b.tremoloPicking?.marks ?? ''}${b.dynamics}${b.text ?? ''}`;
      }).join(' ');
    }),
  );
}

describe('import a score as Song JSON', () => {
  for (const fx of loadFixtures('valid')) {
    test(`${fx.name} survives a trip through alphaTab`, () => {
      const parsed = parseAlphaTex(toAlphaTex(validate(fx.json).song!).tex);
      expect(parsed.score).toBeDefined();
      const { song } = scoreToSong(parsed.score!);
      expect(validate(song).ok).toBe(true);
      const back = parseAlphaTex(toAlphaTex(song).tex);
      expect(back.diagnostics).toEqual([]);
      const a = performance(parsed.score!);
      const b = performance(back.score!);
      for (let t = 0; t < a.length; t++) expect(b[t]).toEqual(a[t]!);
      expect(song.tracks.map((x) => x.kind)).toEqual(
        (fx.json.tracks as { kind: 'guitar' | 'bass' | 'drums' | 'keys' }[]).map((x) => x.kind),
      );
    });
  }

  test('a Guitar Pro file', () => {
    const bytes = new Uint8Array(readFileSync(join(FIXTURES, 'import/three-section-song.gp')));
    const settings = new alphaTab.Settings();
    settings.core.logLevel = alphaTab.LogLevel.None;
    const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
    const { song } = scoreToSong(score);
    expect(song.meta.author).toBe('import');
    expect(song.tracks.map((t) => t.kind)).toEqual(['guitar', 'bass', 'drums']);
    expect(song.sections.length).toBeGreaterThan(1);
    const back = parseAlphaTex(toAlphaTex(song).tex).score!;
    const a = performance(score);
    const b = performance(back);
    for (let t = 0; t < a.length; t++) expect(b[t]).toEqual(a[t]!);
  });

  test('a four-string track becomes a bass', () => {
    const tex = `\\title "U"\n\\tempo 100\n\\track "u"\n\\staff {tabs}\n\\tuning (E4 B3 G3 D3)\n\\instrument 24\n\\ts (4 4) 1.1.1 |`;
    const { song } = scoreToSong(parseAlphaTex(tex).score!);
    expect(song.tracks[0]!.kind).toBe('bass');
  });
});
