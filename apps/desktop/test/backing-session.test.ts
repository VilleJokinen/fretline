// Backing tracks: what happens to clips.json when the disk doesn't cooperate.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { plugin } from 'bun';
import { compileModule } from 'svelte/compiler';
import { clipFromImport, parseClips, serializeClips } from '../src/backing/clips.ts';

plugin({
  name: 'svelte-rune-modules',
  setup(build) {
    build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
      const js = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
      return { contents: compileModule(js, { filename: path, generate: 'client' }).js.code, loader: 'js' };
    });
  },
});

let BackingSession: typeof import('../src/backing/session.svelte.ts').BackingSession;
const g = globalThis as { window?: unknown };
const hadWindow = 'window' in g;
beforeAll(async () => {
  g.window ??= globalThis;
  ({ BackingSession } = await import('../src/backing/session.svelte.ts'));
});
afterAll(() => {
  if (!hadWindow) delete g.window;
});

const file = (id: string) => ({
  id,
  file: `${id}.mp3`,
  peaks: `${id}.peaks`,
  codec: 'mp3',
  sampleRate: 44_100,
  channels: 2,
  frames: 44_100,
  durationMs: 1000,
});

test('clips that could not be read are not replaced by an import', async () => {
  let index = serializeClips({ version: 1, clips: [clipFromImport(file('old') as never, 'Old.mp3')] });
  let broken = true;
  const backend = {
    read: async (_song: string, name: string) => {
      if (name !== 'clips.json') return null;
      if (broken) throw new Error('the file is in use');
      return new TextEncoder().encode(index);
    },
    writeIndex: async (_song: string, text: string) => void (index = text),
    stage: async () => 'token',
    finish: async () => file('new'),
    cancel: async () => {},
    delete: async () => {},
    decode: async () => ({ numberOfChannels: 1, getChannelData: () => new Float32Array(480) }),
  };
  const app = { current: { id: 'song', source: 'imported' }, timeline: { totalMs: 1000 }, score: {}, speed: 1, notify() {} };
  const s = new BackingSession(app as never, backend as never);
  const names = () => parseClips(index).clips.map((c) => c.name);
  await s.songLoaded();
  await s.importSource({ name: 'New.mp3' } as never);
  expect(names()).toEqual(['Old']);
  expect(s.importing?.error).toBeTruthy();
  // Readable again: the new clip joins the old one.
  broken = false;
  s.importing = null;
  await s.importSource({ name: 'New.mp3' } as never);
  expect(names()).toEqual(['Old', 'New']);
});

test('a clip that can’t be decoded is tried once, not without end', async () => {
  let tries = 0;
  const backend = {
    read: async (_song: string, name: string) =>
      name === 'clips.json'
        ? new TextEncoder().encode(serializeClips({ version: 1, clips: [clipFromImport(file('bad') as never, 'Bad.mp3')] }))
        : null,
    decode: async () => {
      // Past a few tries it hangs, so a loop fails the test instead of never ending.
      if (++tries > 5) return new Promise(() => {});
      throw new Error('damaged');
    },
  };
  const app = { current: { id: 'song', source: 'imported' }, timeline: { totalMs: 1000 }, score: {}, speed: 1, notify() {} };
  const s = new BackingSession(app as never, backend as never);
  await s.songLoaded();
  await new Promise((r) => setTimeout(r, 20));
  expect(tries).toBe(1);
  expect(s.message).toContain("Couldn't load Bad");
  // An export asks again.
  await s.exportVoices();
  expect(tries).toBe(2);
});
