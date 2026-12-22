// What the tools say when the app isn't running, when a song changed under Claude, and when a song
// is too large for one result (docs/05#reliability).

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { songDir } from '../src/paths.ts';
import { LARGE_SONG_CHARS } from '../src/outline.ts';
import { connect, fixture, tempRoot } from './helpers.ts';
import { PRODUCT_NAME } from '../../../product-name.ts';

let root: string;
let cleanup: () => void;
let s: Awaited<ReturnType<typeof connect>>;

beforeEach(async () => {
  ({ root, cleanup } = tempRoot());
  s = await connect(root, () => new Date(), { sharedEditWaitMs: 100 });
});
afterEach(async () => {
  await s.close();
  cleanup();
});

const heartbeat = (ageMs = 0) => {
  mkdirSync(join(root, 'runtime'), { recursive: true });
  writeFileSync(join(root, 'runtime', 'app.json'), JSON.stringify({ pid: 1, updatedAt: new Date(Date.now() - ageMs).toISOString() }));
};
const commands = () => {
  const dir = join(root, 'runtime', 'commands');
  return existsSync(dir) ? readdirSync(dir) : [];
};
const SHARED = 'shared-0123456789abcdef-Reliab_test1';
const putShared = (extra: Record<string, unknown> = {}) => {
  mkdirSync(join(root, 'runtime', 'shared'), { recursive: true });
  const song = fixture('valid/minimal.json');
  writeFileSync(
    join(root, 'runtime', 'shared', `${SHARED}.json`),
    JSON.stringify({ v: 1, id: SHARED, seq: 4, editable: true, song, notes: [], ...extra }),
  );
  return song;
};

describe('the app is not running', () => {
  test('get_app_status says what still works and what to ask the user', async () => {
    const r = await s.call('get_app_status');
    expect(r.data.running).toBe(false);
    expect(r.data.lastSeen).toBeUndefined();
    expect(r.text).toStartWith(`${PRODUCT_NAME} is not running. Library tools still work`);
    expect(r.text).toContain('open_song, control_playback and set_sound wait up to 10 minutes');
    expect(r.text).toContain('Shared songs, set_mixer and get_selection need it running');
  });

  test('a stale heartbeat means the app crashed or froze, with how long ago', async () => {
    heartbeat(5 * 60_000);
    const r = await s.call('get_app_status');
    expect(r.data.running).toBe(false);
    expect(Date.parse(r.data.lastSeen)).toBeGreaterThan(Date.now() - 6 * 60_000);
    expect(r.text).toStartWith(`${PRODUCT_NAME} stopped responding 5 min ago: it may have crashed or frozen`);
  });

  test('library tools work without the app; open_song is queued', async () => {
    const created = await s.call('create_song', { song: fixture('valid/minimal.json') });
    expect(created.isError).toBe(false);
    expect(created.data).toMatchObject({ appRunning: false, opened: false });
    expect(created.text).toContain(`Open ${PRODUCT_NAME} to play it.`);
    expect((await s.call('get_song', { id: created.data.id })).isError).toBe(false);
  });

  test('a shared song a crashed app left behind is not open: not listed, not readable, nothing sent', async () => {
    putShared({ claudeEdits: [] });
    heartbeat();
    expect((await s.call('list_songs')).data.songs.map((x: { id: string }) => x.id)).toContain(SHARED);

    heartbeat(60_000);
    expect((await s.call('list_songs')).data.songs.map((x: { id: string }) => x.id)).not.toContain(SHARED);
    const read = await s.call('get_song', { id: SHARED });
    expect(read.data.code).toBe('E_NOT_FOUND');
    expect(read.text).toContain(`${PRODUCT_NAME} stopped responding at`);
    expect(read.text).toContain(`Hint: Ask the user to restart ${PRODUCT_NAME}`);
    const write = await s.call('update_song', { id: SHARED, baseRevision: 5, song: fixture('valid/minimal.json') });
    expect(write.data.code).toBe('E_NOT_FOUND');
    expect(write.text).toContain('nothing was sent');
    expect((await s.call('add_note', { id: SHARED, bar: 1, text: 'Hi' })).data.code).toBe('E_NOT_FOUND');
    expect(commands()).toEqual([]);
  });

  test('a shared edit the app never confirms says so, instead of claiming it landed', async () => {
    heartbeat();
    const song = putShared({ claudeEdits: [] });
    const base = (await s.call('get_song', { id: SHARED })).data.revision;
    const r = await s.call('update_song', { id: SHARED, baseRevision: base, song: { ...song, tempo: 99 } });
    expect(r.isError).toBe(false);
    expect(r.data.status).toBe('unconfirmed');
    expect(r.data.editId).toBeString();
    expect(r.text).toStartWith(`Sent, but ${PRODUCT_NAME} hasn't confirmed it yet`);
    expect(commands()).toHaveLength(1);
  });
});

describe('revision conflicts', () => {
  test('E_CONFLICT says who changed the song and how to re-apply without undoing it', async () => {
    const { id } = (await s.call('create_song', { song: fixture('valid/minimal.json'), open: false })).data;
    // The user saves in the app: revision 2, by the user.
    const file = join(songDir(root, id), 'song.json');
    const doc = JSON.parse(readFileSync(file, 'utf8'));
    doc.meta = { ...doc.meta, revision: 2, updatedBy: 'user', updatedAt: '2026-12-22T10:00:00.000Z' };
    writeFileSync(file, JSON.stringify(doc));

    const r = await s.call('update_song', { id, baseRevision: 1, song: fixture('valid/minimal.json') });
    expect(r.data).toMatchObject({ code: 'E_CONFLICT', revision: 2, updatedBy: 'user', updatedAt: '2026-12-22T10:00:00.000Z' });
    expect(r.text).toContain('saved by the user at 2026-12-22T10:00:00.000Z). Nothing was saved.');
    expect(r.text).toContain('Hint: Call get_song for the current song and re-apply only your change');
    expect(JSON.parse(readFileSync(file, 'utf8')).meta.revision).toBe(2);

    const ahead = await s.call('patch_song', { id, baseRevision: 7, ops: [{ op: 'replace', path: '/tempo', value: 100 }] });
    expect(ahead.data.code).toBe('E_CONFLICT');
    expect(ahead.data.hint).toBe('Revision 7 never existed; use the revision get_song returns.');
  });

  test('a shared revision this server never handed out gives the current one', async () => {
    heartbeat();
    putShared();
    const r = await s.call('update_song', { id: SHARED, baseRevision: 2, song: fixture('valid/minimal.json') });
    expect(r.data).toMatchObject({ code: 'E_CONFLICT', revision: 5 });
    expect(r.text).toContain('it is now 5');
    expect(commands()).toEqual([]);
  });
});

describe('large songs', () => {
  /** The three-section song repeated until its JSON is past the limit, sections renamed. */
  const big = () => {
    const base = fixture('valid/claude-m0-three-section-song.json');
    const sections: { id: string }[] = [];
    for (let i = 0; JSON.stringify({ ...base, sections }).length <= LARGE_SONG_CHARS; i++)
      for (const sec of base.sections) sections.push({ ...structuredClone(sec), id: `${sec.id}${i}` });
    return { ...base, sections, arrangement: sections.map((x) => x.id) };
  };

  test('get_song returns an outline, then one section at a time', async () => {
    const song = big();
    const created = await s.call('create_song', { song, open: false });
    expect(created.isError).toBe(false);
    const { id } = created.data;

    const outline = await s.call('get_song', { id });
    expect(outline.data.large).toBe(true);
    expect(outline.data.song).toBeUndefined();
    expect(outline.data.outline.sections).toHaveLength(song.sections.length);
    expect(outline.data.outline.sections[1]).toMatchObject({ index: 1, id: song.sections[1]!.id, bars: expect.any(Number) });
    expect(outline.data.outline.tracks.map((t: { id: string }) => t.id)).toContain('gtr');
    expect(outline.text.length).toBeLessThan(LARGE_SONG_CHARS / 2);
    expect(outline.text).toContain('Read the sections you need with get_song and section');

    const second = song.sections[4]!.id;
    const part = await s.call('get_song', { id, section: second });
    expect(part.data).toMatchObject({ id, revision: 1, sectionIndex: 4, section: { id: second } });
    expect(part.data.song).toBeUndefined();
    expect(part.text).toContain('Patch paths into it start /sections/4/');
    // The verse's drums use a pattern: it comes along, and only the ones used.
    expect(Object.keys(part.data.patterns).length).toBeGreaterThan(0);
    expect(Object.keys(part.data.patterns).every((p) => JSON.stringify(part.data.section).includes(`"${p}"`))).toBe(true);

    const missing = await s.call('get_song', { id, section: 'nope' });
    expect(missing.data.code).toBe('E_NOT_FOUND');
    expect(missing.data.sections).toContain(second);

    expect((await s.call('get_song', { id, full: true })).data.song.sections).toHaveLength(song.sections.length);
  });

  test('small songs come back whole, as before', async () => {
    const { id } = (await s.call('create_song', { song: fixture('valid/minimal.json'), open: false })).data;
    const r = await s.call('get_song', { id });
    expect(r.data.song.sections.length).toBeGreaterThan(0);
    expect(r.data.large).toBeUndefined();
  });
});
