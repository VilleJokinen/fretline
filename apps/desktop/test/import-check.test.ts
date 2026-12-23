import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { checkImport } from '../src/library/importCheck.ts';

const fixture = (p: string) => new Uint8Array(readFileSync(new URL(`../../../packages/fixtures/${p}`, import.meta.url)));
const text = (s: string) => new TextEncoder().encode(s);

describe('checkImport', () => {
  test('accepts a Guitar Pro file and reads its title and artist', async () => {
    const r = await checkImport('song.gp', fixture('import/three-section-song.gp'));
    expect(r).toEqual({ ok: true, title: 'Glass Harbor', artist: 'Claude' });
  });

  test('rejects a damaged Guitar Pro file', async () => {
    const gp = fixture('import/three-section-song.gp');
    const r = await checkImport('broken.gp5', gp.slice(0, 40));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('Guitar Pro');
  });

  test('rejects an XML file that is not MusicXML', async () => {
    const r = await checkImport('notes.xml', text('<?xml version="1.0"?><html><body/></html>'));
    expect(r.ok).toBe(false);
  });

  test('accepts alphaTex and rejects garbage alphaTex', async () => {
    const ok = await checkImport('riff.atex', fixture('golden/minimal.atex'));
    expect(ok.ok).toBe(true);
    expect((await checkImport('bad.atex', text('\\title "X" . zz.qq {{{ |'))).ok).toBe(false);
  });

  test('validates Song JSON at the door', async () => {
    expect(await checkImport('ok.json', fixture('valid/minimal.json'))).toEqual({ ok: true });
    const bad = await checkImport('bad.json', fixture('invalid/E001-missing-tuning.json'));
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.reason.length).toBeGreaterThan(10);
    expect((await checkImport('x.json', text('{nope'))).ok).toBe(false);
  });

  test('rejects empty and unknown files', async () => {
    expect(await checkImport('empty.gp', new Uint8Array())).toEqual({ ok: false, reason: 'the file is empty' });
    expect((await checkImport('song.mp3', text('x'))).ok).toBe(false);
  });

  describe('files that would play for ever', () => {
    // Opening such a song fills the memory, and the app opens the last song again at every start.
    const xml = (times: string, beats = '4', more = '') =>
      text(
        `<?xml version="1.0"?><score-partwise version="3.1"><part-list><score-part id="P1"><part-name>G</part-name></score-part></part-list><part id="P1">
        <measure number="1"><attributes><divisions>1</divisions><time><beats>${beats}</beats><beat-type>4</beat-type></time></attributes>
        <barline location="left"><repeat direction="forward"/></barline><note><rest/><duration>4</duration></note></measure>${more}
        <measure number="2"><note><rest/><duration>4</duration></note><barline location="right"><repeat direction="backward" times="${times}"/></barline></measure></part></score-partwise>`,
      );

    test('a repeat count in the millions, in one repeat or multiplied', async () => {
      const closing =
        '<measure number="9"><note><rest/><duration>4</duration></note><barline location="right"><repeat direction="backward" times="250"/></barline></measure>';
      for (const bytes of [xml('100000000'), xml('250', '4', closing.repeat(3)), text('\\track "G" . \\ro \\rc 100000000 0.1.1')]) {
        const r = await checkImport(bytes[0] === 60 ? 'x.musicxml' : 'x.atex', bytes);
        expect(r).toMatchObject({ ok: false, reason: expect.stringContaining('far too long to play') as unknown as string });
      }
    });

    test('a bar with millions of beats', async () => {
      expect(await checkImport('x.musicxml', xml('1', '100000000'))).toMatchObject({ ok: false });
    });

    test('ordinary repeats, even many, are fine', async () => {
      expect((await checkImport('x.musicxml', xml('999'))).ok).toBe(true);
    });
  });

  test('refuses a file whose bars have no length', async () => {
    const bar = (beats: string) =>
      text(
        `<?xml version="1.0"?><score-partwise version="3.1"><part-list><score-part id="P1"><part-name>G</part-name></score-part></part-list><part id="P1">
        <measure number="1"><attributes><divisions>1</divisions><time><beats>${beats}</beats><beat-type>4</beat-type></time></attributes><note><rest/><duration>4</duration></note></measure></part></score-partwise>`,
      );
    expect(await checkImport('x.musicxml', bar('4'))).toMatchObject({ ok: true });
    expect(await checkImport('x.musicxml', bar(''))).toMatchObject({
      ok: false,
      reason: expect.stringContaining('damaged') as unknown as string,
    });
  });

  test('says which field is missing, and keeps a huge name out of the message', async () => {
    const song = JSON.parse(new TextDecoder().decode(fixture('valid/minimal.json')));
    delete song.tempo;
    expect(await checkImport('x.json', text(JSON.stringify(song)))).toEqual({ ok: false, reason: '"tempo" at /tempo is missing.' });
    song.tempo = 100;
    song.tracks[0].id = 'x'.repeat(100_000);
    const r = await checkImport('x.json', text(JSON.stringify(song)));
    expect(r.ok === false && r.reason.length).toBeLessThan(400);
  });

  test('refuses a tuning below C0, which the score cannot show', async () => {
    const song = JSON.parse(new TextDecoder().decode(fixture('valid/minimal.json')));
    song.tracks[0].tuning[2] = 'D#-1';
    expect(await checkImport('x.json', text(JSON.stringify(song)))).toMatchObject({ ok: false });
  });
});
