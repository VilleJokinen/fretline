import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { INSTRUMENT_NAMES, planCompaction } from '@fretline/song-core';
import { SERVER_VERSION } from '../src/version.ts';
import { compareVersions, clientFileName } from '../src/runtime.ts';
import { connect, fixture, tempRoot } from './helpers.ts';

let root: string;
let cleanup: () => void;
let s: Awaited<ReturnType<typeof connect>>;

beforeEach(async () => {
  ({ root, cleanup } = tempRoot());
  s = await connect(root);
});
afterEach(async () => {
  await s.close();
  cleanup();
});

const commands = () => {
  const dir = join(root, 'runtime', 'commands');
  return existsSync(dir) ? readdirSync(dir).map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8'))) : [];
};

const heartbeat = (extra = {}) => {
  mkdirSync(join(root, 'runtime'), { recursive: true });
  writeFileSync(
    join(root, 'runtime', 'app.json'),
    JSON.stringify({ pid: 1, version: '0.1.0', updatedAt: new Date().toISOString(), ...extra }),
  );
};

describe('tool list', () => {
  test('names and description length', async () => {
    const { tools } = await s.client.listTools();
    expect(tools.map((t) => t.name).sort()).toMatchSnapshot();
    for (const t of tools) expect(t.description!.length).toBeLessThanOrEqual(600);
    // Loose song input: the tool list must stay small (docs/14 Q5). Raised from 17,000 for add_note (shared songs' notes), then for analyze_harmony and harmonize, then for critique_song's track and set_mixer pan/reverb, then for drafts of shared-song edits (docs/34). Lowered to 21,100 after shortening the shared id and baseRevision descriptions. Raised to 21,200 for get_song's section and full (large songs).
    expect(JSON.stringify(tools).length).toBeLessThan(21_200);
  });
});

describe('writing', () => {
  test('create_song rejects an invalid song with diagnostics', async () => {
    const r = await s.call('create_song', { song: fixture('invalid/E010-bar-too-long.json') });
    expect(r.isError).toBe(true);
    expect(r.data.code).toBe('E_INVALID');
    expect(r.data.diagnostics.some((d: any) => d.code === 'E010')).toBe(true);
    expect(r.text).toContain('E010');
    expect(await s.lib.list()).toEqual([]);
  });

  test('create_song saves, queues open, and get_song reads it', async () => {
    const r = await s.call('create_song', { song: fixture('valid/riff-drop-c-sharp.json') });
    expect(r.isError).toBe(false);
    expect(r.data).toMatchObject({ revision: 1, appRunning: false });
    const [cmd] = commands();
    expect(cmd).toMatchObject({ v: 1, cmd: 'open', songId: r.data.id });
    const g = await s.call('get_song', { id: r.data.id });
    expect(g.data).toMatchObject({ id: r.data.id, revision: 1, kind: 'json' });
    expect(g.data.song.meta.id).toBe(r.data.id);
  });

  test('create_song accepts a JSON string and open: false', async () => {
    const r = await s.call('create_song', { song: JSON.stringify(fixture('valid/minimal.json')), open: false });
    expect(r.isError).toBe(false);
    expect(commands()).toEqual([]);
  });

  test('writes wait while the user has unsaved edits in the tab editor (E_EDITING)', async () => {
    const { data } = await s.call('create_song', { song: fixture('valid/minimal.json'), open: false });
    const editor = (dirty: boolean) => heartbeat({ editor: { songId: data.id, revision: 1, dirty, caret: null, selection: null } });
    const patch = (value: number) =>
      s.call('patch_song', { id: data.id, baseRevision: 1, ops: [{ op: 'replace', path: '/tempo', value }] });

    editor(true);
    const blocked = await patch(90);
    expect(blocked.isError).toBe(true);
    expect(blocked.data.code).toBe('E_EDITING');
    expect((await s.call('delete_song', { id: data.id })).data.code).toBe('E_EDITING');
    expect((await s.call('get_app_status', {})).text).toContain('unsaved changes');

    // Saved (clean) editor: Claude may write, and the app reloads the new revision.
    editor(false);
    expect((await patch(90)).data.revision).toBe(2);
  });

  test('get_selection resolves the editor selection to sections, bars and beats', async () => {
    const { data } = await s.call('create_song', { song: fixture('valid/riff-drop-c-sharp.json'), open: false });
    const editor = (selection: unknown, dirty = false) =>
      heartbeat({ editor: { songId: data.id, revision: 1, dirty, caret: null, selection } });

    editor(null);
    expect((await s.call('get_selection', {})).text).toBe('Nothing is selected in the tab editor.');
    editor({ trackId: 'gtr', from: { bar: 0, beat: 3 }, to: { bar: 1, beat: 0 } }, true);
    const r = await s.call('get_selection', {});
    expect(r.isError).toBe(false);
    const bars = r.data.selection.bars;
    expect(bars.map((b: any) => [b.section, b.sectionBar, b.path, b.firstBeat, b.lastBeat])).toEqual([
      ['riff', 1, '/sections/0/bars/0', 4, 7],
      ['end', 1, '/sections/1/bars/0', 1, 1],
    ]);
    expect(bars[0].beats[2].chord).toBe('F#5');
    expect(r.text).toContain('riff bar 1 (beats 4–7)');
    expect(r.text).toContain('not saved yet');
    expect((await s.call('get_app_status', {})).text).toContain('get_selection');
    editor({ trackId: 'gtr', from: { bar: 0, beat: 0 }, to: { bar: 9, beat: 0 } });
    expect((await s.call('get_selection', {})).data.code).toBe('E_CONFLICT');
  });

  test('analyze_harmony and harmonize', async () => {
    const { data } = await s.call('create_song', { song: fixture('valid/claude-m0-riff.json'), open: false });
    const a = await s.call('analyze_harmony', { id: data.id });
    expect(a.isError).toBe(false);
    expect(a.text).toContain('Song key:');
    expect(a.data.melodyTrack).toBeTruthy();
    expect(a.data.chords.length).toBeGreaterThan(0);
    expect(a.data.chords[0].bar).toBe(1);

    const h = await s.call('harmonize', { id: data.id, baseRevision: 1 });
    expect(h.isError).toBe(false);
    expect(h.data.revision).toBe(2);
    expect(h.data.created.length).toBe(1);
    const song = (await s.call('get_song', { id: data.id })).data.song;
    expect(song.tracks.some((t: any) => t.id === h.data.tracks[0])).toBe(true);

    // Existing target with notes: refused unless overwrite is explicit.
    const again = await s.call('harmonize', {
      id: data.id,
      baseRevision: 2,
      source: a.data.melodyTrack,
      target: h.data.tracks[0],
      interval: 5,
    });
    expect(again.data.code).toBe('E_EXISTS');
    const over = await s.call('harmonize', {
      id: data.id,
      baseRevision: 2,
      source: a.data.melodyTrack,
      target: h.data.tracks[0],
      interval: 5,
      overwrite: true,
    });
    expect(over.isError).toBe(false);
    expect(over.data.overwritten).toBeGreaterThan(0);

    expect((await s.call('harmonize', { id: data.id, baseRevision: 3, source: 'nope' })).data.code).toBe('E_NOT_FOUND');
    expect((await s.call('harmonize', { id: data.id, baseRevision: 1 })).data.code).toBe('E_CONFLICT');
  });

  test('patch_song, conflict, upsert_section', async () => {
    const { data } = await s.call('create_song', { song: fixture('valid/claude-m0-three-section-song.json'), open: false });
    const p = await s.call('patch_song', { id: data.id, baseRevision: 1, ops: [{ op: 'replace', path: '/tempo', value: 90 }] });
    expect(p.data.revision).toBe(2);
    const stale = await s.call('patch_song', { id: data.id, baseRevision: 1, ops: [{ op: 'replace', path: '/tempo', value: 91 }] });
    expect(stale.isError).toBe(true);
    expect(stale.data.code).toBe('E_CONFLICT');

    const bad = await s.call('patch_song', { id: data.id, baseRevision: 2, ops: [{ op: 'replace', path: '/tempo', value: 5 }] });
    expect(bad.data.code).toBe('E_INVALID');

    const song = (await s.call('get_song', { id: data.id })).data.song;
    const first = song.sections[0];
    const u = await s.call('upsert_section', {
      id: data.id,
      baseRevision: 2,
      section: { ...first, id: 'outro', name: 'Outro' },
      arrangement: [...(song.arrangement ?? song.sections.map((x: any) => x.id)), 'outro'],
    });
    expect(u.isError).toBe(false);
    const after = (await s.call('get_song', { id: data.id })).data.song;
    expect(after.sections.at(-1).id).toBe('outro');
    expect(after.meta.revision).toBe(3);
  });

  test('delete_song and unknown ids', async () => {
    const { data } = await s.call('create_song', { song: fixture('valid/minimal.json'), open: false });
    expect((await s.call('delete_song', { id: data.id })).data.trashed).toBe(true);
    const g = await s.call('get_song', { id: data.id });
    expect(g.data.code).toBe('E_NOT_FOUND');
    expect((await s.call('get_song', { id: '../../etc' })).data.code).toBe('E_NOT_FOUND');
  });
});

describe('reading', () => {
  test('validate_song reports without saving', async () => {
    const ok = await s.call('validate_song', { song: fixture('valid/minimal.json') });
    expect(ok.data.ok).toBe(true);
    const bad = await s.call('validate_song', { song: fixture('invalid/E030-string-out-of-range.json') });
    expect(bad.isError).toBe(false);
    expect(bad.data.ok).toBe(false);
    expect(bad.text).toContain('E030');
  });

  test('review_song reviews a draft or a saved song, and rejects an invalid one', async () => {
    const draft = fixture('valid/riff-drop-c-sharp.json');
    const r = await s.call('review_song', { song: draft });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('## Facts per section');
    expect(await s.lib.list()).toEqual([]);
    const created = await s.call('create_song', { song: draft, open: false });
    expect((await s.call('review_song', { id: created.data.id })).text).toContain('# Review:');
    expect((await s.call('review_song', { song: fixture('invalid/E010-bar-too-long.json') })).isError).toBe(true);
    expect((await s.call('review_song', {})).isError).toBe(true);
  });

  test('create_song points to critique_song, which returns a brief for the saved song', async () => {
    const created = await s.call('create_song', { song: fixture('valid/riff-drop-c-sharp.json'), open: false });
    expect(created.data.next).toContain(`critique_song with id ${created.data.id}`);
    const r = await s.call('critique_song', { id: created.data.id, request: 'a chuggy riff' });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('a chuggy riff');
    expect(r.text).toContain('<tab>');
    expect(r.text).toContain('<grids>');
    expect(r.text).not.toContain('## Flags');
    expect((await s.call('critique_song', { id: '01ARZ3NDEKTSV4RRFFQ69G5FAV' })).isError).toBe(true);
  });

  test('critique_song with track scopes the brief to an added part', async () => {
    const created = await s.call('create_song', { song: fixture('valid/riff-drop-c-sharp.json'), open: false });
    const r = await s.call('critique_song', { id: created.data.id, request: 'add a bass', track: 'bass' });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('to track bass only');
    expect(r.text).toContain('The other tracks are the user');
    expect(r.text).toContain('<grids>');
    const bad = await s.call('critique_song', { id: created.data.id, track: 'nope' });
    expect(bad.isError).toBe(true);
    expect(bad.data.code).toBe('E_NOT_FOUND');
  });

  test('list_songs filters', async () => {
    await s.call('create_song', { song: fixture('valid/riff-drop-c-sharp.json'), open: false });
    await s.call('create_song', { song: fixture('valid/minimal.json'), open: false });
    expect((await s.call('list_songs')).data.total).toBe(2);
    const title = fixture('valid/minimal.json').meta.title;
    expect((await s.call('list_songs', { query: title.toLowerCase() })).data.songs[0].title).toBe(title);
  });

  test('get_format_spec uses the default tuning from settings', async () => {
    writeFileSync(join(root, 'settings.json'), JSON.stringify({ claude: { defaultTuning: 'Drop C#' } }));
    const r = await s.client.callTool({ name: 'get_format_spec', arguments: {} });
    const text = (r as any).content[0].text as string;
    expect(text).toContain('**Drop C#**');
    expect(text).toContain('Hard rules');
    expect(text).toContain('Technique tokens');
    const beats = (await s.client.callTool({ name: 'get_format_spec', arguments: { section: 'beats' } })) as any;
    expect(beats.content[0].text.length).toBeLessThan(text.length);
  });

  test('app status follows the heartbeat; open_song queues a command', async () => {
    expect((await s.call('get_app_status')).data.running).toBe(false);
    heartbeat({ openSongId: null, playing: false });
    expect((await s.call('get_app_status')).data.running).toBe(true);
    heartbeat({ updatedAt: new Date(Date.now() - 10_000).toISOString() });
    expect((await s.call('get_app_status')).data.running).toBe(false);

    heartbeat();
    const { data } = await s.call('create_song', { song: fixture('valid/claude-m0-three-section-song.json'), open: false });
    const section = fixture('valid/claude-m0-three-section-song.json').sections[1].id;
    const r = await s.call('open_song', { id: data.id, section, loop: true, speed: 0.8 });
    expect(r.data).toEqual({ queued: true, appRunning: true });
    expect(commands()[0]).toMatchObject({ cmd: 'open', songId: data.id, section, loop: true, speed: 0.8 });
    expect((await s.call('open_song', { id: data.id, section: 'nope' })).data.code).toBe('E_NOT_FOUND');
  });

  test('records the connected client and warns when the app is newer than this server', async () => {
    // connect() initializes with clientInfo { name: 'test', version: '0' }.
    const file = join(root, 'runtime', 'mcp', 'test.json');
    for (let i = 0; i < 50 && !existsSync(file); i++) await Bun.sleep(10); // written after the initialized notification
    const rec = JSON.parse(readFileSync(file, 'utf8'));
    expect(rec).toMatchObject({ v: 1, server: SERVER_VERSION, client: 'test', clientVersion: '0' });

    heartbeat({ version: SERVER_VERSION });
    const same = await s.call('get_app_status');
    expect(same.data.serverVersion).toBe(SERVER_VERSION);
    expect(same.data.serverOutdated).toBeUndefined();
    expect(same.text).not.toContain('update it');

    heartbeat({ version: '99.0.0' });
    const newer = await s.call('get_app_status');
    expect(newer.data.serverOutdated).toBe(true);
    expect(newer.text).toContain('Settings → Claude');
  });

  test('a shared id that is not open says what to do', async () => {
    const r = await s.call('get_song', { id: 'shared-5f0e655b' });
    expect(r.data.code).toBe('E_NOT_FOUND');
    expect(JSON.stringify(r.data)).toContain('among its band’s songs');
  });

  test('get_song of a shared song with a pending draft says it is a draft (docs/34)', async () => {
    const id = 'shared-0123456789abcdef-Draft_test01';
    const band = fixture('valid/minimal.json');
    const draft = { ...band, meta: { ...band.meta, title: 'Draft' } };
    mkdirSync(join(root, 'runtime', 'shared'), { recursive: true });
    const file = join(root, 'runtime', 'shared', `${id}.json`);
    writeFileSync(
      file,
      JSON.stringify({ v: 1, id, seq: 2, editable: true, song: band, draft: { rev: 1, song: draft, bars: [1], other: [], edits: 1 } }),
    );
    const r = await s.call('get_song', { id });
    expect(r.data.revision).toBe(1_000_003);
    expect(r.data.draft.pending).toBe(true);
    expect(r.text).toContain('This is your draft (bar 1 changed)');
    const live = await s.call('get_song', { id, live: true });
    expect(live.data.revision).toBe(3);
    expect(live.text).toContain('still waits for the user’s review');
    rmSync(file);
  });

  test('compareVersions and clientFileName', () => {
    expect(compareVersions('0.10.0', '0.9.0')).toBe(1);
    expect(compareVersions('0.9.0', '0.10.0')).toBe(-1);
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0);
    expect(clientFileName('claude-ai')).toBe('claude-ai.json');
    expect(clientFileName('../Evil Name')).toBe('evil-name.json');
    expect(clientFileName('')).toBe('unknown.json');
  });

  test('get_practice_stats aggregates the event log', async () => {
    const { data } = await s.call('create_song', { song: fixture('valid/minimal.json'), open: false });
    const t = (m: number) => new Date(Date.UTC(2026, 11, 4, 9, m)).toISOString();
    const lines = [
      { t: t(0), e: 'session_start', rev: 1 },
      ...[100, 105, 110, 115].map((bpm, i) => ({
        t: t(i + 1),
        e: 'pass',
        range: { section: 'a', fromBar: 1, toBar: 1 },
        bpm,
        grade: 'good',
      })),
      { t: t(9), e: 'session_end', playedMs: 600_000 },
    ];
    mkdirSync(join(root, 'stats'), { recursive: true });
    writeFileSync(join(root, 'stats', `${data.id}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n'));
    const r = await s.call('get_practice_stats', { id: data.id });
    expect(r.data.songs[0]).toMatchObject({
      song: { id: data.id },
      totals: { sessions: 1, playedMinutes: 10, lastPracticed: '2026-12-04' },
      sections: [{ section: 'a', passes: 4, goodRate: 1, maxCleanBpm: 105, maxAttemptedBpm: 115 }],
    });
    expect((await s.call('get_practice_stats')).data.songs.length).toBe(1);

    // After compaction the same numbers come from summary + tail.
    const log = lines.map((l) => JSON.stringify(l) + '\n').join('');
    const plan = planCompaction(log, null, Buffer.byteLength(log) / 2)!;
    writeFileSync(join(root, 'stats', `${data.id}.summary.json`), JSON.stringify(plan.summary));
    writeFileSync(join(root, 'stats', `${data.id}.jsonl`), Buffer.from(log).subarray(plan.dropBytes));
    expect((await s.call('get_practice_stats', { id: data.id })).data.songs[0]).toEqual(r.data.songs[0]);
    expect(r.data.songs[0].goal).toBeUndefined();

    // A target BPM set in the app (view.json) shows up as goal progress.
    writeFileSync(join(root, 'library', data.id, 'view.json'), JSON.stringify({ zoom: 1, goalBpm: 140 }));
    expect((await s.call('get_practice_stats', { id: data.id })).data.songs[0].goal).toMatchObject({
      targetBpm: 140,
      source: 'user',
      cleanBpm: 105,
      progress: 0.75,
    });

    // Pro gating (docs/31): the app's heartbeat says whether stats are locked.
    const hb = (plan?: object) =>
      writeFileSync(join(root, 'runtime', 'app.json'), JSON.stringify({ updatedAt: new Date(0).toISOString(), ...(plan ? { plan } : {}) }));
    mkdirSync(join(root, 'runtime'), { recursive: true });
    hb({ gated: true, pro: false });
    const locked = await s.call('get_practice_stats', { id: data.id });
    expect(locked.data).toEqual({ songs: [], pro: false });
    expect(locked.text).toContain('Pro');
    // A plain fact, not a sales line for Claude to repeat (Claude directory policy: no promotion in tool output).
    expect(locked.text).not.toMatch(/Tell the user|Settings → Account|get Pro/);
    hb({ gated: true, pro: true });
    expect((await s.call('get_practice_stats', { id: data.id })).data.songs.length).toBe(1);
    hb({ gated: false, pro: false });
    expect((await s.call('get_practice_stats', { id: data.id })).data.songs.length).toBe(1);
    hb();
    expect((await s.call('get_practice_stats', { id: data.id })).data.songs.length).toBe(1);
    rmSync(join(root, 'runtime', 'app.json'));
  });
});

describe('sound', () => {
  /** The one queued command, removed so the next call starts clean (ULIDs from one millisecond don't sort). */
  const take = () => {
    const c = commands();
    rmSync(join(root, 'runtime', 'commands'), { recursive: true, force: true });
    expect(c.length).toBe(1);
    return c[0];
  };

  test('the spec documents every instrument preset the schema accepts', async () => {
    const text = (await s.client.callTool({ name: 'get_format_spec', arguments: {} })) as any;
    for (const name of INSTRUMENT_NAMES) expect(text.content[0].text).toContain(`\`${name}\``);
  });

  test('get_app_status reports sound settings; set_sound queues an audio command', async () => {
    let st = (await s.call('get_app_status')).data.audio;
    expect(st).toEqual({ reverb: 0, soundFont: 'default', installed: [], betterSoundsInstalled: false });

    const r = await s.call('set_sound', { reverbPercent: 30 });
    expect(r.data).toMatchObject({ queued: true, reverb: 0.3 });
    const first = take();
    expect(first).toMatchObject({ v: 1, cmd: 'audio', reverb: 0.3 });
    expect(first.soundFont).toBeUndefined();

    expect((await s.call('set_sound', { soundFont: 'better' })).data.code).toBe('E_NOT_FOUND');
    expect((await s.call('set_sound', { soundFont: 'Mine.sf2' })).data.code).toBe('E_NOT_FOUND');
    expect((await s.call('set_sound', {})).data.code).toBe('E_INVALID');

    mkdirSync(join(root, 'soundfonts'), { recursive: true });
    writeFileSync(join(root, 'soundfonts', 'GeneralUser-GS-2.0.3.sf2'), 'x');
    writeFileSync(join(root, 'soundfonts', 'Mine.sf2'), 'x');
    writeFileSync(join(root, 'settings.json'), JSON.stringify({ audio: { reverb: 0.2, soundFont: 'Mine.sf2' } }));
    st = (await s.call('get_app_status')).data.audio;
    expect(st).toEqual({
      reverb: 0.2,
      soundFont: 'Mine.sf2',
      installed: ['GeneralUser-GS-2.0.3.sf2', 'Mine.sf2'],
      betterSoundsInstalled: true,
    });

    await s.call('set_sound', { soundFont: 'better', reverbPercent: 0 });
    expect(take()).toMatchObject({ cmd: 'audio', soundFont: 'GeneralUser-GS-2.0.3.sf2', reverb: 0 });
    await s.call('set_sound', { soundFont: 'builtin' });
    expect(take()).toMatchObject({ cmd: 'audio', soundFont: 'default' });
  });
});

describe('playback, mixer and takes', () => {
  const beat = (extra: object) => {
    mkdirSync(join(root, 'runtime'), { recursive: true });
    writeFileSync(join(root, 'runtime', 'app.json'), JSON.stringify({ updatedAt: new Date().toISOString(), ...extra }));
  };
  const take = () => {
    const c = commands();
    rmSync(join(root, 'runtime', 'commands'), { recursive: true, force: true });
    expect(c.length).toBe(1);
    return c[0];
  };

  test('control_playback queues a playback command', async () => {
    expect((await s.call('control_playback', {})).data.code).toBe('E_INVALID');
    expect((await s.call('control_playback', { loop: {} })).data.code).toBe('E_INVALID');
    expect((await s.call('control_playback', { speed: 3 })).isError).toBe(true);
    const r = await s.call('control_playback', { speed: 0.7, playing: true, loop: { section: 'x', fromBar: 1, toBar: 2, enabled: true } });
    expect(r.data).toMatchObject({ queued: true, appRunning: false });
    expect(take()).toMatchObject({
      v: 1,
      cmd: 'playback',
      speed: 0.7,
      playing: true,
      loop: { section: 'x', fromBar: 1, toBar: 2, enabled: true },
    });
    beat({ openSongId: null });
    expect((await s.call('control_playback', { playing: true })).data.code).toBe('E_NOT_FOUND');
  });

  test('set_mixer resolves tracks from the heartbeat', async () => {
    expect((await s.call('set_mixer', { tracks: [{ track: 'Lead', mute: true }] })).data.code).toBe('E_NOT_FOUND');
    beat({
      tracks: [
        { index: 0, name: 'Lead', mute: false, solo: false, volume: 1 },
        { index: 1, name: 'Bass', mute: false, solo: false, volume: 1 },
      ],
    });
    expect((await s.call('set_mixer', { tracks: [{ track: 'Piano', mute: true }] })).data.code).toBe('E_NOT_FOUND');
    expect((await s.call('set_mixer', { tracks: [{ track: 'Lead' }] })).data.code).toBe('E_INVALID');
    await s.call('set_mixer', {
      tracks: [
        { track: 'lead', mute: true },
        { track: 1, solo: true, volumePercent: 60 },
      ],
    });
    expect(take()).toMatchObject({
      cmd: 'mixer',
      tracks: [
        { index: 0, mute: true },
        { index: 1, solo: true, volume: 0.6 },
      ],
    });
    const st = (await s.call('get_app_status')).data;
    expect(st.tracks).toHaveLength(2);
    expect((await s.call('set_mixer', {})).data.code).toBe('E_INVALID');
    await s.call('set_mixer', { tracks: [{ track: 'Bass', pan: -40, reverbPercent: 25 }], songReverbPercent: 30 });
    expect(take()).toMatchObject({ cmd: 'mixer', tracks: [{ index: 1, pan: -0.4, reverb: 0.25 }], reverb: 0.3 });
    await s.call('set_mixer', { songReverbPercent: 0 });
    expect(take()).toMatchObject({ cmd: 'mixer', tracks: [], reverb: 0 });
  });

  test('list_takes reads the takes index', async () => {
    const { data } = await s.call('create_song', { song: fixture('valid/minimal.json'), open: false });
    const dir = join(root, 'library', data.id, 'recordings');
    expect((await s.call('list_takes', { id: data.id })).data.tracks).toEqual([]);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'takes.json'),
      JSON.stringify({
        version: 1,
        tracks: {
          gtr: {
            active: 'T2',
            takes: [
              { id: 'T1', name: 'Take 1', file: 'T1.wav', durationMs: 1000.4, offsetMs: 0 },
              { id: 'T2', name: 'Take 2', file: 'T2.wav', device: 'Mic', punch: { from: 2, to: 3, base: 'T1' } },
            ],
          },
          empty: { active: null, takes: [] },
        },
      }),
    );
    const tracks = (await s.call('list_takes', { id: data.id })).data.tracks;
    expect(tracks).toHaveLength(1);
    expect(tracks[0]).toMatchObject({ track: 'gtr', active: 'T2' });
    expect(tracks[0].takes[0]).toEqual({ id: 'T1', name: 'Take 1', durationMs: 1000, offsetMs: 0, active: false });
    expect(tracks[0].takes[1]).toEqual({ id: 'T2', name: 'Take 2', device: 'Mic', punch: { from: 2, to: 3 }, active: true });
    expect((await s.call('list_takes', {})).data.code).toBe('E_INVALID');
  });
});

describe('resources and prompts', () => {
  test('resources', async () => {
    const { resources } = await s.client.listResources();
    expect(resources.map((r) => r.uri)).toContain('fretline://spec/song-v1');
    const ex = await s.client.readResource({ uri: 'fretline://examples/minimal' });
    expect(JSON.parse((ex.contents[0] as any).text).format).toBe('fretline.song');
    const { data } = await s.call('create_song', { song: fixture('valid/minimal.json'), open: false });
    const song = await s.client.readResource({ uri: `fretline://song/${data.id}` });
    expect(JSON.parse((song.contents[0] as any).text).meta.id).toBe(data.id);
    const guide = await s.client.readResource({ uri: 'fretline://guide/authoring' });
    expect((guide.contents[0] as any).text).toContain('Hard rules');
  });

  test('prompts', async () => {
    const { prompts } = await s.client.listPrompts();
    expect(prompts.map((p) => p.name).sort()).toEqual([
      'add_part',
      'arrange_for_bandmate',
      'backing_track',
      'from_practice_stats',
      'make_exercise',
      'write_like',
      'write_song',
    ]);
    const p = await s.client.getPrompt({ name: 'make_exercise', arguments: { focus: 'tapping' } });
    expect((p.messages[0]!.content as any).text).toContain('tapping');
    expect((p.messages[0]!.content as any).text).toContain('get_format_spec');
  });
});
