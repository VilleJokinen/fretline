// The MCP server and the app talk through files (docs/09). These tests pin the server's side to the
// shared fixtures in packages/fixtures/runtime/, which the Rust shell and the UI test against too.

import { afterEach, expect, test } from 'bun:test';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { queueAudio, queueMixer, queueOpen, queuePlayback, readAppStatus } from '../src/runtime.ts';
import { FIXTURES, tempRoot } from './helpers.ts';

const fixture = (name: string) => JSON.parse(readFileSync(join(FIXTURES, 'runtime', name), 'utf8'));

let cleanup = () => {};
afterEach(() => cleanup());

test('queueOpen writes exactly the shared open-command shape', async () => {
  const t = tempRoot();
  cleanup = t.cleanup;
  const expected = fixture('open-command.json');
  const now = new Date(expected.createdAt);
  await queueOpen(t.root, { songId: expected.songId, loop: true, section: 'verse', bar: 3, speed: 0.75 }, now);
  const [name] = readdirSync(join(t.root, 'runtime', 'commands'));
  // The app orders and ages commands by the ULID file name (runtime.rs), so it must carry the creation time.
  expect(name).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}\.json$/);
  const decodeTime = (id: string) => [...id.slice(0, 10)].reduce((t, c) => t * 32 + '0123456789ABCDEFGHJKMNPQRSTVWXYZ'.indexOf(c), 0);
  expect(decodeTime(name!)).toBe(now.getTime());
  expect(JSON.parse(readFileSync(join(t.root, 'runtime', 'commands', name!), 'utf8'))).toEqual(expected);
});

test('readAppStatus understands the shared heartbeat', async () => {
  const t = tempRoot();
  cleanup = t.cleanup;
  const hb = fixture('heartbeat.json');
  mkdirSync(join(t.root, 'runtime'));
  writeFileSync(join(t.root, 'runtime', 'app.json'), JSON.stringify(hb));
  const at = Date.parse(hb.updatedAt);
  expect(await readAppStatus(t.root, at + 1000)).toEqual({
    running: true,
    version: hb.version,
    openSongId: hb.openSongId,
    position: hb.position,
    reverb: hb.reverb,
    playing: true,
    practice: hb.practice,
    tracks: hb.tracks,
    editor: hb.editor,
    mode: 'edit',
  });
  expect(await readAppStatus(t.root, at + 60_000)).toEqual({ running: false, lastSeen: new Date(at).toISOString() });
});

test('queueAudio writes exactly the shared audio-command shape', async () => {
  const t = tempRoot();
  cleanup = t.cleanup;
  const expected = fixture('audio-command.json');
  await queueAudio(t.root, { reverb: 0.3, soundFont: expected.soundFont }, new Date(expected.createdAt));
  const [name] = readdirSync(join(t.root, 'runtime', 'commands'));
  expect(JSON.parse(readFileSync(join(t.root, 'runtime', 'commands', name!), 'utf8'))).toEqual(expected);
});

test('queuePlayback and queueMixer write exactly the shared command shapes', async () => {
  const t = tempRoot();
  cleanup = t.cleanup;
  const pb = fixture('playback-command.json');
  const { v: _v, cmd: _c, createdAt, ...fields } = pb;
  await queuePlayback(t.root, fields, new Date(createdAt));
  const mx = fixture('mixer-command.json');
  await queueMixer(t.root, mx.tracks, new Date(new Date(mx.createdAt).getTime() + 1), mx.reverb);
  const dir = join(t.root, 'runtime', 'commands');
  const [a, b] = readdirSync(dir).sort();
  expect(JSON.parse(readFileSync(join(dir, a!), 'utf8'))).toEqual(pb);
  expect(JSON.parse(readFileSync(join(dir, b!), 'utf8'))).toEqual({
    ...mx,
    createdAt: new Date(new Date(mx.createdAt).getTime() + 1).toISOString(),
  });
});
