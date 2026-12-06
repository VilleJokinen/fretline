import { describe, expect, test } from 'bun:test';
import { BUILTIN_SOUNDFONT, looksLikeSoundFont, MemorySoundFonts, PACK, soundFontLabel } from '../src/player/soundfonts.ts';

const sf = (n = 64) => {
  const b = new Uint8Array(n);
  b.set(new TextEncoder().encode('RIFF\0\0\0\0sfbk'));
  return b;
};

describe('soundfonts', () => {
  test('recognises SoundFont headers', () => {
    expect(looksLikeSoundFont(sf())).toBe(true);
    expect(looksLikeSoundFont(new TextEncoder().encode('RIFF\0\0\0\0WAVEfmt '))).toBe(false);
    expect(looksLikeSoundFont(new Uint8Array(4))).toBe(false);
  });
  test('labels', () => {
    expect(soundFontLabel(BUILTIN_SOUNDFONT)).toBe('Built-in (basic)');
    expect(soundFontLabel(PACK.file)).toBe(PACK.label);
    expect(soundFontLabel('My Guitars.SF2')).toBe('My Guitars');
  });
  test('the browser backend keeps added files for the session', async () => {
    const m = new MemorySoundFonts();
    expect(await m.add('C:\\x\\Mine.sf3', sf(20))).toBe('Mine.sf3');
    await expect(m.add('a.wav', sf())).rejects.toThrow('.sf2 or .sf3');
    await expect(m.add('b.sf2', new Uint8Array(20))).rejects.toThrow('not a SoundFont');
    expect(await m.list()).toEqual([{ name: 'Mine.sf3', size: 20 }]);
    expect((await m.read('Mine.sf3')).length).toBe(20);
    await m.remove('Mine.sf3');
    await expect(m.read('Mine.sf3')).rejects.toThrow();
  });
});
