// How the tools explain drafts of shared-song edits (docs/34): what Claude may tell the user, and
// what it sees before, during and after a review.

import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect, fixture, tempRoot } from './helpers.ts';
import { PRODUCT_NAME } from '../../../product-name.ts';

let root: string;
let cleanup: () => void;
let s: Awaited<ReturnType<typeof connect>>;

const ID = 'shared-0123456789abcdef-Drafts_test1';
const file = () => join(root, 'runtime', 'shared', `${ID}.json`);
const band = () => fixture('valid/claude-m0-three-section-song.json');

beforeEach(async () => {
  ({ root, cleanup } = tempRoot());
  s = await connect(root, () => new Date(), { sharedEditWaitMs: 3000 });
  mkdirSync(join(root, 'runtime', 'shared'), { recursive: true });
  writeFileSync(join(root, 'runtime', 'app.json'), JSON.stringify({ pid: 1, updatedAt: new Date().toISOString(), openSongId: ID }));
});
afterEach(async () => {
  await s.close();
  cleanup();
});

const put = (extra: Record<string, unknown> = {}) =>
  writeFileSync(file(), JSON.stringify({ v: 1, id: ID, seq: 4, editable: true, song: band(), claudeEdits: [], ...extra }));

/** Plays the app: answers the next sharedEdit command as drafted or applied. */
const app = (drafted: boolean) =>
  new Promise<void>((done) => {
    const dir = join(root, 'runtime', 'commands');
    const t = setInterval(() => {
      const [name] = existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.json')) : [];
      if (!name) return;
      const cmd = JSON.parse(readFileSync(join(dir, name), 'utf8'));
      rmSync(join(dir, name));
      const outcome = drafted
        ? { id: cmd.editId, ok: true, drafted: true, message: 'Drafted for review: bars 2–3 changed.' }
        : { id: cmd.editId, ok: true, message: 'Applied: bars 2–3 changed.' };
      put({
        ...(drafted ? { draft: { rev: 1, song: cmd.song, bars: [2, 3], other: [], edits: 1 } } : { seq: 5, song: cmd.song }),
        claudeEdits: [outcome],
      });
      clearInterval(t);
      done();
    }, 20);
  });

test('a drafted edit tells Claude what to say: ready to review, not with the band', async () => {
  put();
  const base = (await s.call('get_song', { id: ID })).data.revision;
  const next = band();
  next.tempo = 132;
  const [r] = await Promise.all([s.call('update_song', { id: ID, baseRevision: base, song: next }), app(true)]);
  expect(r.data).toMatchObject({ status: 'drafted', draft: { bars: [2, 3] } });
  expect(r.text).toStartWith('Drafted, waiting for review');
  expect(r.text).toContain(
    `The band doesn’t have it yet: tell the user it’s ready to review in ${PRODUCT_NAME}, in the strip above the score`,
  );
  expect(r.text).toContain('Accept sends it to the band, Discard drops it');
  expect(r.text).toContain(`use revision ${r.data.revision}`);
});

test('harmonize on a shared song says sent or drafted, never "saved"', async () => {
  put();
  const base = (await s.call('get_song', { id: ID })).data.revision;
  const [sent] = await Promise.all([s.call('harmonize', { id: ID, baseRevision: base, source: 'gtr', fromBar: 2, toBar: 3 }), app(false)]);
  expect(sent.isError).toBe(false);
  expect(sent.data.status).toBe('applied');
  expect(sent.text).toContain('Sent to the shared song');
  expect(sent.text).not.toContain('Saved revision');

  const again = (await s.call('get_song', { id: ID })).data.revision;
  const [drafted] = await Promise.all([
    s.call('harmonize', { id: ID, baseRevision: again, source: 'gtr', fromBar: 2, toBar: 3, target: 'new', name: 'Harmony 2' }),
    app(true),
  ]);
  expect(drafted.data).toMatchObject({ status: 'drafted', draft: { pending: true } });
  expect(drafted.text).toContain(`ready to review in ${PRODUCT_NAME}`);
});

test('get_song says what became of the last draft', async () => {
  put({ lastDraft: { outcome: 'accepted', at: '2026-12-22T10:00:00Z' } });
  expect((await s.call('get_song', { id: ID })).text).toContain('The user accepted your last draft: the band has it.');
  put({ lastDraft: { outcome: 'discarded', at: '2026-12-22T10:00:00Z' } });
  expect((await s.call('get_song', { id: ID })).text).toContain(
    'discarded your last draft: don’t send the same change again unless they ask',
  );
});

test('list_songs and get_app_status point out the shared song and a waiting draft', async () => {
  put({ draft: { rev: 1, song: band(), bars: [1], other: [], edits: 1 } });
  const list = await s.call('list_songs');
  expect(list.data.songs[0]).toMatchObject({ id: ID, shared: { editable: true, draft: true } });
  expect(list.text).toContain('draft: true: your draft waits for the user’s review');
  const status = await s.call('get_app_status');
  expect(status.text).toContain(`song ${ID} open. It is a shared song; your draft of it waits for the user’s review`);

  put({ editable: false });
  expect((await s.call('get_app_status')).text).toContain('It is a shared song that can’t be edited right now');
  rmSync(file());
  expect((await s.call('list_songs')).text).not.toContain('shared-…');
});

test('notes are never drafted, and the server instructions explain drafts', async () => {
  put({ draft: { rev: 1, song: band(), bars: [1], other: [], edits: 1 } });
  const r = await s.call('add_note', { id: ID, bar: 2, text: 'Try the harmony an octave up?' });
  expect(r.text).toContain('notes are never drafted for review');
  expect(s.client.getInstructions()).toContain('status "drafted"');
});
