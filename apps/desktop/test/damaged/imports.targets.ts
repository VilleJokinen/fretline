// Damaged tab files through everything the app does with them: the import check, playing,
// making an editable copy and exporting (docs/11-testing.md#damaged-input).

import * as alphaTab from '@coderline/alphatab';
import { readdirSync, readFileSync } from 'node:fs';
import { toAlphaTex, validate, type Song } from '@fretline/song-core';
import { exportGuitarPro, exportMidi } from '@fretline/song-core/export-score';
import { damageBytes, damageJson, damageText, type Rng } from '../../../../packages/fixtures/damage/mutate.ts';
import type { Targets } from '../../../../packages/fixtures/damage/runner.ts';
import { checkImport } from '../../src/library/importCheck.ts';
import { convertToSong } from '../../src/library/convert.ts';
import { entryFromMeta, formatOf, prepare } from '../../src/library/library.ts';
import { summaryOfFile } from '../../src/library/summary.ts';
import { readZip, writeZip } from '../../src/library/zip.ts';
import { inspectFile } from '../../src/player/AlphaTabPlayer.ts';

const fixtures = new URL('../../../../packages/fixtures/', import.meta.url);
const read = (p: string) => new Uint8Array(readFileSync(new URL(p, fixtures)));
const list = (dir: string) => readdirSync(new URL(dir, fixtures)).sort();
const utf8 = new TextEncoder();
const text = (b: Uint8Array) => new TextDecoder().decode(b);

const songTexts = () => list('valid/').map((f) => text(read(`valid/${f}`)));
const atexTexts = () => list('golden/').map((f) => text(read(`golden/${f}`)));

const quiet = () => {
  const s = new alphaTab.Settings();
  s.core.logLevel = alphaTab.LogLevel.None;
  return s;
};

function loadScore(format: 'atex' | 'gp' | 'musicxml', bytes: Uint8Array): alphaTab.model.Score {
  if (format !== 'atex') return alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, quiet());
  const importer = new alphaTab.importer.AlphaTexImporter();
  importer.initFromString(text(bytes), quiet());
  return importer.readScore();
}

/** A message shown to a person: some words, not a programming error. */
export function readable(message: unknown, where: string): void {
  if (typeof message !== 'string' || message.trim().length < 5) throw new Error(`${where}: no message`);
  if (message.length > 700) throw new Error(`${where}: a message of ${message.length} characters: ${message.slice(0, 200)}`);
  if (/undefined|\[object|TypeError|RangeError|Cannot read|is not a function|out of bounds/i.test(message))
    throw new Error(`${where}: not a message for a person: ${message.slice(0, 300)}`);
}

/** The same beats the player makes, so a file that opens also plays. */
function play(score: alphaTab.model.Score): void {
  const file = new alphaTab.midi.MidiFile();
  new alphaTab.midi.MidiFileGenerator(score, quiet(), new alphaTab.midi.AlphaSynthMidiFileHandler(file, true)).generate();
  for (const e of file.events) if (!Number.isFinite(e.tick) || e.tick < 0) throw new Error(`play: a note at tick ${e.tick}`);
  file.toBinary();
}

/** A song that passed validation must open, save and open again. */
export function openSong(song: Song): void {
  const saved = JSON.stringify(song, null, 2) + '\n';
  const again = validate(saved);
  if (!again.ok) throw new Error(`a saved song no longer opens: ${again.diagnostics[0]?.message}`);
  play(loadScore('atex', utf8.encode(toAlphaTex(again.song!).tex)));
}

/** Damaged files are told to the log one by one, which is thousands here. */
async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const { warn } = console;
  console.warn = () => {};
  try {
    return await fn();
  } finally {
    console.warn = warn;
  }
}

/** Import, then everything a library song can be asked to do. */
export async function useImport(name: string, bytes: Uint8Array): Promise<void> {
  // The song list sums up what is in the library in the background, checked or not: never an error, never a hang.
  const summary = await quietly(() => summaryOfFile(formatOf(name)!, bytes, async () => true));
  if (summary && ![summary.lengthMs, summary.tempo, ...summary.parts.map((p) => p.share)].every(Number.isFinite))
    throw new Error('summary: a number that is none');
  const check = await checkImport(name, bytes);
  if (!check.ok) return readable(check.reason, 'import');
  if (name.endsWith('.json')) {
    const src = prepare('json', bytes);
    if (src.kind !== 'tex' || !src.song) throw new Error('accepted a song that does not open');
    entryFromMeta('x', src.song.meta, 'json', 'imported', 0);
    return openSong(src.song);
  }
  const format = name.endsWith('.atex') ? 'atex' : name.endsWith('.gp') ? 'gp' : 'musicxml';
  inspectFile(format, bytes);
  play(loadScore(format, bytes));
  let converted: Song | null = null;
  try {
    converted = (await convertToSong(format, bytes, check.title ?? 'Damaged')).song;
  } catch (e) {
    if ((e as Error).name !== 'ImportError') throw new Error(`editable copy: ${(e as Error).stack}`, { cause: e });
    readable((e as Error).message, 'editable copy');
  }
  if (converted) openSong(converted);
  // Exports are files the app must be able to read back. Refusing with a message is fine.
  for (const [kind, make] of [
    ['gp', exportGuitarPro],
    ['mid', exportMidi],
  ] as const) {
    const out = make(loadScore(format, bytes)).bytes;
    if (kind === 'gp') {
      const back = await checkImport('again.gp', out);
      if (!back.ok) throw new Error(`the exported Guitar Pro file does not open again: ${back.reason}`);
    }
  }
}

// ── Seeds ────────────────────────────────────────────────────────────────

let gp: Uint8Array[] | null = null;
function gpSeeds(): Uint8Array[] {
  gp ??= [read('import/three-section-song.gp'), ...atexTexts().map((t) => exportGuitarPro(loadScore('atex', utf8.encode(t))).bytes)];
  return gp;
}

/** Damage the XML inside a .gp (a zip), so the damage gets past the zip's checksums. */
async function damageGpif(rng: Rng, seed: Uint8Array): Promise<Uint8Array> {
  const entries = await readZip(seed);
  const files = await Promise.all(entries.map(async (e) => ({ name: e.name, data: await e.read(64 << 20) })));
  const gpif = files.find((f) => f.name.endsWith('score.gpif'))!;
  gpif.data = utf8.encode(damageText(rng, text(gpif.data)));
  return writeZip(files);
}

const PITCH = (step: string, octave: number, extra = '') => `<pitch><step>${step}</step><octave>${octave}</octave>${extra}</pitch>`;
const note = (inner: string, dur = 4, type = 'quarter') =>
  `<note>${inner}<duration>${dur}</duration><voice>1</voice><type>${type}</type></note>`;
const MUSICXML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <work><work-title>Damaged test</work-title></work>
  <identification><creator type="composer">Test</creator></identification>
  <part-list>
    <score-part id="P1"><part-name>Guitar</part-name><midi-instrument id="P1-I1"><midi-channel>1</midi-channel><midi-program>28</midi-program><volume>80</volume><pan>-10</pan></midi-instrument></score-part>
    <score-part id="P2"><part-name>Drums</part-name><score-instrument id="P2-I36"><instrument-name>Kick</instrument-name></score-instrument><midi-instrument id="P2-I36"><midi-channel>10</midi-channel><midi-unpitched>37</midi-unpitched></midi-instrument></score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>4</divisions><key><fifths>1</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>TAB</sign><line>5</line></clef>
        <staff-details><staff-lines>6</staff-lines><staff-tuning line="1"><tuning-step>E</tuning-step><tuning-octave>2</tuning-octave></staff-tuning><staff-tuning line="2"><tuning-step>A</tuning-step><tuning-octave>2</tuning-octave></staff-tuning><staff-tuning line="3"><tuning-step>D</tuning-step><tuning-octave>3</tuning-octave></staff-tuning><staff-tuning line="4"><tuning-step>G</tuning-step><tuning-octave>3</tuning-octave></staff-tuning><staff-tuning line="5"><tuning-step>B</tuning-step><tuning-octave>3</tuning-octave></staff-tuning><staff-tuning line="6"><tuning-step>E</tuning-step><tuning-octave>4</tuning-octave></staff-tuning><capo>2</capo></staff-details></attributes>
      <direction><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>120</per-minute></metronome></direction-type><sound tempo="120"/></direction>
      <harmony><root><root-step>E</root-step></root><kind>minor</kind></harmony>
      <barline location="left"><repeat direction="forward"/></barline>
      ${note(PITCH('E', 3) + '<notations><technical><string>4</string><fret>2</fret><hammer-on type="start">H</hammer-on></technical><slur type="start"/></notations>', 4)}
      ${note('<chord/>' + PITCH('B', 3) + '<notations><technical><string>3</string><fret>4</fret><bend><bend-alter>2</bend-alter></bend></technical></notations>', 4)}
      ${note(PITCH('G', 3) + '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification><tie type="start"/>', 4, 'eighth')}
      ${note('<rest/>', 4)}
      ${note('<grace/>' + PITCH('A', 3), 0, 'eighth')}
      ${note(PITCH('F', 3, '<alter>1</alter>') + '<dot/>', 8, 'half')}
      <backup><duration>16</duration></backup><forward><duration>4</duration></forward>
    </measure>
    <measure number="2">
      <attributes><time><beats>7</beats><beat-type>8</beat-type></time><transpose><chromatic>-2</chromatic></transpose></attributes>
      <direction><direction-type><words>D.C. al Fine</words></direction-type><sound tempo="90" dacapo="yes"/></direction>
      ${note(PITCH('E', 3), 14, 'half')}
      <barline location="right"><ending number="1" type="start"/><repeat direction="backward" times="2"/></barline>
    </measure>
  </part>
  <part id="P2">
    <measure number="1"><attributes><divisions>4</divisions><clef><sign>percussion</sign></clef></attributes>${note('<unpitched><display-step>F</display-step><display-octave>4</display-octave></unpitched><instrument id="P2-I36"/>', 16, 'whole')}</measure>
    <measure number="2">${note('<rest measure="yes"/>', 14, 'half')}</measure>
  </part>
</score-partwise>
`;

const CONTAINER = '<?xml version="1.0"?><container><rootfiles><rootfile full-path="score.xml"/></rootfiles></container>';
const mxl = (xml: string) =>
  writeZip([
    { name: 'META-INF/container.xml', data: utf8.encode(CONTAINER) },
    { name: 'score.xml', data: utf8.encode(xml) },
  ]);

const HUGE = ['2147483648', '-100000000', '999999999999', '100000'];

/** Put a huge or negative value where the file has a number, one number after another. */
function hugeNumber(i: number, seed: string): string {
  const spots = [...seed.matchAll(/(?<![A-Za-z"=\d#-])-?\d+(?!\d)/g)];
  // A stride with no common factor walks every spot and value before one comes round again.
  const k = (i * 7919) % (spots.length * HUGE.length);
  const m = spots[k % spots.length]!;
  return seed.slice(0, m.index) + HUGE[Math.floor(k / spots.length)]! + seed.slice(m.index + m[0].length);
}

export const targets: Targets = {
  'musicxml-numbers': {
    cases: 60,
    run: (i) => useImport('x.musicxml', utf8.encode(hugeNumber(i, MUSICXML))),
  },
  'atex-numbers': {
    cases: 60,
    run: (i) => {
      const seeds = atexTexts();
      return useImport('x.atex', utf8.encode(hugeNumber(Math.floor(i / seeds.length), seeds[i % seeds.length]!)));
    },
  },
  'gp-bytes': {
    cases: 40,
    run: (i, rng) => useImport('x.gp', damageBytes(rng, gpSeeds()[i % gpSeeds().length]!)),
  },
  'gp-xml': {
    cases: 40,
    run: async (i, rng) => useImport('x.gp', await damageGpif(rng, gpSeeds()[i % gpSeeds().length]!)),
  },
  // The older formats have no seed files here: a real header followed by noise.
  'gp-old': {
    cases: 20,
    run: (_i, rng) => {
      const header = rng.pick(['FICHIER GUITAR PRO v3.00', 'FICHIER GUITAR PRO v4.06', 'FICHIER GUITAR PRO v5.10', 'BCFZ', 'BCFS']);
      const noise = Uint8Array.from({ length: rng.int(2000) }, () => (rng.chance(0.6) ? rng.int(8) : rng.int(256)));
      const lead = header.startsWith('F') ? [header.length] : [];
      return useImport('x.gp5', new Uint8Array([...lead, ...utf8.encode(header), ...noise]));
    },
  },
  musicxml: {
    cases: 60,
    run: (_i, rng) =>
      useImport('x.musicxml', rng.chance(0.85) ? utf8.encode(damageText(rng, MUSICXML)) : damageBytes(rng, utf8.encode(MUSICXML))),
  },
  mxl: {
    cases: 20,
    run: (_i, rng) => useImport('x.mxl', rng.chance(0.5) ? damageBytes(rng, mxl(MUSICXML)) : mxl(damageText(rng, MUSICXML))),
  },
  atex: {
    cases: 60,
    run: (i, rng) => {
      const seeds = atexTexts();
      const seed = seeds[i % seeds.length]!;
      return useImport('x.atex', rng.chance(0.85) ? utf8.encode(damageText(rng, seed)) : damageBytes(rng, utf8.encode(seed)));
    },
  },
  'song-fields': {
    cases: 150,
    run: (i, rng) => {
      const seeds = songTexts();
      return useImport('x.json', utf8.encode(JSON.stringify(damageJson(rng, JSON.parse(seeds[i % seeds.length]!)))));
    },
  },
  'song-bytes': {
    cases: 60,
    run: (i, rng) => {
      const seeds = songTexts();
      const seed = seeds[i % seeds.length]!;
      return useImport('x.json', rng.chance(0.5) ? damageBytes(rng, utf8.encode(seed)) : utf8.encode(damageText(rng, seed)));
    },
  },
};
