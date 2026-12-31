// Pro gating (docs/31), with the launch switch both off and on.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { plugin } from 'bun';
import { compileModule } from 'svelte/compiler';
import { planFile, PRO_FEATURES, PRO_GATING_ENABLED, proLocked } from '../src/account/pro.ts';

plugin({
  name: 'svelte-rune-modules',
  setup(build) {
    build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
      const js = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
      return { contents: compileModule(js, { filename: path, generate: 'client' }).js.code, loader: 'js' };
    });
  },
});

let App: typeof import('../src/app.svelte.ts').App;
let RecordSession: typeof import('../src/recording/session.svelte.ts').RecordSession;
const g = globalThis as { window?: unknown; Element?: unknown };
const hadWindow = 'window' in g;
const hadElement = 'Element' in g;
beforeAll(async () => {
  g.window ??= globalThis;
  g.Element ??= class Element {};
  ({ App } = await import('../src/app.svelte.ts'));
  ({ RecordSession } = await import('../src/recording/session.svelte.ts'));
});
afterAll(() => {
  if (!hadWindow) delete g.window;
  if (!hadElement) delete g.Element;
});

describe('the launch switch', () => {
  test('is off until launch, so nothing changes for current users', () => {
    expect(PRO_GATING_ENABLED).toBe(false);
  });

  test('locks only when gating is on and there is no Pro', () => {
    expect(proLocked(false, false)).toBe(false);
    expect(proLocked(false, true)).toBe(false);
    expect(proLocked(true, true)).toBe(false);
    expect(proLocked(true, false)).toBe(true);
  });

  test('the plan file for the MCP server', () => {
    expect(planFile(true, false)).toEqual({ gated: true, pro: false });
    expect(planFile(false, false)).toEqual({ gated: false, pro: false });
  });

  test('every Pro feature has words for its window', () => {
    for (const f of Object.values(PRO_FEATURES)) {
      expect(f.heading.length).toBeGreaterThan(0);
      expect(f.blurb.endsWith('.')).toBe(true);
    }
  });
});

/** The app's real gate methods on a bare object, so no DOM is needed. */
function makeApp(gating: boolean, pro = false) {
  const app = {
    proGating: gating,
    upgradeFor: null as string | null,
    account: { pro },
    get proFeaturesLocked(): boolean {
      return Object.getOwnPropertyDescriptor(App.prototype, 'proFeaturesLocked')!.get!.call(app);
    },
    requirePro: (f: string) => App.prototype.requirePro.call(app as never, f as never),
  };
  return app;
}

for (const gating of [false, true]) {
  describe(`gating ${gating ? 'on' : 'off'}`, () => {
    test('requirePro without Pro', () => {
      const app = makeApp(gating);
      expect(app.proFeaturesLocked).toBe(gating);
      expect(app.requirePro('recording')).toBe(!gating);
      expect(app.upgradeFor).toBe(gating ? 'recording' : null);
    });

    test('requirePro with Pro never prompts', () => {
      const app = makeApp(gating, true);
      expect(app.proFeaturesLocked).toBe(false);
      for (const f of Object.keys(PRO_FEATURES) as (keyof typeof PRO_FEATURES)[]) expect(app.requirePro(f)).toBe(true);
      expect(app.upgradeFor).toBeNull();
    });

    test('Record, Transcribe and mix export ask for Pro', async () => {
      const prompts: string[] = [];
      const app = {
        current: { id: 'song', source: 'imported' },
        mixer: [{ index: 0, isPercussion: false }],
        speed: 1,
        settings: { display: { transcription: true }, recording: { offsets: {}, device: null } },
        player: null,
        timeline: {},
        refreshMixer() {},
        notify() {},
        requirePro(f: string) {
          if (!gating) return true;
          prompts.push(f);
          return false;
        },
      };
      const backend = {
        read: async () => null,
        write: async () => {},
        delete: async () => {},
        activations: async () => null,
      };
      const rec = new RecordSession(app as never, backend as never);
      await rec.start();
      await rec.exportWav();
      await rec.transcribe(0, 'missing');
      expect(rec.status).toBe('idle'); // no player: it couldn't start either way
      expect(prompts).toEqual(gating ? ['recording', 'wavExport', 'transcription'] : []);
    });
  });
}

describe('checkout links', () => {
  test('one base, the plan and the account id', async () => {
    const { checkoutUrl, manageUrl, CHECKOUT_URL } = await import('../src/account/checkout.ts');
    expect(CHECKOUT_URL).toBe('https://example.com/checkout/');
    expect(checkoutUrl('pro', 'abc123')).toBe('https://example.com/checkout/pro?customer_external_id=abc123');
    expect(checkoutUrl('bands', 'abc123')).toBe('https://example.com/checkout/bands?customer_external_id=abc123');
    expect(manageUrl('a b')).toBe('https://example.com/checkout/manage?customer_external_id=a+b');
    expect(checkoutUrl('pro', 'x', 'https://shop.test/buy/')).toBe('https://shop.test/buy/pro?customer_external_id=x');
  });
});
