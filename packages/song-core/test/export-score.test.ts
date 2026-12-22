/**
 * The export promise (docs/03#exported-formats): a song written to alphaTex or Guitar Pro and read
 * back plays the same song, note by note, except for the losses listed here. MIDI is write-only, so
 * it is read with the small parser below, which shares no code with the writer.
 */
import { describe, expect, test } from 'bun:test';
import { inflateRawSync } from 'node:zlib';
import * as alphaTab from '@coderline/alphatab';
import { BEND_AMOUNTS, DEFAULT_INSTRUMENT, DRUM_PIECES, INSTRUMENTS } from '../src/constants.ts';
import { expand } from '../src/expand.ts';
import { exportGuitarPro, exportMidi, gpCurve } from '../src/export-score.ts';
import { scoreToSong } from '../src/import-score.ts';
import { parseAlphaTex } from '../src/roundtrip.ts';
import type { Bend, Song, Whammy } from '../src/schema.ts';
import { toAlphaTex } from '../src/to-alphatex.ts';
import { parsePitch } from '../src/tuning.ts';
import { validate } from '../src/validate.ts';
import { baseSong, loadFixtures } from './helpers.ts';

const songs = loadFixtures('valid').map((f) => ({ name: f.name, song: validate(f.json).song! }));
const scoreOf = (song: Song) => {
  const r = parseAlphaTex(toAlphaTex(song).tex);
  expect(r.diagnostics).toEqual([]);
  return r.score!;
};
const settings = new alphaTab.Settings();
settings.core.logLevel = alphaTab.LogLevel.None;
const load = (bytes: Uint8Array) => alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, settings);

const viaTex = (song: Song) => scoreToSong(scoreOf(song)).song;
const viaGp = (song: Song) => scoreToSong(load(exportGuitarPro(scoreOf(song)).bytes)).song;

// ── What must survive ───────────────────────────────────────────────────────

const dedupe = (points: number[][]) => points.filter((p, i) => i === 0 || String(p) !== String(points[i - 1]));

/** Bends and whammy as curves, so a preset equals the same curve written out. */
function bendCurve(b: Bend | undefined): number[][] | undefined {
  if (!b) return undefined;
  if (b.type === 'custom') return dedupe(b.points);
  if (b.type === 'prebend') return [[0, BEND_AMOUNTS[b.amount]], [60, BEND_AMOUNTS[b.amount]]]; // prettier-ignore
  if (b.type === 'bendRelease') return [[0, 0], [20, BEND_AMOUNTS[b.amount]], [40, BEND_AMOUNTS[b.amount]], [60, 0]]; // prettier-ignore
  return [[0, 0], [60, BEND_AMOUNTS[b.type]]]; // prettier-ignore
}
function whammyCurve(w: Whammy | undefined): number[][] | undefined {
  if (!w) return undefined;
  if (w.type === 'custom') return dedupe(w.points);
  return w.type === 'dive' ? [[0, 0], [60, w.amount]] : [[0, 0], [30, w.amount], [60, 0]]; // prettier-ignore
}

const tracksOf = (song: Song) =>
  song.tracks.map((t) => ({
    name: t.name,
    kind: t.kind,
    instrument: INSTRUMENTS[t.instrument ?? DEFAULT_INSTRUMENT[t.kind]],
    tuning: t.tuning?.map((p) => parsePitch(p)),
    capo: t.capo ?? 0,
    // Files store volume and pan in 16 steps.
    volume: Math.round((t.volume ?? 0.8) * 16),
    pan: Math.round((t.pan ?? 0) * 8),
  }));

/** Every bar as it plays: repeats and arrangement unrolled, tempo and dynamics as they stand there. */
function timeline(song: Song) {
  const dynamic = new Map<string, string>();
  return expand(song, { unrollRepeats: true }).bars.map((bar) => ({
    timeSignature: bar.timeSignature,
    tempo: bar.tempo,
    tracks: song.tracks.map((t, ti) => {
      const beats = bar.tracks[t.id]?.beats ?? [];
      const marker = ti === 0 ? bar.marker : undefined;
      if (!marker && beats.every((b) => b.rest && !b.text)) return 'silent';
      // A bar with a marker and nothing else: only the text matters, not how the rest is split.
      if (!beats.some((b) => !b.rest)) return [marker, ...beats.map((b) => b.text)].filter(Boolean).join(' · ');
      return beats.map((b, i) => {
        if (b.dynamic) dynamic.set(t.id, b.dynamic);
        return {
          rhythm: [b.d, b.dots ?? 0, b.tuplet ?? null],
          rest: !!b.rest,
          notes: b.notes
            ?.map((n) => ({
              s: n.s,
              // A tied note repeats the fret before it; what is written there doesn't matter.
              f: n.tie ? 'tie' : n.f,
              tech: [...(n.tech ?? [])].sort(),
              bend: bendCurve(n.bend),
            }))
            .sort((x, y) => x.s - y.s),
          drums: b.drums && [...b.drums].sort(),
          pitches: b.pitches?.map((p) => parsePitch(p)!).sort((x, y) => x - y),
          chord: b.chord,
          pick: b.pick,
          tremolo: b.tremolo,
          whammy: whammyCurve(b.whammy),
          accent: !!b.accent,
          dynamic: b.rest ? null : (dynamic.get(t.id) ?? 'f'),
          text: [i === 0 ? marker : undefined, b.text].filter(Boolean).join(' · '),
        };
      });
    }),
  }));
}

/** Section name at every played bar, without the number a part played again later gets. */
const sectionNames = (song: Song) => expand(song, { unrollRepeats: true }).bars.map((b) => b.sectionName.replace(/ \d+$/, ''));

const expectSame = (back: Song, song: Song) => {
  expect(back.meta.title).toBe(song.meta.title);
  expect(back.meta.artist).toBe(song.meta.artist);
  expect(tracksOf(back)).toEqual(tracksOf(song));
  expect(sectionNames(back)).toEqual(sectionNames(song));
  expect(timeline(back)).toEqual(timeline(song));
};

/** The one curve in the fixtures alphaTab reads differently from a .gp file: see 'curves' below. */
function straightenCurves(song: Song): Song {
  const s = structuredClone(song);
  for (const sec of s.sections)
    for (const bar of sec.bars)
      for (const t of Object.values(bar.tracks ?? {}))
        for (const b of t.beats ?? [])
          for (const n of b.notes ?? [])
            if (n.bend?.type === 'custom' && String(n.bend.points) === '0,0,30,4,60,4') n.bend = { type: 'full' };
  return s;
}

describe('round trips', () => {
  for (const { name, song } of songs) {
    test(`${name}: alphaTex`, () => expectSame(viaTex(song), song));
    test(`${name}: Guitar Pro`, () => expectSame(viaGp(song), straightenCurves(song)));
  }

  test('repeat signs are written, not unrolled', () => {
    const song = songs.find((s) => s.name === 'claude-m0-speed-exercise')!.song;
    for (const back of [viaTex(song), viaGp(song)]) expect(back.sections.map((s) => s.repeat)).toEqual(song.sections.map((s) => s.repeat));
  });

  test('a marker on a bar where the first track is silent survives', () => {
    const song: Song = validate(baseSong()).song!;
    song.sections[0]!.bars.push({ marker: 'Solo' });
    for (const back of [viaTex(song), viaGp(song)]) expect(timeline(back)[1]!.tracks).toEqual(['Solo']);
  });

  test('names with quotes, umlauts, XML characters and backslashes', () => {
    const song: Song = validate(baseSong()).song!;
    song.meta.title = 'Yö "live" <1&2> \\ ]]> 東京';
    song.meta.artist = 'Ääni & Ångström';
    song.tracks[0]!.name = 'Gtr <L> "ä" ]]>';
    song.sections[0]!.name = 'A ]]> <b>';
    song.sections[0]!.bars[0]!.tracks!.gtr!.beats![0]!.text = 'let ]]> ring';
    for (const back of [viaTex(song), viaGp(song)]) expectSame(back, song);
  });

  test('what no other format holds is lost: flams, and the song’s own metadata', () => {
    const drums = songs.find((s) => s.name === 'drums-all-pieces')!.song;
    expect(JSON.stringify(drums)).toContain('"flam":true');
    const riff = songs.find((s) => s.name === 'claude-m0-three-section-song')!.song;
    expect(riff.key).toBe('Em');
    for (const via of [viaTex, viaGp]) {
      expect(JSON.stringify(via(drums))).not.toContain('flam');
      expect(via(riff).key).toBeUndefined();
      expect(Object.keys(via(riff).meta).sort()).toEqual(['artist', 'author', 'title'].filter((k) => k in riff.meta));
    }
  });
});

describe('Guitar Pro', () => {
  /** score.gpif from the .gp zip, read without alphaTab. */
  function gpif(bytes: Uint8Array): string {
    const b = Buffer.from(bytes);
    let at = b.readUInt32LE(b.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1')) + 16);
    while (b.readUInt32LE(at) === 0x02014b50) {
      const n = b.readUInt16LE(at + 28);
      const name = b.toString('utf8', at + 46, at + 46 + n);
      if (name === 'Content/score.gpif') {
        const local = b.readUInt32LE(at + 42);
        const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
        const data = b.subarray(start, start + b.readUInt32LE(at + 20));
        return (b.readUInt16LE(at + 10) === 8 ? inflateRawSync(data) : data).toString('utf8');
      }
      at += 46 + n + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
    }
    throw new Error('no score.gpif in the file');
  }

  test('the file itself holds the title, tracks, tunings, bends and whammy', () => {
    const song = songs.find((s) => s.name === 'all-techniques')!.song;
    const xml = gpif(exportGuitarPro(scoreOf(song)).bytes);
    expect(xml).toContain('<Title><![CDATA[All Techniques]]></Title>');
    expect(xml).toContain('<Pitches>40 45 50 55 59 64</Pitches>');
    const beats = song.sections.flatMap((s) => s.bars.flatMap((b) => Object.values(b.tracks ?? {}).flatMap((t) => t.beats ?? [])));
    expect(xml.split('name="Bended"').length - 1).toBe(beats.flatMap((b) => b.notes ?? []).filter((n) => n.bend).length);
    expect(xml.split('<Whammy ').length - 1).toBe(beats.filter((b) => b.whammy).length);
  });

  test('curves: up to three points and held bends as they are, longer ones simplified and reported', () => {
    const p = (...v: [number, number][]) => v.map(([offset, value]) => ({ offset, value }));
    expect(gpCurve(p([0, 0], [30, 4], [60, 4], [60, 4], [60, 4]))).toEqual({ points: p([0, 0], [30, 4], [60, 4]), exact: true });
    expect(gpCurve(p([0, 0], [20, 4], [40, 4], [60, 0]))).toEqual({ points: p([0, 0], [20, 4], [40, 4], [60, 0]), exact: true });
    expect(gpCurve(p([0, 0], [10, 1], [20, 6], [35, 6], [60, 2]))).toEqual({ points: p([0, 0], [20, 6], [35, 6], [60, 2]), exact: false });

    const song: Song = validate(baseSong()).song!;
    const beat = song.sections[0]!.bars[0]!.tracks!.gtr!.beats![0]!;
    beat.notes![0]!.bend = { type: 'custom', points: [[0, 0], [10, 1], [20, 6], [35, 6], [60, 0]] }; // prettier-ignore
    beat.whammy = { type: 'custom', points: [[0, 0], [10, -2], [20, -8], [40, -4], [60, 0]] }; // prettier-ignore
    const out = exportGuitarPro(scoreOf(song));
    expect(out.warnings).toEqual(['2 detailed bend or whammy curves were simplified']);
    const back = Object.values(scoreToSong(load(out.bytes)).song.sections[0]!.bars[0]!.tracks!)[0]!.beats![0]!;
    // The curve is still there, with its peak.
    expect(bendCurve(back.notes![0]!.bend)).toEqual([[0, 0], [20, 6], [35, 6], [60, 0]]); // prettier-ignore
    expect(whammyCurve(back.whammy)).toEqual([[0, 0], [20, -8], [60, 0]]); // prettier-ignore
  });

  test('a tab track with an unusual sound stays a tab track', () => {
    const song: Song = validate(baseSong()).song!;
    const score = scoreOf(song);
    score.tracks[0]!.playbackInfo.program = 105; // banjo
    expect(scoreToSong(load(exportGuitarPro(score).bytes)).song.tracks[0]!.kind).toBe('guitar');
  });
});

// ── MIDI ────────────────────────────────────────────────────────────────────

interface MidiNote {
  tick: number;
  end: number;
  key: number;
  channel: number;
}
interface Chunk {
  name?: string;
  notes: MidiNote[];
  programs: Map<number, number>;
  tempos: [tick: number, bpm: number][];
  signatures: [tick: number, num: number, den: number][];
  bends: number;
  end: number;
}

/** A Standard MIDI File reader: channel messages with running status, and meta events. */
function readMidi(bytes: Uint8Array): { format: number; division: number; chunks: Chunk[] } {
  const b = Buffer.from(bytes);
  expect(b.toString('latin1', 0, 4)).toBe('MThd');
  expect(b.readUInt32BE(4)).toBe(6);
  const [format, count, division] = [b.readUInt16BE(8), b.readUInt16BE(10), b.readUInt16BE(12)];
  const chunks: Chunk[] = [];
  let at = 14;
  for (let c = 0; c < count; c++) {
    expect(b.toString('latin1', at, at + 4)).toBe('MTrk');
    const stop = at + 8 + b.readUInt32BE(at + 4);
    at += 8;
    const chunk: Chunk = { notes: [], programs: new Map(), tempos: [], signatures: [], bends: 0, end: -1 };
    const open = new Map<string, MidiNote[]>();
    let tick = 0;
    let status = 0;
    const varint = () => {
      let v = 0;
      let x: number;
      do v = v * 128 + ((x = b[at++]!) & 127);
      while (x & 128);
      return v;
    };
    while (at < stop) {
      expect(chunk.end).toBe(-1); // nothing after End of Track
      tick += varint();
      if (b[at]! & 0x80) status = b[at++]!;
      if (status === 0xff) {
        const type = b[at++]!;
        const len = varint();
        const d = b.subarray(at, (at += len));
        if (type === 0x03) chunk.name = d.toString('utf8');
        else if (type === 0x51) chunk.tempos.push([tick, Math.round(60_000_000 / d.readUIntBE(0, 3))]);
        else if (type === 0x58) chunk.signatures.push([tick, d[0]!, 2 ** d[1]!]);
        else if (type === 0x2f) chunk.end = tick;
        continue;
      }
      expect(status).toBeGreaterThanOrEqual(0x80);
      expect(status).toBeLessThan(0xf0); // only standard channel messages: no private events
      const [kind, channel] = [status >> 4, status & 15];
      const d1 = b[at++]!;
      const d2 = kind === 0xc || kind === 0xd ? 0 : b[at++]!;
      expect(d1 | d2).toBeLessThan(128);
      const key = `${channel}/${d1}`;
      if (kind === 0x9 && d2 > 0) {
        const n = { tick, end: -1, key: d1, channel };
        chunk.notes.push(n);
        open.set(key, [...(open.get(key) ?? []), n]);
      } else if (kind === 0x8 || kind === 0x9) {
        const n = open.get(key)?.shift();
        if (n) n.end = tick;
      } else if (kind === 0xc) chunk.programs.set(channel, d1);
      else if (kind === 0xe) chunk.bends++;
    }
    expect(at).toBe(stop);
    chunks.push(chunk);
  }
  expect(at).toBe(b.length);
  return { format, division, chunks };
}

/**
 * Start (in quarter notes) and key of every note that is struck. Ties are held, and a note reached by
 * a legato slide is not struck again: the slide bends the note before it.
 */
function struck(song: Song, ti: number): { at: number; key: number | '?' }[] {
  const track = song.tracks[ti]!;
  const open = (track.tuning ?? []).map((p) => parsePitch(p)! + (track.capo ?? 0));
  const out: { at: number; key: number | '?' }[] = [];
  const slidTo = new Set<number>();
  const { bars } = expand(song, { unrollRepeats: true });
  // Units per quarter note, from a bar whose length is known.
  const perQuarter = bars[0]!.units / ((bars[0]!.timeSignature[0] * 4) / bars[0]!.timeSignature[1]);
  for (const bar of bars) {
    let at = bar.startUnits;
    for (const b of bar.tracks[track.id]?.beats ?? []) {
      const keys = [
        // Harmonics sound at another pitch and dead notes at a pitch of the player's own choosing: '?' matches any.
        ...(b.notes ?? [])
          .filter((n) => !n.tie && !slidTo.has(n.s))
          .map((n) => (n.f === 'x' || n.tech?.some((t) => /^(nh|ah|ph|th)$/.test(t)) ? '?' : open[n.s - 1]! + n.f)),
        ...(b.pitches ?? []).map((p) => parsePitch(p)!),
        ...(b.drums ?? []).map((d) => DRUM_PIECES[d]!),
      ];
      slidTo.clear();
      for (const n of b.notes ?? []) if (n.tech?.includes('sl')) slidTo.add(n.s);
      // Tremolo picking strikes the note again and again; only the first is looked for.
      for (const key of keys) out.push({ at: at / perQuarter, key });
      at += b.units;
    }
  }
  return out;
}

describe('MIDI', () => {
  for (const { name, song } of songs) {
    test(`${name}: every note, at its place, in its own named track`, () => {
      const midi = readMidi(exportMidi(scoreOf(song)).bytes);
      expect(midi.format).toBe(1);
      expect(midi.chunks.map((c) => c.name)).toEqual([song.meta.title, ...song.tracks.map((t) => t.name)]);
      expect(midi.chunks.every((c) => c.end >= 0)).toBe(true);
      const { bars } = expand(song, { unrollRepeats: true });
      const perQuarter = bars[0]!.units / ((bars[0]!.timeSignature[0] * 4) / bars[0]!.timeSignature[1]);

      // Tempo and time signature in force at every played bar.
      const inForce = <T extends [number, ...number[]]>(list: T[], tick: number) =>
        list
          .filter((x) => x[0] <= tick)
          .at(-1)!
          .slice(1);
      for (const bar of bars) {
        const tick = Math.round((bar.startUnits / perQuarter) * midi.division);
        expect(inForce(midi.chunks[0]!.tempos, tick)).toEqual([Math.round(bar.tempo)]);
        expect(inForce(midi.chunks[0]!.signatures, tick)).toEqual([...bar.timeSignature]);
      }

      song.tracks.forEach((t, ti) => {
        const chunk = midi.chunks[ti + 1]!;
        expect(chunk.notes.every((n) => n.end > n.tick)).toBe(true);
        expect(chunk.notes.every((n) => (n.channel === 9) === (t.kind === 'drums'))).toBe(true);
        if (t.kind !== 'drums')
          for (const ch of new Set(chunk.notes.map((n) => n.channel)))
            expect(chunk.programs.get(ch)).toBe(INSTRUMENTS[t.instrument ?? DEFAULT_INSTRUMENT[t.kind]] as number);
        // Tuplets don't fall on whole ticks: up to 1/50 of a quarter note off is the same place.
        const left = [...chunk.notes];
        const missing = struck(song, ti).filter(({ at, key }) => {
          const i = left.findIndex((n) => Math.abs(n.tick / midi.division - at) < 0.02 && (key === '?' || n.key === key));
          if (i >= 0) left.splice(i, 1);
          return i < 0;
        });
        expect(missing).toEqual([]);
      });
    });
  }

  test('bends are written as pitch bend', () => {
    const song = songs.find((s) => s.name === 'all-techniques')!.song;
    expect(readMidi(exportMidi(scoreOf(song)).bytes).chunks[1]!.bends).toBeGreaterThan(20);
  });

  test('tracks never share a channel, and none but drums uses the drum channel', () => {
    // Eight tracks is the most a song holds; the fifth used to get channel 10 (drums) for its bends.
    const song: Song = validate(baseSong()).song!;
    const beats = [{ d: 1, notes: [{ s: 6, f: 0, bend: { type: 'full' as const } }] }];
    song.tracks = Array.from({ length: 8 }, (_, i) => ({ ...song.tracks[0]!, id: `g${i}`, name: `G${i}` }));
    song.sections[0]!.bars = [{ tracks: Object.fromEntries(song.tracks.map((t) => [t.id, { beats }])) }];
    const { chunks } = readMidi(exportMidi(scoreOf(song)).bytes);
    const used = chunks.slice(1).map((c) => new Set(c.notes.map((n) => n.channel)));
    expect(used.every((s) => s.size > 0 && !s.has(9))).toBe(true);
    expect(new Set(used.flatMap((s) => [...s])).size).toBe(used.reduce((n, s) => n + s.size, 0));
  });
});
