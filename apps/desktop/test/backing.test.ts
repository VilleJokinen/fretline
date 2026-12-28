import { describe, expect, test } from 'bun:test';
import {
  addClip,
  audibleClips,
  backingExt,
  clipFromImport,
  clipGain,
  clipSpan,
  emptyClips,
  fileTimeAt,
  parseClips,
  removeClip,
  serializeClips,
  updateClip,
  type ImportedFile,
} from '../src/backing/clips.ts';
import { buildTimeline } from '../src/player/timeline.ts';
import { fitZoom, gridLines, LEAD_MS, msToX, nearestBeat, numberedBars, peakRange, xToMs } from '../src/backing/scale.ts';
import { estimateTempo, firstBeat, gridError, markBeatOffset, nearestOnset, snapOffset, tapAlign } from '../src/backing/align.ts';
import { detectOnsets } from '../src/recording/onsets.ts';
import { scheduleFromStart } from '../src/backing/export.ts';
import { BackingImportError, computePeaks, describeImportError, encodePeaks, parsePeaks } from '../src/backing/backend.ts';
import { PRODUCT_NAME } from '../../../product-name.ts';

const imported = (over: Partial<ImportedFile> = {}): ImportedFile => ({
  id: '01JGA',
  file: '01JGA.mp3',
  peaks: '01JGA.peaks',
  codec: 'mp3',
  sampleRate: 44100,
  channels: 2,
  frames: 441000,
  durationMs: 10_000,
  bytes: 160_000,
  partial: false,
  ...over,
});

describe('clips.json', () => {
  test('round-trips and names clips after their file', () => {
    const c = clipFromImport(imported(), 'C:\\Music\\Blue Lines (backing).mp3', new Date('2026-12-18T10:00:00.123Z'));
    expect(c.name).toBe('Blue Lines (backing)');
    expect(c.addedAt).toBe('2026-12-18T10:00:00Z');
    const f = addClip(emptyClips(), c);
    expect(parseClips(serializeClips(f))).toEqual(f);
  });

  test('drops broken entries and clamps values', () => {
    const f = parseClips(
      JSON.stringify({
        version: 1,
        clips: [
          { id: 'a', file: '../x.mp3', durationMs: 1, sampleRate: 1 },
          { id: 'b', file: 'b.exe', durationMs: 1, sampleRate: 1 },
          { id: 'c', file: 'c.wav', durationMs: 1000, sampleRate: 48000, volume: 9, pan: -3, gainDb: 99, trimInMs: 5000, channels: 6 },
          { id: 'c', file: 'c2.wav', durationMs: 1000, sampleRate: 48000 },
        ],
      }),
    );
    expect(f.clips.map((c) => c.id)).toEqual(['c']);
    const c = f.clips[0]!;
    expect([c.volume, c.pan, c.gainDb, c.trimInMs, c.trimOutMs, c.channels]).toEqual([1.5, -1, 12, 1000, 0, 2]);
    expect(parseClips('nope')).toEqual(emptyClips());
    expect(parseClips(null)).toEqual(emptyClips());
  });

  test('update keeps trims inside the file', () => {
    let f = addClip(emptyClips(), clipFromImport(imported(), 'a.mp3'));
    f = updateClip(f, '01JGA', { trimInMs: 9_990, trimOutMs: 5_000, name: '  ' });
    const c = f.clips[0]!;
    expect(c.trimInMs).toBe(9_950);
    expect(c.trimOutMs).toBe(0);
    expect(c.name).toBe('a');
    expect(removeClip(f, '01JGA').clips).toEqual([]);
  });

  test('mute and solo', () => {
    const a = clipFromImport(imported({ id: 'a', file: 'a.mp3' }), 'a.mp3');
    const b = clipFromImport(imported({ id: 'b', file: 'b.mp3' }), 'b.mp3');
    expect(audibleClips([a, b]).map((c) => c.id)).toEqual(['a', 'b']);
    expect(audibleClips([{ ...a, solo: true }, b]).map((c) => c.id)).toEqual(['a']);
    expect(audibleClips([{ ...a, solo: true, mute: true }, b]).map((c) => c.id)).toEqual([]);
    expect(clipGain({ ...a, gainDb: 6, volume: 0.5 })).toBeCloseTo(0.998, 2);
  });

  test('song time to file time, with offset, trims and repeat', () => {
    const c = { ...clipFromImport(imported(), 'a.mp3'), offsetMs: -1000, trimInMs: 2000, trimOutMs: 3000 };
    // Plays file 2000…7000 at song 1000…6000.
    expect(clipSpan(c, 60_000)).toEqual({ startMs: 1000, endMs: 6000 });
    expect(fileTimeAt(c, 999, 60_000)).toBeNull();
    expect(fileTimeAt(c, 1000, 60_000)).toBe(2000);
    expect(fileTimeAt(c, 5999, 60_000)).toBe(6999);
    expect(fileTimeAt(c, 6000, 60_000)).toBeNull();
    const r = { ...c, repeat: true };
    expect(clipSpan(r, 60_000)).toEqual({ startMs: 1000, endMs: 60_000 });
    expect(fileTimeAt(r, 6000, 60_000)).toBe(2000);
    expect(fileTimeAt(r, 13_500, 60_000)).toBe(4500);
    expect(fileTimeAt(r, 60_000, 60_000)).toBeNull();
  });

  test('extensions', () => {
    expect(backingExt('a.MP3')).toBe('mp3');
    expect(backingExt('a.m4a')).toBe('m4a');
    expect(backingExt('a.wma')).toBeNull();
    expect(backingExt('mp3')).toBeNull();
  });
});

describe('import errors', () => {
  test('parse the Rust JSON errors', () => {
    const e = BackingImportError.from('{"code":"damaged","atMs":161000,"detail":"unexpected end of file"}');
    expect(e.code).toBe('damaged');
    expect(e.atMs).toBe(161000);
    expect(describeImportError(e, 'track03.mp3')).toEqual({
      title: "Couldn't read “track03.mp3”",
      body: 'The file is damaged, or only partly downloaded. Nothing was added to the song. Decode error at 2:41 (unexpected end of file).',
    });
    expect(BackingImportError.from(new Error('disk full')).code).toBe('failed');
  });

  test('each error has a message', () => {
    expect(
      describeImportError(BackingImportError.from('{"code":"unsupported","detail":"WMA isn\'t supported"}'), 'Intro.wma').body,
    ).toStartWith(`WMA isn't supported. ${PRODUCT_NAME} reads MP3`);
    expect(describeImportError(BackingImportError.from('{"code":"too-large","bytes":1503238553}'), 'Full concert.flac').body).toStartWith(
      '1.4 GB. Backing tracks are limited to 200.0 MB and 15 minutes',
    );
    expect(describeImportError(BackingImportError.from('{"code":"too-long","ms":5640000}'), 'x.flac').body).toStartWith('94:00 min.');
  });
});

describe('peaks', () => {
  test('compute, encode and parse', () => {
    const l = new Float32Array(600).map((_, i) => (i < 300 ? 0.5 : -1));
    const r = new Float32Array(600).map((_, i) => (i < 300 ? -0.5 : -1));
    const p = computePeaks([l, r], 256);
    expect(p.data.length).toBe(6);
    expect([...p.data]).toEqual([0, 0, -127, 0, -127, -127]);
    expect(parsePeaks(encodePeaks(p))).toEqual(p);
    expect(parsePeaks(new Uint8Array(10))).toBeNull();
  });
});

describe('timeline scale', () => {
  // 4 bars of 4/4 at 120 BPM: 2 s per bar.
  const tl = buildTimeline(
    [0, 1, 2, 3].map((i) => ({
      masterBarIndex: i,
      startTick: i * 3840,
      endTick: (i + 1) * 3840,
      tempo: 120,
      tempoChanges: [],
      section: null,
      timeSignature: [4, 4] as [number, number],
    })),
  );

  test('ms ↔ x round-trips, with a lead-in before bar 1', () => {
    const s = { pxPerMs: 0.1 };
    expect(msToX(s, 0)).toBe(LEAD_MS * 0.1);
    expect(xToMs(s, msToX(s, 1234))).toBeCloseTo(1234);
  });

  test('fit: the song fills the width, with what starts before bar 1', () => {
    expect(fitZoom(0, 8000, 800)).toBeCloseTo(0.1);
    expect(fitZoom(-2000, 8000, 800)).toBeCloseTo(0.08);
    // A song that is not there yet, and a window without width, give a zoom that works.
    expect(fitZoom(0, 0, 800)).toBe(0.8);
    expect(fitZoom(0, 8000, 0)).toBeGreaterThan(0);
  });

  test('bar numbers: at each part, all of them when there is room, and every fourth without parts', () => {
    const song = (bars: number, parts: Record<number, string>) =>
      buildTimeline(
        Array.from({ length: bars }, (_, i) => ({
          masterBarIndex: i,
          startTick: i * 3840,
          endTick: (i + 1) * 3840,
          tempo: 120,
          tempoChanges: [],
          section: parts[i] ?? null,
          timeSignature: [4, 4] as [number, number],
        })),
      );
    const bars = (...a: Parameters<typeof numberedBars>) => numberedBars(...a).map((b) => b.bar + 1);
    const withParts = song(16, { 2: 'Verse', 6: 'Chorus', 7: 'Break' });
    // A bar is 2 s: 20 px, then 100.
    expect(bars(withParts, { pxPerMs: 0.01 })).toEqual([1, 3, 7]);
    expect(bars(withParts, { pxPerMs: 0.05 })).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    expect(bars(song(16, {}), { pxPerMs: 0.01 })).toEqual([1, 5, 9, 13]);
    expect(bars(song(64, {}), { pxPerMs: 0.002 })).toEqual([1, 17, 33, 49]);
  });

  test('grid lines thin out when zoomed out', () => {
    expect(gridLines(tl, { pxPerMs: 0.1 }, 0, 8000).length).toBe(16);
    expect(gridLines(tl, { pxPerMs: 0.005 }, 0, 8000).every((g) => g.bar)).toBe(true);
  });

  test('nearest beat, half beat and bar, also before bar 1', () => {
    expect(nearestBeat(tl, 740)).toBe(500);
    expect(nearestBeat(tl, 740, 'half')).toBe(750);
    expect(nearestBeat(tl, 1400, 'bar')).toBe(2000);
    expect(nearestBeat(tl, -620)).toBe(-500);
  });

  test('peak range per pixel column', () => {
    const p = { framesPerPeak: 100, data: new Int8Array([-10, 10, -127, 127, 0, 0]) };
    // 1000 frames/s → 10 peaks per second → 100 ms per peak.
    expect(peakRange(p, 1000, 0, 100)).toEqual([-10 / 127, 10 / 127]);
    expect(peakRange(p, 1000, 50, 150)).toEqual([-1, 1]);
    expect(peakRange(p, 1000, 400, 500)).toBeNull();
    expect(peakRange(p, 1000, -200, -100)).toBeNull();
  });
});

describe('alignment', () => {
  // 8 bars of 4/4 at 120 BPM: beats every 500 ms.
  const tl = buildTimeline(
    Array.from({ length: 8 }, (_, i) => ({
      masterBarIndex: i,
      startTick: i * 3840,
      endTick: (i + 1) * 3840,
      tempo: 120,
      tempoChanges: [],
      section: null,
      timeSignature: [4, 4] as [number, number],
    })),
  );
  const base = clipFromImport(imported({ durationMs: 30_000 }), 'a.wav');

  /** Clicks (decaying 2 kHz bursts) every `everyMs` from `firstMs`, 44.1 kHz mono. */
  function clicks(firstMs: number, everyMs: number, seconds: number, rate = 44100): Float32Array {
    const x = new Float32Array(seconds * rate);
    for (let t = firstMs; t < seconds * 1000; t += everyMs) {
      const at = Math.round((t * rate) / 1000);
      for (let j = 0; j < 800 && at + j < x.length; j++) x[at + j] = Math.sin((2 * Math.PI * 2000 * j) / rate) * Math.exp(-j / 150) * 0.8;
    }
    return x;
  }

  test('snap moves the marked first beat onto the grid', () => {
    const c = { ...base, firstBeatMs: 730 };
    expect(snapOffset(c, 0, 'beat', tl)).toBe(-230);
    expect(snapOffset(c, 0, 'half', tl)).toBe(20);
    expect(snapOffset(c, 13, 'off', tl)).toBe(13);
    expect(snapOffset(c, 13, '10ms', tl)).toBe(10);
    expect(snapOffset({ ...base, trimInMs: 120 }, 0, 'beat', tl)).toBe(-120);
  });

  test('mark beat puts the hit on the nearest beat', () => {
    expect(markBeatOffset({ ...base, offsetMs: 100 }, 1230, tl)).toBe(100 + 1500 - 1330);
  });

  test('tap along: median miss and tempo', () => {
    const j = [3, -4, 6, -2, 0, 5, -6, 1, 2];
    const taps = j.map((e, i) => 1000 + i * 500 + 30 + e);
    const r = tapAlign(taps, tl)!;
    expect(r.shiftMs).toBeCloseTo(-31, 0);
    expect(r.bpm).toBeCloseTo(120, 0);
    expect(r.spreadMs).toBeLessThan(6);
    expect(tapAlign(taps.slice(0, 5), tl)).toBeNull();
  });

  test('auto-detect finds the first beat within 10 ms and the tempo', () => {
    const x = clicks(730, 612.2, 20); // 98 BPM
    const onsets = detectOnsets(x, 44100);
    const first = firstBeat(onsets)!;
    expect(Math.abs(first - 730)).toBeLessThan(10);
    const t = estimateTempo(onsets)!;
    expect(t.bpm).toBeCloseTo(98, 0);
    expect(t.confidence).toBeGreaterThan(0.8);
    // Mark beat refines a click 40 ms off to the hit.
    const hit = nearestOnset(onsets, 730 + 612.2 * 3 + 40, 120)!;
    expect(Math.abs(hit.ms - (730 + 612.2 * 3))).toBeLessThan(10);
  });

  test('grid error at the start and the end of the song', () => {
    // First beat on bar 1, file at 98 BPM against the tab's 120: it falls behind the grid.
    const c = { ...base, offsetMs: -730, firstBeatMs: 730, fileBpm: 98 };
    const g = gridError(c, tl)!;
    expect(g.firstMs).toBe(0);
    expect(g.lastMs).not.toBeNull();
    expect(gridError({ ...c, fileBpm: 120 }, tl)!.lastMs).toBeCloseTo(0, 6);
    expect(gridError(base, tl)).toBeNull();
  });
});

describe('export schedule', () => {
  const c = clipFromImport(imported({ durationMs: 10_000 }), 'a.wav');
  const v = (over: Partial<typeof c>) => ({ clip: { ...c, ...over }, buffer: {} as AudioBuffer });
  test('placed at its offset, trimmed, from song time 0', () => {
    expect(scheduleFromStart(v({ offsetMs: 500 }), 60_000)).toEqual({ whenS: 0.5, offsetS: 0, durationS: 10, loop: null, stopS: 10.5 });
    // Starts before bar 1: the early part is skipped.
    expect(scheduleFromStart(v({ offsetMs: -2000, trimInMs: 500 }), 60_000)).toEqual({
      whenS: 0,
      offsetS: 2,
      durationS: 8,
      loop: null,
      stopS: 8,
    });
    expect(scheduleFromStart(v({ offsetMs: -20_000 }), 60_000)).toBeNull();
    const r = scheduleFromStart(v({ repeat: true, trimOutMs: 6000 }), 30_000)!;
    expect(r.loop).toEqual({ start: 0, end: 4 });
    expect(r.stopS).toBe(30);
  });
});
