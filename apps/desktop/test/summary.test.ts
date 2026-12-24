// The song list's summaries against the player: a song must have the same shape in both.
import * as alphaTab from '@coderline/alphatab';
import { describe, expect, test } from 'bun:test';
import { songHistogram, sureKey, toAlphaTex, type Song } from '@fretline/song-core';
import { scoreToSong } from '@fretline/song-core/import-score';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { scoreHistogram, summaryOfFile, summaryOfScore } from '../src/library/summary.ts';
import { playedBars, readScore } from '../src/player/AlphaTabPlayer.ts';
import { buildTimeline, sectionSpans } from '../src/player/timeline.ts';

const FIXTURES = join(import.meta.dir, '../../../packages/fixtures');
const bytes = (s: string) => new TextEncoder().encode(s);
const go = async () => true;

/** What the map under an open song shows: from the MIDI alphaTab plays. */
function map(score: alphaTab.model.Score) {
  const g = new alphaTab.midi.MidiFileGenerator(
    score,
    new alphaTab.Settings(),
    new alphaTab.midi.AlphaSynthMidiFileHandler(new alphaTab.midi.MidiFile()),
  );
  g.generate();
  const tl = buildTimeline(playedBars(g.tickLookup));
  return {
    parts: sectionSpans(tl).map((s) => ({
      name: tl.sections[s.sectionIndex]?.name ?? '',
      share: s.end - s.start,
      repeats: tl.sections[s.sectionIndex]?.repeats ?? 1,
    })),
    bars: tl.bars.length,
    lengthMs: tl.totalMs,
  };
}

function same(got: Awaited<ReturnType<typeof summaryOfFile>>, want: ReturnType<typeof map>) {
  expect(got!.parts.map((p) => [p.name, p.repeats])).toEqual(want.parts.map((p) => [p.name, p.repeats]));
  got!.parts.forEach((p, i) => expect(Math.abs(p.share - want.parts[i]!.share)).toBeLessThan(2e-5));
  expect(got!.parts.reduce((n, p) => n + p.share, 0)).toBeCloseTo(1, 10);
  expect(got!.bars).toBe(want.bars);
  expect(Math.abs(got!.lengthMs - want.lengthMs)).toBeLessThanOrEqual(1);
}

describe('a summary is the same as the map of the open song', () => {
  for (const f of readdirSync(join(FIXTURES, 'valid')).filter((f) => f.endsWith('.json')))
    test(f, async () => {
      const text = readFileSync(join(FIXTURES, 'valid', f), 'utf8');
      const song = JSON.parse(text) as Song;
      const tex = toAlphaTex(song).tex;
      const score = readScore('atex', bytes(tex));
      const got = await summaryOfFile('json', text, go);
      same(got, map(score));
      // The same song as a file of another format.
      const imported = await summaryOfFile('atex', bytes(tex), go);
      expect(imported).toEqual({ ...got!, key: imported!.key });
      expect(imported!.key).toBe(sureKey(songHistogram(song)));
    });

  test('Guitar Pro', async () => {
    const gp = new Uint8Array(readFileSync(join(FIXTURES, 'import/three-section-song.gp')));
    const got = await summaryOfFile('gp', gp, go);
    same(got, map(readScore('gp', gp)));
    expect(got!.parts.length).toBeGreaterThan(1);
  });

  test('repeats, endings, a pickup part without a name and tempo changes inside a bar', async () => {
    const tex = `\\track "G" \\staff {tabs} \\tuning (E4 B3 G3 D3 A2 E2) \\tempo 100
      0.6.1 | \\section "Verse" \\ro 3.6.1 | \\tempo (60 "" 0.5) 3.6.2 3.6.2 | \\ae 1 \\rc 2 3.6.1 | \\ae 2 5.6.1 | \\section "Chorus" 0.6.1 | 0.6.1`;
    const score = readScore('atex', bytes(tex));
    const got = await summaryOfFile('atex', bytes(tex), go);
    same(got, map(score));
    expect(got!.parts.map((p) => p.name)).toEqual(['', 'Verse', 'Chorus']);
  });

  test('a file without parts is one part without a name', async () => {
    const got = await summaryOfFile('atex', bytes('\\track "G" 0.6.1 | 0.6.1'), go);
    expect(got!.parts).toEqual([{ name: '', share: 1, repeats: 1 }]);
  });
});

test('the key finder hears the same in an imported score as in its editable copy', () => {
  for (const f of readdirSync(join(FIXTURES, 'golden')).filter((f) => !f.includes('techniques'))) {
    const score = readScore('atex', new Uint8Array(readFileSync(join(FIXTURES, 'golden', f))));
    const [got, want] = [scoreHistogram(score), songHistogram(scoreToSong(score).song)];
    expect({ f, ...got, pcs: 0, total: 0 }).toEqual({ f, ...want, pcs: 0, total: 0 });
    got.pcs.forEach((w, i) => expect(w).toBeCloseTo(want.pcs[i]!, 1));
  }
});

test('files that can’t be summed up give null, and a stop gives undefined', async () => {
  const quiet = console.warn;
  console.warn = () => {};
  try {
    for (const text of ['', '{', '[]', 'null', '{"format":"fretline.song","version":2}', '{"format":"fretline.song","version":1}'])
      expect(await summaryOfFile('json', text, go)).toBeNull();
    const gp = new Uint8Array(readFileSync(join(FIXTURES, 'import/three-section-song.gp')));
    expect(await summaryOfFile('gp', gp.slice(0, 2000), go)).toBeNull();
    expect(await summaryOfFile('musicxml', bytes('<staff-lines>99999999</staff-lines>'), go)).toBeNull();
  } finally {
    console.warn = quiet;
  }
  const tex = bytes('\\track "G" 0.6.1');
  expect(await summaryOfFile('atex', tex, async () => false)).toBeUndefined();
  // Play pressed while the file was being read.
  let asked = 0;
  expect(await summaryOfFile('atex', tex, async () => ++asked < 2)).toBeUndefined();
  expect(summaryOfScore(readScore('atex', tex))).not.toBeNull();
});
