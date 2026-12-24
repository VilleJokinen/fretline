import { describe, expect, test } from 'bun:test';
import { partColors, partKey, type PartColor } from '../src/theme/partColor.ts';

const alone = (name: string) => partColors([name])[0];

describe('which colour a part has', () => {
  // Names as people write them, each in a song of its own.
  const NAMES: [string, PartColor][] = [
    ['Intro', 'sand'],
    ['Count-in', 'sand'],
    ['Lead-in', 'sand'],
    ['Lead in 2', 'sand'],
    ['Outro (fade)', 'sand'],
    ['Ending', 'sand'],
    ['Coda', 'sand'],
    ['Verse', 'blue'],
    ['VERSE 2', 'blue'],
    ['verse (3)', 'blue'],
    ['Verse 1a', 'blue'],
    ['Pre-chorus', 'violet'],
    ['Pre chorus 2', 'violet'],
    ['Prechorus', 'violet'],
    ['Pre', 'violet'],
    ['Chorus', 'coral'],
    ['Last Chorus ×2', 'coral'],
    ['Post-chorus', 'coral'],
    ['Refrain', 'coral'],
    ['Hook', 'coral'],
    ['Bridge', 'green'],
    ['Middle 8', 'green'],
    ['Interlude', 'green'],
    ['Breakdown', 'green'],
    ['Guitar solo', 'yellow'],
    ['Lead', 'yellow'],
    ['Lead guitar', 'yellow'],
    ['Solo over chorus', 'yellow'],
    ['Main riff', 'pink'],
    ['Riff x4', 'pink'],
    ['Groove', 'pink'],
    ['Drum break', 'pink'],
    ['Vamp', 'pink'],
    // Names that say nothing here take the first colour.
    ['Säkeistö 1', 'green'],
    ['Kertosäe', 'green'],
    ['Reprise', 'green'],
    ['Universe', 'green'],
    ['A', 'green'],
  ];
  for (const [name, color] of NAMES) test(`${name} is ${color}`, () => expect(alone(name)).toBe(color));

  test('a song in Finnish: a colour each, the same one every time', () => {
    const song = ['Intro', 'Säkeistö 1', 'Kertosäe', 'SÄKEISTÖ 2', 'Kertosäe', 'C-osa', 'Kitarasoolo', 'Kertosäe ×2', 'Outro'];
    expect(partColors(song)).toEqual(['sand', 'green', 'pink', 'green', 'pink', 'violet', 'yellow', 'pink', 'sand']);
  });

  test('other names keep off the colours the song uses, also later on', () => {
    expect(partColors(['Theme', 'Bridge', 'Riff', 'Theme B'])).toEqual(['violet', 'green', 'pink', 'yellow']);
  });

  test('more names than colours: begin again', () => {
    expect(partColors(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'])).toEqual([
      'green',
      'pink',
      'violet',
      'yellow',
      'blue',
      'coral',
      'sand',
      'green',
      'pink',
    ]);
    expect(partColors(['Verse', 'A', 'B', 'C', 'D', 'E', 'F', 'G'])[7]).toBe('green');
  });

  test('a part without a name has none', () => {
    expect(partColors(['', 'Verse', ' '])).toEqual([null, 'blue', null]);
    expect(partColors([])).toEqual([]);
  });
});

test('what only counts is not part of the name', () => {
  for (const name of ['Verse', 'verse 2', 'VERSE (2)', 'Verse ×4', 'Verse x 4', 'Verse 1 ×2', 'Verse:', ' Verse 12. '])
    expect(partKey(name)).toBe('verse');
  expect(partKey('Vox4')).toBe('vox');
  expect(partKey('2')).toBe('2');
  // Written with a separate ¨, as a Mac does.
  expect(partKey('Sa\u0308keisto\u0308 2')).toBe('säkeistö');
});
