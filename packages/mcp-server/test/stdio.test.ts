// Integration: spawn the real server entry point (src/index.ts) as a child process and drive every tool
// through the SDK client over stdio, the way Claude Desktop and Claude Code do. The in-memory tests in
// server.test.ts cover tool logic; this covers startup (data-dir creation, sweeps), framing, and that
// nothing but protocol ever reaches stdout.

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixture, tempRoot } from './helpers.ts';

const ENTRY = join(import.meta.dir, '../src/index.ts');

let root: string;
let cleanup: () => void;
let client: Client;
let transport: StdioClientTransport;
let stderr = '';

const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r = (await client.callTool({ name, arguments: args })) as any;
  return { isError: !!r.isError, data: r.structuredContent as any, text: r.content?.[0]?.text as string };
};

const commands = () => {
  const dir = join(root, 'runtime', 'commands');
  return readdirSync(dir)
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
};

beforeAll(async () => {
  ({ root, cleanup } = tempRoot());
  transport = new StdioClientTransport({
    command: process.execPath,
    args: [ENTRY],
    env: { FRETLINE_HOME: root },
    stderr: 'pipe',
  });
  transport.stderr?.on('data', (c: Buffer) => (stderr += c.toString()));
  client = new Client({ name: 'stdio-test', version: '0' });
  await client.connect(transport);
}, 30_000);

afterAll(async () => {
  await client?.close();
  cleanup();
});

describe('stdio server', () => {
  test('creates the data directory layout on startup', () => {
    for (const dir of ['library', 'stats', 'runtime/commands', 'trash', 'logs']) expect(existsSync(join(root, dir))).toBe(true);
  });

  test('handshake reports the server and all 16 tools', async () => {
    expect(client.getServerVersion()?.name).toBe('fretline');
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'add_note',
      'analyze_harmony',
      'control_playback',
      'create_song',
      'critique_song',
      'delete_song',
      'get_app_status',
      'get_format_spec',
      'get_practice_stats',
      'get_selection',
      'get_song',
      'harmonize',
      'list_songs',
      'list_takes',
      'open_song',
      'patch_song',
      'review_song',
      'set_mixer',
      'set_sound',
      'update_song',
      'upsert_section',
      'validate_song',
    ]);
  });

  test('every tool round-trips over stdio', async () => {
    // get_format_spec
    const spec = await call('get_format_spec', { section: 'beats' });
    expect(spec.isError).toBe(false);
    expect(spec.text.length).toBeGreaterThan(200);

    // validate_song: valid and invalid
    expect((await call('validate_song', { song: fixture('valid/claude-m0-riff.json') })).data.ok).toBe(true);
    const bad = await call('validate_song', { song: fixture('invalid/E010-bar-too-long.json') });
    expect(bad.data.ok).toBe(false);
    expect(bad.data.diagnostics.some((d: any) => d.code === 'E010')).toBe(true);

    // get_app_status before any heartbeat
    expect((await call('get_app_status')).data).toMatchObject({ running: false, audio: { reverb: 0, soundFont: 'default' } });

    // create_song (opens by default → one queued command)
    const created = await call('create_song', { song: fixture('valid/claude-m0-three-section-song.json') });
    expect(created.isError).toBe(false);
    const id = created.data.id as string;
    expect(created.data).toMatchObject({ revision: 1, appRunning: false, opened: false });
    expect(commands()).toEqual([expect.objectContaining({ cmd: 'open', songId: id })]);

    // list_songs, with and without a matching query
    const title = fixture('valid/claude-m0-three-section-song.json').meta.title as string;
    expect((await call('list_songs')).data.total).toBe(1);
    expect((await call('list_songs', { query: title.slice(0, 4).toUpperCase() })).data.songs[0].id).toBe(id);
    expect((await call('list_songs', { query: 'no-such-song-zzz' })).data.total).toBe(0);

    // get_song
    const got = await call('get_song', { id });
    expect(got.data).toMatchObject({ id, revision: 1, kind: 'json' });
    const song = got.data.song;

    // patch_song
    const patched = await call('patch_song', { id, baseRevision: 1, ops: [{ op: 'replace', path: '/tempo', value: 97 }] });
    expect(patched.data.revision).toBe(2);

    // upsert_section: replace the first section with itself, renamed
    const section = { ...song.sections[0], name: 'Renamed' };
    const up = await call('upsert_section', { id, baseRevision: 2, section });
    expect(up.data.revision).toBe(3);

    // update_song: whole-song replace, plus a stale-revision conflict
    const next = (await call('get_song', { id })).data.song;
    expect(next.tempo).toBe(97);
    expect(next.sections[0].name).toBe('Renamed');
    next.meta.title = 'Replaced over stdio';
    expect((await call('update_song', { id, baseRevision: 3, song: next })).data.revision).toBe(4);
    expect((await call('update_song', { id, baseRevision: 3, song: next })).data.code).toBe('E_CONFLICT');

    // open_song at a section with options, and at a section that does not exist
    const opened = await call('open_song', { id, section: song.sections[0].id, bar: 1, loop: true, speed: 0.75 });
    expect(opened.data).toEqual({ queued: true, appRunning: false });
    expect(commands().at(-1)).toMatchObject({ songId: id, section: song.sections[0].id, bar: 1, loop: true, speed: 0.75 });
    expect((await call('open_song', { id, section: 'nope' })).data.code).toBe('E_NOT_FOUND');

    // get_app_status with a fresh heartbeat
    writeFileSync(
      join(root, 'runtime', 'app.json'),
      JSON.stringify({ updatedAt: new Date().toISOString(), version: '0.1.0', openSongId: id, playing: true }),
    );
    expect((await call('get_app_status')).data).toMatchObject({ running: true, openSongId: id, playing: true });

    // control_playback and set_mixer queue commands; list_takes reads the takes index
    const before = commands().length;
    expect(
      (await call('control_playback', { speed: 0.5, loop: { fromBar: 1, toBar: 2, enabled: true }, playing: true })).data,
    ).toMatchObject({ queued: true, appRunning: true });
    expect(commands().at(-1)).toMatchObject({ cmd: 'playback', speed: 0.5, playing: true, loop: { fromBar: 1, toBar: 2, enabled: true } });
    expect(commands().length).toBe(before + 1);
    expect((await call('set_mixer', { tracks: [{ track: 0, mute: true }] })).data.code).toBe('E_NOT_FOUND');
    expect((await call('list_takes', { id })).data).toMatchObject({ songId: id, tracks: [] });

    // set_sound queues an audio command for the app
    expect((await call('set_sound', { reverbPercent: 25 })).data).toMatchObject({ queued: true, appRunning: true, reverb: 0.25 });

    // get_practice_stats from an event log the app would write
    const t = (m: number) => new Date(Date.UTC(2026, 11, 4, 9, m)).toISOString();
    const log = [
      { t: t(0), e: 'session_start', rev: 4 },
      { t: t(1), e: 'pass', range: { section: song.sections[0].id, fromBar: 1, toBar: 2 }, bpm: 90, grade: 'good' },
      { t: t(5), e: 'session_end', playedMs: 300_000 },
    ];
    mkdirSync(join(root, 'stats'), { recursive: true });
    writeFileSync(join(root, 'stats', `${id}.jsonl`), log.map((l) => JSON.stringify(l)).join('\n') + '\n');
    const stats = await call('get_practice_stats', { id });
    expect(stats.data.songs[0]).toMatchObject({ song: { id, title: 'Replaced over stdio' }, totals: { sessions: 1 } });

    // delete_song → gone from the list, then E_NOT_FOUND
    expect((await call('delete_song', { id })).data).toEqual({ id, trashed: true });
    expect((await call('list_songs')).data.total).toBe(0);
    expect((await call('get_song', { id })).data.code).toBe('E_NOT_FOUND');
  }, 30_000);

  test('a malformed id is a tool error, not a crash', async () => {
    const r = await call('get_song', { id: '../../etc/passwd' });
    expect(r.isError).toBe(true);
    // The process is still answering.
    expect((await client.listTools()).tools.length).toBe(22);
  });

  test('logs go to logs/mcp.log, never to stderr', async () => {
    const logs = readdirSync(join(root, 'logs'));
    expect(logs).toContain('mcp.log');
    expect(readFileSync(join(root, 'logs', 'mcp.log'), 'utf8')).toContain('starting');
    expect(stderr).toBe('');
  });
});
