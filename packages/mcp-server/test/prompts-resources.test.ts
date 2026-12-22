import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { connect, fixture, tempRoot } from './helpers.ts';
import { PRODUCT_NAME } from '../../../product-name.ts';

let cleanup: () => void;
let s: Awaited<ReturnType<typeof connect>>;

beforeEach(async () => {
  const t = tempRoot();
  cleanup = t.cleanup;
  s = await connect(t.root);
});
afterEach(async () => {
  await s.close();
  cleanup();
});

const text = async (name: string, args: Record<string, string>) => {
  const p = await s.client.getPrompt({ name, arguments: args });
  expect(p.messages).toHaveLength(1);
  expect(p.messages[0]!.role).toBe('user');
  return (p.messages[0]!.content as { text: string }).text;
};

describe('prompts', () => {
  test('write_song: defaults when optional args are missing', async () => {
    const t = await text('write_song', { style: 'doom' });
    expect(t).toContain('Style: doom');
    expect(t).toContain('Tuning: my default tuning from the spec');
    expect(t).toContain('Tracks: guitar, bass, drums');
    expect(t).not.toContain('Tempo (BPM)');
    expect(t).toContain('meta.license to "original"');
  });

  test('write_song: every arg is passed through', async () => {
    const t = await text('write_song', { style: 'djent', tuning: 'Drop A', tempo: '140', bars: '32', tracks: 'guitar' });
    for (const s of ['Tuning: Drop A', 'Tempo (BPM): 140', 'Length (bars): 32', 'Tracks: guitar']) expect(t).toContain(s);
  });

  test('make_exercise with a level', async () => {
    const t = await text('make_exercise', { focus: 'legato', level: 'advanced', tuning: 'E standard' });
    expect(t).toContain('Focus: legato');
    expect(t).toContain('Level: advanced');
    expect(t).toContain('Tuning: E standard');
  });

  test('from_practice_stats: weakest bars, Pro and empty stats handled, with and without an id', async () => {
    const t = await text('from_practice_stats', { id: 'ABC' });
    expect(t).toContain('weakest bars in song ABC');
    expect(t).toContain('get_practice_stats with id "ABC"');
    expect(t).toContain('pro: false');
    expect(t).toContain('If no practice is recorded');
    for (const s of ['badRate', 'maxCleanBpm', 'version C adds the bar before', 'create_song', '"from-stats"']) expect(t).toContain(s);
    const any = await text('from_practice_stats', {});
    expect(any).toContain('Call get_practice_stats.');
    expect(any).not.toContain('in song');
  });

  test('write_like: reads the reference, forbids copying it', async () => {
    const t = await text('write_like', { id: '01ABC', changes: 'in Drop D', bars: '24' });
    expect(t).toContain('in the style of song 01ABC');
    expect(t).toContain('Change from the original: in Drop D');
    expect(t).toContain('Length (bars): 24');
    for (const tool of ['get_song', 'analyze_harmony', 'review_song', 'create_song']) expect(t).toContain(tool);
    expect(t).toContain('do not copy or transpose its bars');
    expect(await text('write_like', {})).toContain(`the song open in ${PRODUCT_NAME}`);
  });

  test('arrange_for_bandmate: level, track name, shared-song note and drafts', async () => {
    const t = await text('arrange_for_bandmate', { instrument: 'bass', bandmate: 'Sam', level: 'beginner', id: 'shared-abc' });
    expect(t).toContain('Arrange a bass part for my bandmate Sam in song shared-abc.');
    expect(t).toContain('Their level: beginner');
    expect(t).toContain('named "bass (Sam)"');
    for (const s of ['add_note', 'patch_song', 'draft', 'E_CONFLICT', 'keep the original']) expect(t).toContain(s);
    const d = await text('arrange_for_bandmate', { instrument: 'keys' });
    expect(d).toContain('Their level: intermediate');
    expect(d).toContain('named "keys"');
    expect(d).toContain(`the song open in ${PRODUCT_NAME}`);
  });

  test('song id arguments complete from the library by id or title', async () => {
    const { data } = await s.call('create_song', { song: fixture('valid/minimal.json'), open: false });
    for (const name of ['from_practice_stats', 'write_like', 'arrange_for_bandmate', 'add_part']) {
      const byTitle = await s.client.complete({ ref: { type: 'ref/prompt', name }, argument: { name: 'id', value: 'mini' } });
      expect(byTitle.completion.values).toEqual([data.id]);
      const byId = await s.client.complete({ ref: { type: 'ref/prompt', name }, argument: { name: 'id', value: data.id.slice(0, 4) } });
      expect(byId.completion.values).toEqual([data.id]);
    }
    const none = await s.client.complete({ ref: { type: 'ref/prompt', name: 'write_like' }, argument: { name: 'id', value: 'zzz' } });
    expect(none.completion.values).toEqual([]);
  });

  test('every prompt is listed with a title and description', async () => {
    const { prompts } = await s.client.listPrompts();
    expect(prompts.map((p) => p.name).sort()).toEqual(
      ['add_part', 'arrange_for_bandmate', 'backing_track', 'from_practice_stats', 'make_exercise', 'write_like', 'write_song'].sort(),
    );
    for (const p of prompts) {
      expect(p.title).toBeTruthy();
      expect(p.description!.length).toBeLessThan(200);
    }
  });

  test('backing_track', async () => {
    const t = await text('backing_track', { progression: 'Am F C G', style: 'funk', tempo: '100', bars: '16' });
    expect(t).toContain('Progression: Am F C G');
    expect(t).toContain('no guitar track');
  });

  test('add_part: grounded by analyze_harmony, scoped critique, other tracks kept', async () => {
    const t = await text('add_part', { part: 'bass', id: '01ABC', style: 'follow the kick', bars: 'chorus only' });
    expect(t).toContain('Add a bass part to song 01ABC');
    expect(t).toContain('Style or feel: follow the kick');
    expect(t).toContain('Bars: chorus only (play nothing elsewhere)');
    for (const tool of ['analyze_harmony', 'review_song', 'patch_song', 'critique_song']) expect(t).toContain(tool);
    expect(t).toContain('track set to the new track');
    expect(t).toContain('Change nothing else');
    expect(t).not.toContain('meta.license to "original"');
  });

  test('add_part without an id uses the open song', async () => {
    const t = await text('add_part', { part: 'keys pad' });
    expect(t).toContain(`Add a keys pad part to the song open in ${PRODUCT_NAME}`);
    expect(t).not.toContain('Bars:');
  });

  test('missing required argument is rejected', async () => {
    await expect(s.client.getPrompt({ name: 'backing_track', arguments: { style: 'x' } })).rejects.toThrow();
  });
});

describe('resources', () => {
  test('spec and guide are markdown', async () => {
    for (const uri of ['fretline://spec/song-v1', 'fretline://guide/authoring']) {
      const r = await s.client.readResource({ uri });
      expect(r.contents[0]!.mimeType).toBe('text/markdown');
      expect(((r.contents[0] as any).text as string).length).toBeGreaterThan(500);
    }
  });

  test('examples are listed, completed and readable; unknown names fail', async () => {
    const { resources } = await s.client.listResources();
    const examples = resources.filter((r) => r.uri.startsWith('fretline://examples/'));
    expect(examples.length).toBeGreaterThan(0);
    for (const r of examples)
      expect(JSON.parse(((await s.client.readResource({ uri: r.uri })).contents[0] as any).text).format).toBe('fretline.song');

    const first = examples[0]!.uri.split('/').pop()!;
    const c = await s.client.complete({
      ref: { type: 'ref/resource', uri: 'fretline://examples/{name}' },
      argument: { name: 'name', value: first.slice(0, 2) },
    });
    expect(c.completion.values).toContain(first);

    await expect(s.client.readResource({ uri: 'fretline://examples/does-not-exist' })).rejects.toThrow(/No example/);
  });

  test('library and song resources follow the library', async () => {
    const lib = async () => JSON.parse(((await s.client.readResource({ uri: 'fretline://library' })).contents[0] as any).text);
    expect((await lib()).songs).toEqual([]);
    const { data } = await s.call('create_song', { song: fixture('valid/minimal.json'), open: false });
    expect((await lib()).songs.map((x: any) => x.id)).toEqual([data.id]);
    const { resources } = await s.client.listResources();
    expect(resources.map((r) => r.uri)).toContain(`fretline://song/${data.id}`);
    await expect(s.client.readResource({ uri: 'fretline://song/01AAAAAAAAAAAAAAAAAAAAAAAA' })).rejects.toThrow();
  });
});
