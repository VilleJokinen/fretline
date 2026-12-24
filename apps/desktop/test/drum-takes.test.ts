import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { plugin } from 'bun';
import { compileModule } from 'svelte/compiler';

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
const g = globalThis as { window?: unknown; Element?: unknown };
const hadWindow = 'window' in g;
const hadElement = 'Element' in g;
beforeAll(async () => {
  g.window ??= globalThis;
  g.Element ??= class Element {};
  ({ RecordSession } = await import('../src/recording/session.svelte.ts'));
});
afterAll(() => {
  if (!hadWindow) delete g.window;
  if (!hadElement) delete g.Element;
});

async function setup(mixer: { index: number; isPercussion: boolean; mine?: boolean }[]) {
  const backend = { read: async () => null, write: async () => {}, delete: async () => {} };
  const app = {
    current: { id: 'song', source: 'imported' },
    mixer,
    speed: 1,
    score: {},
    editing: false,
    refreshMixer() {},
    settings: { display: { transcription: true } },
  };
  const rec = new RecordSession(app as never, backend as never);
  await rec.songLoaded();
  return rec;
}

describe('recording on drum tracks', () => {
  test('a drum track is recordable and can be armed', async () => {
    const rec = await setup([
      { index: 0, isPercussion: false },
      { index: 1, isPercussion: true },
    ]);
    expect(rec.recordable).toEqual([0, 1]);
    rec.armed = 1;
    expect(rec.armedIsDrums).toBe(true);
    rec.armed = 0;
    expect(rec.armedIsDrums).toBe(false);
  });

  test('a drums-only song has a track to record, and an armed drum track survives a song load', async () => {
    const rec = await setup([{ index: 0, isPercussion: true }]);
    rec.armed = 0;
    await rec.songLoaded();
    expect(rec.armed).toBe(0);
    expect(rec.recordable).toEqual([0]);
  });

  test('with Tracks open, a song gets a track to record on when it loads, and another song one of its own', async () => {
    const backend = {
      read: async () => null,
      onLevel: async () => () => {},
      onError: async () => () => {},
      open: async () => ({ id: 'in', name: 'In', sampleRate: 48000, channels: 1 }),
      inputs: async () => [],
      close: async () => {},
    };
    const app = {
      current: { id: 'song', source: 'imported' },
      mixer: [] as { index: number; isPercussion: boolean; mine?: boolean }[],
      speed: 1,
      score: null as object | null,
      loadError: null as string | null,
      refreshMixer() {},
      requirePro: () => true,
      settings: { recording: { device: null, channel: null, offsets: {}, calibrations: {} } },
    };
    const rec = new RecordSession(app as never, backend as never);
    // Tracks opened while the song is still being read.
    await rec.setOpen(true);
    expect(rec.armed).toBe(-1);
    // Record says so, and not that demo songs can't hold recordings.
    await rec.start();
    expect(rec.message).toBe('The song is still loading. Record again in a moment.');
    app.loadError = 'broken';
    expect(rec.blocker).toContain('couldn’t be opened');
    app.loadError = null;

    app.score = {};
    app.mixer = [
      { index: 0, isPercussion: true },
      { index: 1, isPercussion: false },
      { index: 2, isPercussion: false, mine: true },
    ];
    await rec.songLoaded();
    expect(rec.armed).toBe(2);
    // The next song has fewer tracks.
    app.current = { id: 'other', source: 'imported' };
    app.mixer = [{ index: 0, isPercussion: false }];
    await rec.songLoaded();
    expect(rec.armed).toBe(0);
    await rec.setOpen(false);
  });

  test('transcription is blocked on drums', async () => {
    const rec = await setup([{ index: 0, isPercussion: true }]);
    rec.armed = 0;
    expect(rec.transcribeBlocker).toBe('Transcription works on guitar and bass, not drums.');
  });
});
