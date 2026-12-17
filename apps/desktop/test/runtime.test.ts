import { describe, expect, test } from 'bun:test';
import { buildTimeline, type RawBar } from '../src/player/timeline.ts';
import {
  loopRange,
  openTarget,
  parseAudioCommand,
  parseControlCommand,
  parseOpenCommand,
  positionOf,
  sectionIndexFor,
} from '../src/runtime/runtime.ts';

const Q = 960;
const bar = (i: number, section: string | null = null): RawBar => ({
  masterBarIndex: i,
  startTick: i * 4 * Q,
  endTick: (i + 1) * 4 * Q,
  tempo: 120,
  tempoChanges: [],
  section,
  timeSignature: [4, 4],
});

// Intro (2 bars), Riff ×2 (2 bars per pass), Outro (1 bar).
const tl = buildTimeline([bar(0, 'Intro'), bar(1), bar(2, 'Riff'), bar(3), bar(4, 'Riff'), bar(5), bar(6, 'Outro')]);
const sections = [
  { id: 'intro', name: 'Intro' },
  { id: 'riff', name: 'Riff' },
  { id: 'outro', name: 'Outro' },
];

describe('runtime', () => {
  test('parseOpenCommand', () => {
    expect(parseOpenCommand({ v: 1, cmd: 'open', songId: 'A', bar: 2.7, loop: true, speed: 0.8, junk: 1 })).toEqual({
      songId: 'A',
      bar: 2,
      loop: true,
      speed: 0.8,
    });
    expect(parseOpenCommand({ cmd: 'seek', songId: 'A' })).toBeNull();
    expect(parseOpenCommand({ cmd: 'open', bar: 0, songId: 'A' })).toEqual({ songId: 'A' });
    expect(parseOpenCommand(null)).toBeNull();
  });

  test('sections resolve by id or name', () => {
    expect(sectionIndexFor(tl, sections, 'riff')).toBe(1);
    expect(sectionIndexFor(tl, null, 'Outro')).toBe(2);
    expect(sectionIndexFor(tl, sections, 'nope')).toBe(-1);
  });

  test('openTarget', () => {
    expect(openTarget(tl, sections, { songId: 'A', section: 'riff', bar: 2, loop: true })).toEqual({ bar: 3, loop: [2, 3] });
    expect(openTarget(tl, sections, { songId: 'A', section: 'riff', bar: 9 })).toEqual({ bar: 3, loop: null });
    expect(openTarget(tl, sections, { songId: 'A', bar: 5 })).toEqual({ bar: 4, loop: null });
    expect(openTarget(tl, sections, { songId: 'A', bar: 99, loop: true })).toEqual({ bar: 6, loop: [0, 6] });
    expect(openTarget(tl, sections, { songId: 'A', section: 'nope' })).toBeNull();
  });

  test('positionOf counts bars within the section pass', () => {
    expect(positionOf(tl, sections, 1)).toEqual({ section: 'intro', bar: 2 });
    expect(positionOf(tl, sections, 5)).toEqual({ section: 'riff', bar: 2 });
    expect(positionOf(tl, null, 6)).toEqual({ section: 'Outro', bar: 1 });
    expect(positionOf(tl, sections, 99)).toBeNull();
  });
});

describe('control commands', () => {
  test('parseControlCommand keeps valid fields only', () => {
    expect(parseControlCommand({ cmd: 'playback' })).toBeNull();
    expect(parseControlCommand({ cmd: 'playback', speed: 5 })).toBeNull();
    expect(parseControlCommand({ cmd: 'playback', speed: 0.5, playing: 'yes', seek: { bar: 0 } })).toEqual({ cmd: 'playback', speed: 0.5 });
    expect(parseControlCommand({ cmd: 'playback', loop: { enabled: true, fromBar: 2.9 } })).toEqual({
      cmd: 'playback',
      loop: { enabled: true, fromBar: 2 },
    });
    expect(parseControlCommand({ cmd: 'mixer', tracks: [] })).toBeNull();
    expect(parseControlCommand({ cmd: 'mixer', tracks: [{ index: 0 }, { index: -1, mute: true }, { index: 2, volume: 2 }] })).toBeNull();
    expect(parseControlCommand({ cmd: 'mixer', tracks: [{ index: 1, mute: true, volume: 0.5 }, { index: 0 }] })).toEqual({
      cmd: 'mixer',
      tracks: [{ index: 1, mute: true, volume: 0.5 }],
    });
  });

  test('loopRange', () => {
    expect(loopRange(tl, sections, { section: 'riff' })).toEqual([2, 3]);
    expect(loopRange(tl, sections, { section: 'riff', fromBar: 2, toBar: 9 })).toEqual([3, 3]);
    expect(loopRange(tl, sections, { section: 'nope' })).toBeNull();
    expect(loopRange(tl, sections, { fromBar: 3, toBar: 2 })).toEqual([1, 2]);
    expect(loopRange(tl, sections, { fromBar: 99 })).toEqual([6, 6]);
    expect(loopRange(tl, sections, { enabled: true })).toBeNull();
  });

  test('parses the playback and mixer commands the MCP server writes', async () => {
    const { readFileSync } = await import('node:fs');
    const read = (n: string) => JSON.parse(readFileSync(new URL(`../../../packages/fixtures/runtime/${n}`, import.meta.url), 'utf8'));
    expect(parseControlCommand(read('playback-command.json'))).toEqual({
      cmd: 'playback',
      playing: true,
      seek: { section: 'verse', bar: 2 },
      speed: 0.75,
      loop: { enabled: true, section: 'verse', fromBar: 1, toBar: 4 },
      metronome: true,
      countIn: false,
      trainer: false,
    });
    expect(parseControlCommand(read('mixer-command.json'))).toEqual({
      cmd: 'mixer',
      tracks: [
        { index: 0, mute: true },
        { index: 1, solo: true, volume: 0.6, pan: -0.5, reverb: 0.25 },
      ],
      reverb: 0.3,
    });
    expect(parseControlCommand({ v: 1, cmd: 'mixer', reverb: 0 })).toEqual({ cmd: 'mixer', tracks: [], reverb: 0 });
    expect(parseControlCommand({ v: 1, cmd: 'mixer', tracks: [{ index: 0, pan: 2 }] })).toBeNull();
    expect(parseControlCommand({ v: 1, cmd: 'mixer', tracks: [] })).toBeNull();
    const shared = read('shared-edit-command.json');
    expect(parseControlCommand(shared)).toEqual({ cmd: 'sharedEdit', songId: shared.songId, base: shared.base, song: shared.song });
    expect(parseControlCommand({ ...shared, editId: '01JX' })).toMatchObject({ cmd: 'sharedEdit', editId: '01JX' });
    expect(parseControlCommand({ ...shared, editId: '../x' })).not.toHaveProperty('editId');
    expect(parseControlCommand({ ...shared, songId: 'abc' })).toBeNull();
    expect(parseControlCommand({ ...shared, base: undefined })).toBeNull();
    expect(parseControlCommand({ ...shared, song: null })).toBeNull();
    const note = read('shared-note-command.json');
    expect(parseControlCommand(note)).toEqual({ cmd: 'sharedNote', songId: note.songId, bar: 3, track: 'gtr', text: note.text });
    expect(parseControlCommand({ ...note, bar: 0 })).toBeNull();
    expect(parseControlCommand({ ...note, text: ' ' })).toBeNull();
    expect(parseControlCommand({ v: 1, cmd: 'sharedNote', songId: note.songId, resolve: 'n1' })).toEqual({
      cmd: 'sharedNote',
      songId: note.songId,
      resolve: 'n1',
    });
  });
});

describe('shared runtime contract', () => {
  test('parses the open command the MCP server writes', async () => {
    const { readFileSync } = await import('node:fs');
    const cmd = JSON.parse(readFileSync(new URL('../../../packages/fixtures/runtime/open-command.json', import.meta.url), 'utf8'));
    expect(parseOpenCommand(cmd)).toEqual({ songId: cmd.songId, section: 'verse', bar: 3, loop: true, speed: 0.75 });
    expect(parseAudioCommand(cmd)).toBeNull();
  });
  test('parses the audio command the MCP server writes', async () => {
    const { readFileSync } = await import('node:fs');
    const cmd = JSON.parse(readFileSync(new URL('../../../packages/fixtures/runtime/audio-command.json', import.meta.url), 'utf8'));
    expect(parseAudioCommand(cmd)).toEqual({ reverb: 0.3, soundFont: cmd.soundFont });
    expect(parseOpenCommand(cmd)).toBeNull();
    expect(parseAudioCommand({ cmd: 'audio', reverb: 3 })).toBeNull();
    expect(parseAudioCommand({ cmd: 'audio', reverb: 0 })).toEqual({ reverb: 0 });
  });
});
