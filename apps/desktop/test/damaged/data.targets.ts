// Damaged bundles, backups, take and backing-track files, audio, settings and commands
// (docs/11-testing.md#damaged-input).

import * as alphaTab from '@coderline/alphatab';
import { readdirSync, readFileSync } from 'node:fs';
import { damageBytes, damageJson, damageText, join, type Rng } from '../../../../packages/fixtures/damage/mutate.ts';
import type { Targets } from '../../../../packages/fixtures/damage/runner.ts';
import { looksLikeSoundFont } from '../../src/player/soundfonts.ts';
import { verifyCert } from '../../src/account/cert.ts';
import { computePeaks, parsePeaks } from '../../src/backing/backend.ts';
import { clipFromImport, addClip, emptyClips, parseClips, serializeClips } from '../../src/backing/clips.ts';
import { openBackup, buildBackup, parseBackupState } from '../../src/library/backup.ts';
import { buildBundle, openBundle, importName, type BundleContent } from '../../src/library/bundle.ts';
import { readZip, writeZip, type ZipInput } from '../../src/library/zip.ts';
import { decodeFlac, encodeFlac, pcmFromWav, wavFromPcm } from '../../src/recording/flac.ts';
import { parseSpoolMeta, unpackSpool } from '../../src/recording/spool.ts';
import { addTake, emptyTakes, parseTakes, serializeTakes } from '../../src/recording/takes.ts';
import { decodeWav, encodeWav } from '../../src/recording/wav.ts';
import { parseControlCommand, parseAudioCommand, parseOpenCommand } from '../../src/runtime/runtime.ts';
import { DEFAULT_SETTINGS, mergeSettings, mergeViewState } from '../../src/settings/settings.ts';
import { parseInvite } from '../../src/shared/client.ts';
import { foldStats, emptySummary, parseStatsLog, parseStatsSummary } from '@fretline/song-core';
import { readable, useImport } from './imports.targets.ts';

const utf8 = new TextEncoder();
const text = (b: Uint8Array) => new TextDecoder().decode(b);
const songBytes = () =>
  new Uint8Array(readFileSync(new URL('../../../../packages/fixtures/valid/riff-drop-c-sharp.json', import.meta.url)));

/** `fn` may refuse its input, but only with an Error meant for a person. */
async function refuses(where: string, fn: () => unknown): Promise<boolean> {
  try {
    await fn();
    return false;
  } catch (e) {
    const err = e as Error;
    if (err.constructor !== Error && !/^[A-Z]\w*(Import|Share|Room)Error$/.test(err.name)) throw err;
    readable(err.message, where);
    return true;
  }
}

/** Every number in a parsed value must be finite: NaN and Infinity are saved as null. */
function finite(x: unknown, where: string): void {
  if (typeof x === 'number' && !Number.isFinite(x)) throw new Error(`${where}: ${x}`);
  if (x && typeof x === 'object' && !ArrayBuffer.isView(x)) for (const [k, v] of Object.entries(x)) finite(v, `${where}.${k}`);
}

/** What a lenient reader returns must be saved and read back as it is. */
function stable<T>(where: string, parse: (s: string) => T, write: (v: T) => string, input: string): void {
  const once = parse(input);
  finite(once, where);
  const again = parse(write(once));
  if (write(again) !== write(once)) throw new Error(`${where}: reads back differently after saving`);
}

/** Damage the text of a JSON file: its fields, or its bytes. */
const damaged = (rng: Rng, value: unknown): string =>
  rng.chance(0.8) ? (JSON.stringify(damageJson(rng, value)) ?? '') : damageText(rng, JSON.stringify(value));

// ── Seeds ────────────────────────────────────────────────────────────────

const take = (id: string) => ({
  id,
  name: `Take ${id}`,
  file: `${id}.wav`,
  createdAt: '2026-12-09T12:00:00.000Z',
  startMs: 500,
  offsetMs: 12,
  durationMs: 1000,
  punch: { from: 0, to: 1, base: 'T0' },
});
const takes = () => addTake(addTake(emptyTakes(), 'guitar', take('T1')), 'guitar', take('T2'), false);
const clips = () =>
  addClip(
    emptyClips(),
    clipFromImport(
      {
        id: 'C1',
        file: 'C1.mp3',
        peaks: 'C1.peaks',
        codec: 'mp3',
        sampleRate: 48000,
        channels: 2,
        frames: 48000,
        durationMs: 1000,
        bytes: 4,
        partial: false,
      },
      'Backing.mp3',
    ),
  );

const tone = () => Float32Array.from({ length: 2000 }, (_, i) => Math.sin(i / 20) / 2);
const wav = (format: 'pcm16' | 'pcm24' | 'float32' = 'pcm24') => encodeWav({ sampleRate: 48000, channels: [tone()] }, format);

function content(): BundleContent {
  const audio = wav();
  return {
    song: { fileName: 'song.json', bytes: songBytes(), title: 'Riff', artist: 'Me', tags: ['drop'] },
    takes: takes(),
    audio: new Map([
      ['T1.wav', audio],
      ['T2.wav', audio],
    ]),
    backing: {
      clips: clips(),
      files: new Map([
        ['C1.mp3', new Uint8Array([1, 2, 3, 4])],
        ['C1.peaks', new Uint8Array(20)],
      ]),
    },
  };
}

/** Damage one of a zip's files (their checksums stay right), its file names, or the zip itself. */
async function damageZip(rng: Rng, seed: Uint8Array, pick: (name: string) => boolean = () => true): Promise<Uint8Array> {
  if (rng.chance(0.25)) return damageBytes(rng, seed);
  const files: ZipInput[] = [];
  for (const e of await readZip(seed, 10_000)) files.push({ name: e.name, data: await e.read(64 << 20) });
  const chosen = rng.pick(files.filter((f) => pick(f.name)));
  if (rng.chance(0.08)) {
    if (rng.chance(0.5)) files.splice(files.indexOf(chosen), 1);
    else
      files.push({
        name: rng.pick([chosen.name, '../x', 'songs/../x.fretline', 'source.gp', 'recordings/x.wav']),
        data: chosen.data,
      });
  } else if (chosen.name.endsWith('.json')) chosen.data = utf8.encode(damaged(rng, JSON.parse(text(chosen.data))));
  else chosen.data = damageBytes(rng, chosen.data);
  return writeZip(files);
}

/** What importing a bundle reads, and the checks its song goes through. */
async function useBundle(bytes: Uint8Array): Promise<void> {
  await refuses('bundle', async () => {
    const b = await openBundle(bytes);
    finite(b.takes, 'takes');
    finite(b.backing, 'backing');
    for (const f of b.files) await b.readAudio(f);
    for (const f of b.backingFiles) await b.stream('backing', f, async () => {});
    if (b.song.fileName === 'song.json') await useImport(importName(b.song), b.song.bytes);
  });
}

const flacSeeds = () => {
  const dir = new URL('../fixtures/flac/', import.meta.url);
  return [
    ...readdirSync(dir)
      .sort()
      .map((f) => new Uint8Array(readFileSync(new URL(f, dir)))),
    encodeFlac(pcmFromWav(wav())),
    encodeFlac({ sampleRate: 44100, bits: 16, channels: [new Int32Array(100), Int32Array.from({ length: 100 }, (_, i) => i)] }),
  ];
};

let bank: Uint8Array | null = null;
const soundFont = () => (bank ??= new Uint8Array(readFileSync(new URL(import.meta.resolve('@coderline/alphatab/soundfont/sonivox.sf2')))));

/** An audio output that goes nowhere, for the synthesizer that reads SoundFonts. */
const silent = () => {
  const event = { on: () => {}, off: () => {} };
  return {
    sampleRate: 44100,
    open: () => {},
    play: () => {},
    pause: () => {},
    destroy: () => {},
    activate: () => {},
    addSamples: () => {},
    resetSamples: () => {},
    ready: event,
    samplesPlayed: event,
    sampleRequest: event,
  } as unknown as alphaTab.synth.ISynthOutput;
};

export const targets: Targets = {
  soundfont: {
    cases: 25,
    run: (_i, rng) => {
      const seed = soundFont();
      // The lists that say where everything is sit after the samples, at the end of the file.
      const tail = seed.length - 60_000;
      const bytes = rng.chance(0.3) ? damageBytes(rng, seed) : join(seed.subarray(0, tail), damageBytes(rng, seed.subarray(tail)));
      if (!looksLikeSoundFont(bytes)) return;
      // Refusing is fine (the player says the sounds didn't load); hanging or growing is not.
      try {
        new alphaTab.synth.AlphaSynth(silent(), 100).loadSoundFont(bytes, false);
      } catch (e) {
        if (!(e instanceof Error)) throw e;
      }
    },
  },
  bundle: {
    cases: 150,
    run: async (_i, rng) => useBundle(await damageZip(rng, buildBundle(content(), new Date(0)))),
  },
  backup: {
    cases: 60,
    run: async (_i, rng) => {
      const one = buildBundle(content(), new Date(0));
      const seed = buildBackup(
        [
          { title: 'One', bytes: one, takes: 2, backing: 1 },
          { title: 'Two', bytes: one, takes: 2, backing: 1 },
        ],
        new Date(0),
      );
      await refuses('backup', async () => {
        const b = await openBackup(await damageZip(rng, seed));
        for (const s of b.songs) {
          readable(`song ${s.title}`, 'backup title');
          finite(s.takes + s.backing, 'backup counts');
          // A damaged song is left out with a message; the others are still restored.
          await refuses('backup song', async () => useBundle(await s.read()));
        }
      });
    },
  },
  takes: { cases: 300, run: (_i, rng) => stable('takes.json', parseTakes, serializeTakes, damaged(rng, takes())) },
  clips: { cases: 300, run: (_i, rng) => stable('clips.json', parseClips, serializeClips, damaged(rng, clips())) },
  spool: {
    cases: 200,
    run: (_i, rng) => {
      const meta = {
        v: 1,
        songId: 's',
        key: 'gtr',
        takeId: 'T',
        createdAt: 'now',
        offsetMs: 1,
        keepFromMs: 0,
        keepToMs: 9,
        device: 'd',
        mapping: { clockOffset: 1, ctxAnchor: 2, outputMap: 3 },
      };
      finite(parseSpoolMeta(damaged(rng, meta)), 'spool meta');
      const packed = new Uint8Array(12 + 32 + 400);
      const v = new DataView(packed.buffer);
      v.setUint32(0, 2, true);
      v.setFloat64(4, 48000, true);
      const bytes = damageBytes(rng, packed);
      const out = unpackSpool(bytes.slice().buffer);
      if (out.samples.length * 4 > bytes.length || out.stamps.length * 16 > bytes.length) throw new Error('spool: made up data');
    },
  },
  peaks: {
    cases: 200,
    run: (_i, rng) => {
      const p = computePeaks([tone()]);
      const file = new Uint8Array(16 + p.data.length);
      file.set(utf8.encode('FLPK'));
      const v = new DataView(file.buffer);
      v.setUint32(4, 1, true);
      v.setUint32(8, p.framesPerPeak, true);
      v.setUint32(12, p.data.length / 2, true);
      const out = parsePeaks(damageBytes(rng, file));
      if (out && out.data.length > file.length * 4) throw new Error('peaks: made up data');
    },
  },
  wav: {
    cases: 200,
    run: async (i, rng) => {
      const bytes = damageBytes(rng, wav((['pcm16', 'pcm24', 'float32'] as const)[i % 3]!));
      const sized = (channels: { length: number }[]) => {
        if (channels.reduce((n, c) => n + c.length, 0) > bytes.length) throw new Error('wav: more samples than bytes');
      };
      await refuses('wav', () => sized(decodeWav(bytes).channels));
      // Takes on their way to the band.
      await refuses('wav to flac', () => sized(pcmFromWav(bytes).channels));
    },
  },
  flac: {
    cases: 200,
    run: async (i, rng) => {
      // Takes downloaded from the sync server.
      const seeds = flacSeeds();
      const seed = seeds[i % seeds.length]!;
      let bytes = damageBytes(rng, seed);
      // Now and then only the stream's own description: channels, depth, rate and length.
      if (rng.chance(0.3)) bytes = join(seed.subarray(0, 8), damageBytes(rng, seed.subarray(8, 42)), seed.subarray(42));
      await refuses('flac', () => wavFromPcm(decodeFlac(bytes)));
    },
  },
  settings: {
    cases: 400,
    run: (_i, rng) => {
      const seed = {
        ...DEFAULT_SETTINGS,
        shortcuts: { play: 'Space' },
        profile: { id: 'abc', name: 'N', color: '#fff' },
        recording: {
          ...DEFAULT_SETTINGS.recording,
          offsets: { d: 4 },
          calibrations: { d: { offsetMs: 1, spreadMs: 1, used: 3, total: 4, at: 'now' } },
        },
      };
      const s = mergeSettings(damageJson(rng, seed));
      finite(s, 'settings');
      const again = mergeSettings(JSON.parse(JSON.stringify(s)));
      // The profile id is made up when missing, so compare the rest.
      again.profile = s.profile;
      if (JSON.stringify(again) !== JSON.stringify(s)) throw new Error('settings: read back differently after saving');
    },
  },
  'view-state': {
    cases: 400,
    run: (_i, rng) => {
      const seed = {
        zoom: 1,
        view: 'page',
        speed: 1,
        loop: { firstBar: 0, lastBar: 3, enabled: true },
        mute: [0],
        solo: [1],
        volume: { 0: 1 },
        pan: { 1: 0.5 },
        reverbSend: { 0: 1 },
        reverb: 0.2,
        myTracks: [0],
        myPartMuted: true,
        shown: [0],
        programs: { 0: 30 },
        goalBpm: 120,
      };
      stable('view state', (s) => mergeViewState(JSON.parse(s || 'null')), JSON.stringify, JSON.stringify(damageJson(rng, seed)));
    },
  },
  'backup-state': {
    cases: 100,
    run: (_i, rng) => finite(parseBackupState(damageJson(rng, { lastBackupAt: 1, changedSince: 2, remindedAt: 3, warned: true })), 's'),
  },
  stats: {
    cases: 300,
    run: (_i, rng) => {
      const range = { section: 'a', fromBar: 1, toBar: 2 };
      const events = [
        { t: '2026-12-01T10:00:00.000Z', e: 'session_start' },
        { t: '2026-12-01T10:01:00.000Z', e: 'pass', range, bpm: 100, grade: 'good' },
        { t: '2026-12-01T10:02:00.000Z', e: 'session_end', playedMs: 1000 },
      ];
      const lines = events.map((e) => JSON.stringify(rng.chance(0.5) ? damageJson(rng, e) : e)).join('\n');
      const log = parseStatsLog(rng.chance(0.3) ? damageText(rng, lines) : lines);
      const summary = foldStats(emptySummary(), log);
      finite(summary, 'stats');
      const stored = parseStatsSummary(damaged(rng, summary));
      if (stored) foldStats(stored, log);
    },
  },
  commands: {
    cases: 400,
    run: (_i, rng) => {
      // What Claude (or anything writing to the data folder) can ask the app to do.
      const seed = rng.pick<unknown>([
        { cmd: 'open', songId: 'x', section: 'a', bar: 1, loop: true, speed: 1 },
        { cmd: 'audio', reverb: 0.5, soundFont: 'default' },
        { cmd: 'mixer', tracks: [{ index: 0, mute: true, volume: 1, pan: 0, reverb: 0 }], reverb: 0.5 },
        { cmd: 'playback', playing: true, seek: { section: 'a', bar: 1 }, speed: 1, loop: { enabled: true, fromBar: 1, toBar: 2 } },
        { cmd: 'sharedNote', songId: 'shared-x', bar: 1, text: 'hi' },
      ]);
      const v = damageJson(rng, seed);
      finite([parseOpenCommand(v), parseAudioCommand(v), parseControlCommand(v)], 'command');
    },
  },
  invite: {
    cases: 300,
    run: async (_i, rng) => {
      const link = `https://x.test/#s=https%3A%2F%2Fsync.test&r=${'a'.repeat(64)}&i=${'t'.repeat(30)}&n=Me&t=Song`;
      parseInvite(damageText(rng, link));
      await verifyCert(damageText(rng, 'eyJ2IjoxLCJraWQiOiJrIiwic3ViIjoiYSJ9.c2ln'), { k: 'A'.repeat(43) });
    },
  },
};
