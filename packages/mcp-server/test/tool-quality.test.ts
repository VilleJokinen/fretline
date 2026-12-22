// What the Claude directory checks in every tool (plugin/SUBMISSION.md) and the error hints that let
// Claude recover on its own.

import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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

const song = async () => (await s.call('create_song', { song: fixture('valid/minimal.json'), open: false })).data.id as string;

test('every tool has a title and read-only or destructive annotations', async () => {
  const { tools } = await s.client.listTools();
  for (const t of tools) {
    expect(t.title, t.name).toBeTruthy();
    expect(typeof t.annotations?.readOnlyHint, t.name).toBe('boolean');
    if (!t.annotations!.readOnlyHint) expect(typeof t.annotations?.destructiveHint, t.name).toBe('boolean');
    expect(t.name.length).toBeLessThanOrEqual(64);
  }
  const destructive = tools.filter((t) => t.annotations?.destructiveHint).map((t) => t.name);
  // Writes that can remove or overwrite what is there (the old version stays in the song's history).
  expect(destructive.sort()).toEqual(['delete_song', 'harmonize', 'patch_song', 'update_song', 'upsert_section']);
});

test('E_PATCH explains how song paths are built, with an example', async () => {
  const id = await song();
  const r = await s.call('patch_song', {
    id,
    baseRevision: 1,
    ops: [{ op: 'replace', path: '/sections/0/bars/5/tracks/gtr/beats/0/notes/0/f', value: 3 }],
  });
  expect(r.isError).toBe(true);
  expect(r.data.code).toBe('E_PATCH');
  expect(r.data.message).toContain('"5" is not a valid array index (0–0)');
  expect(r.data.hint).toContain('/sections/<i>/bars/<j>/tracks/<trackId>/beats/<k>');
  expect(r.data.hint).toContain('"path": "/tracks/-"');
  expect(r.text).toContain('Hint: Paths index the song');
});

test('upsert_section without an id shows the shape and the existing sections', async () => {
  const id = await song();
  const r = await s.call('upsert_section', { id, baseRevision: 1, section: { name: 'Chorus', bars: [] } });
  expect(r.data.code).toBe('E_INVALID');
  expect(r.data.hint).toContain('"id": "chorus"');
  expect(r.data.sections).toEqual(['a']);
});

test('bar ranges past the end of the song are refused with its length', async () => {
  const id = await song();
  const a = await s.call('analyze_harmony', { id, fromBar: 9 });
  expect(a.isError).toBe(true);
  expect(a.data.message).toBe('fromBar 9 is past the end: the song has 1 written bar.');
  const b = await s.call('analyze_harmony', { id, fromBar: 1, toBar: 1 });
  expect(b.isError).toBe(false);
  const h = await s.call('harmonize', { id, baseRevision: 1, fromBar: 1, toBar: 4 });
  expect(h.data.message).toContain('toBar 4 is past the end');
});

test('an imported file says how to get an editable copy', async () => {
  const id = '01AAAAAAAAAAAAAAAAAAAAAAAA';
  mkdirSync(join(root, 'library', id), { recursive: true });
  writeFileSync(join(root, 'library', id, 'source.gp'), 'x');
  writeFileSync(join(root, 'library', id, 'meta.json'), JSON.stringify({ title: 'Imported', author: 'import', tags: [] }));
  const r = await s.call('patch_song', { id, baseRevision: 1, ops: [{ op: 'replace', path: '/tempo', value: 100 }] });
  expect(r.data.code).toBe('E_NOT_JSON');
  expect(r.data.hint).toContain('choose Edit');
});
