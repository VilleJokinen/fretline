// expand()'s played timeline must match what playback plays: the song as alphaTex, played by
// alphaTab's MIDI generator. Checked bar by bar (time signature and tempo) on the valid fixtures
// with random repeats, arrangements and tempo changes (fixed seed).

import { describe, expect, test } from 'bun:test';
import * as alphaTab from '@coderline/alphatab';
import { expand } from '../src/expand.ts';
import { parseAlphaTex } from '../src/roundtrip.ts';
import type { Song } from '../src/schema.ts';
import { toAlphaTex } from '../src/to-alphatex.ts';
import { validate } from '../src/validate.ts';
import { loadFixtures } from './helpers.ts';

/** Time signature and tempo of each bar as alphaTab plays the converted song. */
function playback(song: Song): string[] {
  const score = parseAlphaTex(toAlphaTex(song).tex).score!;
  const settings = new alphaTab.Settings();
  settings.core.logLevel = alphaTab.LogLevel.None;
  const gen = new alphaTab.midi.MidiFileGenerator(
    score,
    settings,
    new alphaTab.midi.AlphaSynthMidiFileHandler(new alphaTab.midi.MidiFile()),
  );
  gen.generate();
  return gen.tickLookup.masterBars.map(
    (m) => `${m.masterBar.timeSignatureNumerator}/${m.masterBar.timeSignatureDenominator}@${Math.round(m.tempoChanges[0]?.tempo ?? -1)}`,
  );
}
const timeline = (song: Song) => expand(song).bars.map((b) => `${b.timeSignature.join('/')}@${Math.round(b.tempo)}`);

describe('expand: the played timeline matches playback', () => {
  test('a repeat back to the first bar starts at the song tempo again', () => {
    const song = structuredClone(loadFixtures('valid').find((f) => f.name === 'seven-string')!.json) as Song;
    song.sections[0]!.repeat = 2;
    song.sections[0]!.bars.at(-1)!.tempo = song.tempo + 2;
    song.arrangement = [song.sections[0]!.id, song.sections[0]!.id];
    expect(validate(song).ok).toBe(true);
    expect(timeline(song)).toEqual(playback(song));
    // Only the very first bar does this: the second arrangement entry carries the tempo on.
    expect(
      expand(song)
        .bars.filter((b) => b.sectionBar === 0)
        .map((b) => b.tempo),
    ).toEqual([song.tempo, song.tempo, song.tempo + 2, song.tempo + 2]);
  });

  test('random repeats, arrangements and tempo changes on every fixture', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const fixtures = loadFixtures('valid');
    let checked = 0;
    for (let i = 0; i < 150; i++) {
      const f = fixtures[i % fixtures.length]!;
      const song = structuredClone(f.json) as Song;
      for (const s of song.sections) {
        if (rnd() < 0.4) s.repeat = 1 + Math.floor(rnd() * 3);
        for (const b of s.bars) if (rnd() < 0.15) b.tempo = 60 + Math.floor(rnd() * 120);
      }
      const ids = song.sections.map((s) => s.id);
      if (rnd() < 0.6) song.arrangement = Array.from({ length: 1 + Math.floor(rnd() * 5) }, () => ids[Math.floor(rnd() * ids.length)]!);
      if (!validate(song).ok) continue;
      checked++;
      expect({ name: f.name, i, bars: timeline(song) }).toEqual({ name: f.name, i, bars: playback(song) });
    }
    expect(checked).toBeGreaterThan(120);
  });
});
