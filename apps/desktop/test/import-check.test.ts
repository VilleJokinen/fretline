import { describe, expect, test } from 'bun:test';
import * as alphaTab from '@coderline/alphatab';
import { crc32, deflateRawSync } from 'node:zlib';
import { readdirSync, readFileSync } from 'node:fs';
import { exportGuitarPro } from '@fretline/song-core/export-score';
import { checkImport, MAX_UNPACKED, songTooLarge } from '../src/library/importCheck.ts';
import { LIMITS } from '../src/library/bundle.ts';
import { readZip, writeZip } from '../src/library/zip.ts';

const fixture = (p: string) => new Uint8Array(readFileSync(new URL(`../../../packages/fixtures/${p}`, import.meta.url)));
const text = (s: string) => new TextEncoder().encode(s);

/** A zip of files that are each `mb` MB of spaces; `unlisted` leaves the last ones out of the directory. */
function packed(files: number, mb: number, unlisted = 0): Uint8Array {
  const data = Buffer.alloc(mb * 1024 * 1024, 32);
  const body = deflateRawSync(data);
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (let i = 0; i < files; i++) {
    const name = Buffer.from(i ? `Content/${i}` : 'Content/score.gpif');
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0);
    l.writeUInt16LE(8, 8);
    l.writeUInt32LE(crc32(data), 14);
    l.writeUInt32LE(body.length, 18);
    l.writeUInt32LE(data.length, 22);
    l.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(crc32(data), 16);
    c.writeUInt32LE(body.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(at, 42);
    locals.push(l, name, body);
    if (i < files - unlisted) central.push(c, name);
    at += 30 + name.length + body.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files - unlisted, 8);
  end.writeUInt16LE(files - unlisted, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

describe('a zipped song that unpacks to far more than a song', () => {
  const mb = MAX_UNPACKED / (1024 * 1024);

  test.each(['bomb.gp', 'bomb.mxl', 'renamed.gp5'])('is refused: %s', async (name) => {
    const file = packed(3, mb / 2);
    expect(file.length).toBeLessThan(1024 * 1024);
    const r = await checkImport(name, file);
    expect(r).toEqual({ ok: false, reason: `it unpacks to more than ${mb} MB, far more than a song holds` });
  });

  test('is refused when the zip’s directory leaves files out: alphaTab reads them anyway', async () => {
    const r = await checkImport('hidden.gp', packed(3, mb / 2, 2));
    expect(r.ok === false && r.reason).toMatch(/unpacks to more than/);
  });
});

/** `packed`, with the first file claiming to take up the rest, so a walk by the sizes would skip them. */
function covering(files: number, mb: number): Uint8Array {
  const file = Buffer.from(packed(files, mb, files - 1));
  const directory = file.indexOf('PK\x01\x02');
  file.writeUInt32LE(directory - 30 - file.readUInt16LE(26), 18);
  return new Uint8Array(file);
}

/** The files of `gp` in a new zip, stored or deflated, with folders, and sizes after the data if `described`. */
async function rezip(gp: Uint8Array, method: 0 | 8, described: boolean): Promise<Uint8Array> {
  const files: [string, Uint8Array, number][] = [['Content/', new Uint8Array(), 0]];
  for (const e of await readZip(gp)) if (!e.name.endsWith('/')) files.push([e.name, await e.read(e.size), method]);
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const [path, data, how] of files) {
    const name = Buffer.from(path);
    const body = how ? deflateRawSync(data) : Buffer.from(data);
    // A folder has no data, and nothing after it.
    const flags = described && how === 8 ? 8 : 0;
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0);
    l.writeUInt16LE(flags, 6);
    l.writeUInt16LE(how, 8);
    if (!flags) {
      l.writeUInt32LE(crc32(data), 14);
      l.writeUInt32LE(body.length, 18);
      l.writeUInt32LE(data.length, 22);
    }
    l.writeUInt16LE(name.length, 26);
    const after = Buffer.alloc(flags ? 16 : 0);
    if (flags) {
      after.writeUInt32LE(0x08074b50, 0);
      after.writeUInt32LE(crc32(data), 4);
      after.writeUInt32LE(body.length, 8);
      after.writeUInt32LE(data.length, 12);
    }
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(flags, 8);
    c.writeUInt16LE(how, 10);
    c.writeUInt32LE(crc32(data), 16);
    c.writeUInt32LE(body.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(at, 42);
    locals.push(l, name, body, after);
    central.push(c, name);
    at += 30 + name.length + body.length + after.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

test('a file that claims the files after it as its own data doesn’t hide them', async () => {
  const r = await checkImport('covered.gp', covering(3, MAX_UNPACKED / (2 * 1024 * 1024)));
  expect(r.ok).toBe(false);
});

describe('an ordinary zipped song still imports', () => {
  test.each([
    ['stored', 0, false],
    ['deflated', 8, false],
    ['with sizes after the data', 8, true],
  ] as const)('%s, with a folder entry', async (_, method, described) => {
    const file = await rezip(fixture('import/three-section-song.gp'), method, described);
    expect(await checkImport('song.gp', file)).toEqual({ ok: true, title: 'Glass Harbor', artist: 'Claude' });
  });

  test('a compressed MusicXML file', async () => {
    const xml = new TextEncoder().encode(
      '<score-partwise version="3.1"><part-list><score-part id="P1"><part-name>Guitar</part-name></score-part></part-list>' +
        '<part id="P1"><measure number="1"><attributes><divisions>1</divisions></attributes>' +
        '<note><pitch><step>E</step><octave>3</octave></pitch><duration>4</duration><type>whole</type></note></measure></part></score-partwise>',
    );
    const container = new TextEncoder().encode('<container><rootfiles><rootfile full-path="score.musicxml"/></rootfiles></container>');
    const mxl = writeZip([
      { name: 'META-INF/container.xml', data: container },
      { name: 'score.musicxml', data: xml },
    ]);
    expect((await checkImport('song.mxl', mxl)).ok).toBe(true);
    expect((await checkImport('song.musicxml', xml)).ok).toBe(true);
  });
});

describe('checkImport', () => {
  test('refuses a song file over the size a bundle may carry, and says why', async () => {
    expect(songTooLarge(LIMITS.song)).toBeNull();
    expect(songTooLarge(LIMITS.song + 1)).toMatch(/at most 32 MB/);
    const r = await checkImport('big.gp', new Uint8Array(LIMITS.song + 1));
    expect(r).toEqual({ ok: false, reason: songTooLarge(LIMITS.song + 1)! });
  });

  test('accepts a Guitar Pro file and reads its title and artist', async () => {
    const r = await checkImport('song.gp', fixture('import/three-section-song.gp'));
    expect(r).toEqual({ ok: true, title: 'Glass Harbor', artist: 'Claude' });
  });

  test('accepts every fixture, as written and saved as Guitar Pro', async () => {
    const dir = new URL('../../../packages/fixtures/golden/', import.meta.url);
    for (const name of readdirSync(dir)) {
      const tex = fixture(`golden/${name}`);
      expect([name, (await checkImport('x.atex', tex)).ok]).toEqual([name, true]);
      const importer = new alphaTab.importer.AlphaTexImporter();
      importer.initFromString(new TextDecoder().decode(tex), new alphaTab.Settings());
      const gp = exportGuitarPro(importer.readScore()).bytes;
      expect([name, (await checkImport('x.gp', gp)).ok]).toEqual([name, true]);
    }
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

// Found by the damaged-input tests: each of these froze the app.
describe('damaged numbers', () => {
  const xml = (details: string, note: string) =>
    text(
      `<?xml version="1.0"?><score-partwise version="3.1"><part-list><score-part id="P1"><part-name>G</part-name></score-part></part-list><part id="P1">
      <measure number="1"><attributes><divisions>1</divisions>${details}<time><beats>4</beats><beat-type>4</beat-type></time></attributes>${note}</measure></part></score-partwise>`,
    );
  const rest = '<note><rest/><duration>4</duration></note>';
  const damaged = { ok: false, reason: expect.stringContaining('damaged') as unknown as string };

  test('thousands of millions of strings, a note that long or a bend that far', async () => {
    const strings = (n: string) => `<staff-details><staff-lines>${n}</staff-lines></staff-details>`;
    expect(await checkImport('x.musicxml', xml(strings('2147483648'), rest))).toMatchObject(damaged);
    expect(await checkImport('x.musicxml', xml('', '<note><rest/><duration>2147483648</duration></note>'))).toMatchObject(damaged);
    expect((await checkImport('x.musicxml', xml(strings('6'), rest))).ok).toBe(true);
    for (const tex of ['\\track "G" . 3.3{be (0 0 60 -100000000)}.1', '\\track "G" . 2147483648.3.4 3.3.4 r.2', '\\tempo 2147483648 . r.1'])
      expect(await checkImport('x.atex', text(tex))).toMatchObject({ ok: false });
  });
});

// The damage checks must not turn away what real files hold.
describe('files that only look odd', () => {
  const beat = '<note><pitch><step>E</step><octave>4</octave></pitch><duration>4</duration><type>quarter</type></note>';
  const xml = (attributes: string, notes: string) =>
    text(
      `<?xml version="1.0"?><score-partwise version="3.1"><part-list><score-part id="P1"><part-name>G</part-name></score-part></part-list><part id="P1">
      <measure number="1"><attributes><divisions>4</divisions>${attributes}<time><beats>4</beats><beat-type>4</beat-type></time></attributes>${notes}</measure></part></score-partwise>`,
    );

  test('grace notes, before the beat or on it, at the start of a bar or many to a short note', async () => {
    const tex = [
      '\\track "G" . 3.3{gr bb} 5.3.4 r.4 r.4 r.4',
      '\\track "G" . 3.3{gr ob} 5.3.1 | 3.3{gr bb} 4.3{gr bb} 5.3.1',
      '\\track "G" . 3.3{gr ob} 3.3{gr ob} 3.3{gr ob} 3.3{gr ob} 5.3.64 r.64',
    ];
    for (const t of tex) expect((await checkImport('x.atex', text(t))).ok).toBe(true);
    const grace = '<note><grace slash="yes"/><pitch><step>D</step><octave>4</octave></pitch><type>eighth</type></note>';
    expect((await checkImport('x.musicxml', xml('', grace + beat.repeat(4)))).ok).toBe(true);
  });

  test('a staff count written with leading zeros', async () => {
    for (const n of ['2', '05', '006']) expect((await checkImport('x.musicxml', xml(`<staves>${n}</staves>`, beat))).ok).toBe(true);
    expect((await checkImport('x.musicxml', xml('<staves>065</staves>', beat))).ok).toBe(false);
  });
});
