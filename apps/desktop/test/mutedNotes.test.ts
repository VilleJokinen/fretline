import { describe, expect, test } from 'bun:test';
import * as alphaTab from '@coderline/alphatab';
import { GM_MUTED_GUITAR, remapMutedNotes } from '../src/player/mutedNotes.ts';

function generate(tex: string) {
  const settings = new alphaTab.Settings();
  const score = alphaTab.importer.ScoreLoader.loadAlphaTex(tex, settings);
  const midi = new alphaTab.midi.MidiFile();
  const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(midi, true);
  new alphaTab.midi.MidiFileGenerator(score, settings, handler).generate();
  return { score, midi, handler };
}

const programChanges = (midi: alphaTab.midi.MidiFile) =>
  midi.events.filter((e): e is alphaTab.midi.ProgramChangeEvent => e instanceof alphaTab.midi.ProgramChangeEvent);

describe('remapMutedNotes', () => {
  const tex = '\\tempo 120 \\track "g" \\instrument 30 \\staff{tabs} 3.3{pm}.4 3.3.4 x.3.4 3.3{pm}.4';

  test('switches to the muted program for muted and dead hits, and back', () => {
    const { score, midi, handler } = generate(tex);
    const n = remapMutedNotes(midi, score, { tickShift: handler.tickShift, programOf: () => 27 });
    expect(n).toBe(3);
    const ch = score.tracks[0]!.playbackInfo.primaryChannel;
    const pcs = programChanges(midi).filter((p) => p.channel === ch && p.program !== 30);
    expect(pcs.map((p) => [p.tick, p.program])).toEqual([
      [0, GM_MUTED_GUITAR],
      [960, 27],
      [1920, GM_MUTED_GUITAR],
    ]);
  });

  test('a program change lands before the note on at its tick', () => {
    const { score, midi, handler } = generate(tex);
    remapMutedNotes(midi, score, { tickShift: handler.tickShift, programOf: () => 27 });
    const ev = midi.events;
    const at0 = ev.filter((e) => e.tick === 0);
    const pc = at0.findIndex((e) => e instanceof alphaTab.midi.ProgramChangeEvent && e.program === GM_MUTED_GUITAR);
    const on = at0.findIndex((e) => e instanceof alphaTab.midi.NoteOnEvent);
    const own = at0.findIndex((e) => e instanceof alphaTab.midi.ProgramChangeEvent && e.program === 30);
    expect(own).toBeLessThan(pc);
    expect(pc).toBeGreaterThanOrEqual(0);
    expect(pc).toBeLessThan(on);
  });

  test('leaves unmuted songs, drums and non-guitars alone', () => {
    const { score, midi } = generate('\\tempo 120 \\track "g" \\instrument 30 \\staff{tabs} 3.3.4 3.3.4');
    expect(remapMutedNotes(midi, score, { tickShift: null, programOf: () => 27 })).toBe(0);
    const g = generate(tex);
    expect(remapMutedNotes(g.midi, g.score, { tickShift: null, programOf: () => 33 })).toBe(0);
  });

  test('works out the tick shift when it is not known', () => {
    const { score, midi } = generate(tex);
    expect(remapMutedNotes(midi, score, { tickShift: null, programOf: () => 27 })).toBe(3);
  });
});
