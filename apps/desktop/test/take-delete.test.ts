import { afterAll, afterEach, beforeAll, describe, expect, jest, test } from 'bun:test';
import { plugin } from 'bun';
import { compileModule } from 'svelte/compiler';
import { addTake, emptyTakes, parseTakes, serializeTakes, type Take } from '../src/recording/takes.ts';
import { encodeWav } from '../src/recording/wav.ts';

// The session and the app are rune modules: compile them the way Vite does.
plugin({
  name: 'svelte-rune-modules',
  setup(build) {
    build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
      const js = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
      return { contents: compileModule(js, { filename: path, generate: 'client' }).js.code, loader: 'js' };
    });
  },
});

let RecordSession: typeof import('../src/recording/session.svelte.ts').RecordSession;
let App: typeof import('../src/app.svelte.ts').App;
// The app modules expect `window`. alphaTab, if another test file loads it while `window` is set,
// takes that for a browser and patches `Element.prototype`: give it one, and take both away after,
// so later test files (import-check) still see a plain runtime.
const g = globalThis as { window?: unknown; Element?: unknown };
const hadWindow = 'window' in g;
const hadElement = 'Element' in g;
beforeAll(async () => {
  g.window ??= globalThis;
  g.Element ??= class Element {};
  ({ RecordSession } = await import('../src/recording/session.svelte.ts'));
  ({ App } = await import('../src/app.svelte.ts'));
});
afterAll(() => {
  if (!hadWindow) delete g.window;
  if (!hadElement) delete g.Element;
});

const take = (id: string, name: string, offsetMs = 0): Take => ({
  id,
  name,
  file: `${id}.wav`,
  createdAt: '2026-01-01T00:00:00.000Z',
  startMs: 100,
  offsetMs,
  durationMs: 1000,
});

async function setup(ids = ['a', 'b', 'c']) {
  const files = new Map<string, Uint8Array>();
  let index = emptyTakes();
  for (const [n, id] of ids.entries()) {
    index = addTake(index, '#0', take(id, `Take ${n + 1}`, n * 5));
    files.set(`song/${id}.wav`, encodeWav({ sampleRate: 48_000, channels: [new Float32Array(8)] }));
  }
  files.set('song/takes.json', new TextEncoder().encode(serializeTakes(index)));

  const backend = {
    read: async (song: string, file: string) => files.get(`${song}/${file}`) ?? null,
    write: async (song: string, file: string, bytes: Uint8Array) => void files.set(`${song}/${file}`, bytes),
    delete: async (song: string, file: string) => void files.delete(`${song}/${file}`),
  };
  // The real toast logic on a bare object, so no player or DOM is needed.
  const app = {
    current: { id: 'song', source: 'imported' },
    mixer: [{ index: 0, isPercussion: false }],
    speed: 1,
    refreshMixer() {},
    toast: null as string | null,
    toastAction: null as { label: string; run: () => void } | null,
    toastTimer: 0,
    notify: (...a: Parameters<InstanceType<typeof App>['notify']>) => App.prototype.notify.apply(app as never, a),
    runToastAction: () => App.prototype.runToastAction.apply(app as never),
  };
  const rec = new RecordSession(app as never, backend as never);
  await rec.songLoaded();
  const saved = () => parseTakes(new TextDecoder().decode(files.get('song/takes.json'))).tracks['#0'];
  /** takes.json never names audio that is gone. */
  const consistent = () => (saved()?.takes ?? []).every((t) => files.has(`song/${t.file}`));
  return { rec, app, files, saved, consistent };
}

const settle = () => new Promise((r) => setImmediate(r));

afterEach(() => void jest.useRealTimers());

describe('decoded take audio', () => {
  test('is kept only for the take that plays, and read again when another is chosen', async () => {
    const s = await setup();
    const decoded = () => ['a', 'b', 'c'].filter((id) => s.rec.samplesOf(id));
    expect(decoded()).toEqual(['c']);
    for (const id of ['a', 'b', 'a']) {
      await s.rec.choose(0, id);
      expect(decoded()).toEqual([id]);
    }
    await s.rec.choose(0, null);
    expect(decoded()).toEqual([]);
  });
});

describe('deleting a take', () => {
  test('lists it no longer at once, and deletes the audio when the toast expires', async () => {
    const s = await setup();
    jest.useFakeTimers();
    await s.rec.remove(0, 'b');
    expect(s.app.toast).toBe('Deleted Take 2');
    expect(s.app.toastAction?.label).toBe('Undo');
    expect(s.saved()!.takes.map((t) => t.id)).toEqual(['a', 'c']);
    jest.advanceTimersByTime(7999);
    expect(s.files.has('song/b.wav')).toBe(true);
    jest.advanceTimersByTime(1);
    expect(s.files.has('song/b.wav')).toBe(false);
    expect(s.consistent()).toBe(true);
  });

  test('Undo puts back name, offset, position and the active take', async () => {
    const s = await setup();
    const before = s.saved();
    for (const id of ['c', 'a']) {
      await s.rec.remove(0, id);
      s.app.runToastAction();
      await settle();
      expect(s.saved()).toEqual(before!);
      expect(s.rec.takes.tracks['#0']).toEqual(before!);
      expect(s.files.has(`song/${id}.wav`)).toBe(true);
    }
    expect(s.rec.activeOf(0)?.id).toBe('c');
    expect(s.rec.replaced.has(0)).toBe(true);
  });

  test('Undo keeps a choice made after deleting the active take', async () => {
    const s = await setup();
    await s.rec.remove(0, 'c');
    await s.rec.choose(0, null);
    s.app.runToastAction();
    await settle();
    expect(s.saved()!.active).toBeNull();
    expect(s.saved()!.takes.map((t) => t.id)).toEqual(['a', 'b', 'c']);
  });

  test('a second delete commits the first and keeps its own Undo', async () => {
    const s = await setup();
    await s.rec.remove(0, 'a');
    await s.rec.remove(0, 'b');
    expect(s.files.has('song/a.wav')).toBe(false);
    expect(s.files.has('song/b.wav')).toBe(true);
    s.app.runToastAction();
    await settle();
    expect(s.saved()!.takes.map((t) => t.id)).toEqual(['b', 'c']);
    expect(s.consistent()).toBe(true);
  });

  test('any other toast commits the delete', async () => {
    const s = await setup();
    await s.rec.remove(0, 'a');
    s.app.notify('Something else');
    expect(s.files.has('song/a.wav')).toBe(false);
  });

  test('the only take of a track comes back, active', async () => {
    const s = await setup(['a']);
    await s.rec.remove(0, 'a');
    expect(s.saved()).toBeUndefined();
    s.app.runToastAction();
    await settle();
    expect(s.saved()!.active).toBe('a');
  });

  test('closing the app deletes the waiting audio, and Undo then does nothing', async () => {
    const s = await setup();
    await s.rec.remove(0, 'a');
    await s.rec.flushDeletes();
    expect(s.files.has('song/a.wav')).toBe(false);
    s.app.runToastAction();
    await settle();
    expect(s.saved()!.takes.map((t) => t.id)).toEqual(['b', 'c']);
    expect(s.consistent()).toBe(true);
  });

  test('Undo after switching songs restores into the right song', async () => {
    const s = await setup();
    await s.rec.remove(0, 'b');
    s.app.current = { id: 'other', source: 'imported' };
    await s.rec.songLoaded();
    s.app.runToastAction();
    await settle();
    expect(s.saved()!.takes.map((t) => t.id)).toEqual(['a', 'b', 'c']);
    expect(s.rec.takes.tracks).toEqual({});
    expect(s.files.has('other/takes.json')).toBe(false);
  });
});
