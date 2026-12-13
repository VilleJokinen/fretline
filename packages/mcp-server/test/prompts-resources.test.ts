import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { connect, fixture, tempRoot } from './helpers.ts';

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

  test('from_practice_stats with and without an id', async () => {
    expect(await text('from_practice_stats', { id: 'ABC' })).toContain('get_practice_stats with id "ABC"');
    expect(await text('from_practice_stats', {})).toMatch(/^Call get_practice_stats and/);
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
    expect(t).toContain('Add a keys pad part to the song open in Fretline');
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
