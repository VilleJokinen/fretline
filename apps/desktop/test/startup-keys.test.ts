import { afterAll, beforeAll, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { STARTUP_KEYS } from '../src/settings/settings.ts';

// The Tauri store reads synchronously from a cache filled at boot, so any key the app reads
// with a plain `store.get` must be preloaded, or it reads as missing on every launch.
test('every key the app reads synchronously is preloaded at startup', () => {
  const src = readFileSync(new URL('../src/app.svelte.ts', import.meta.url), 'utf8');
  const read = [...src.matchAll(/store\.get\(\s*'([^']+)'/g)].map((m) => m[1]!);
  expect(read).toContain('welcomeDone');
  for (const key of read) expect(STARTUP_KEYS as readonly string[]).toContain(key);
});

const g = globalThis as unknown as { window?: unknown };
let hadWindow = false;
beforeAll(() => {
  hadWindow = 'window' in g;
  if (!hadWindow) g.window = globalThis;
});
afterAll(async () => {
  const { clearMocks } = await import('@tauri-apps/api/mocks');
  clearMocks();
  if (!hadWindow) delete g.window;
});

test('a dismissed welcome stays dismissed after a restart', async () => {
  const { mockIPC } = await import('@tauri-apps/api/mocks');
  const { TauriStore } = await import('../src/platform/tauri.ts');
  const disk = new Map<string, unknown>();
  mockIPC((cmd, args) => {
    const a = args as { key: string; value?: unknown };
    if (cmd === 'kv_get') return disk.get(a.key) ?? null;
    if (cmd === 'kv_set') return void disk.set(a.key, a.value);
  });

  const first = await TauriStore.create([...STARTUP_KEYS]);
  expect(first.get('welcomeDone')).toBeUndefined();
  first.set('welcomeDone', true);
  await Promise.resolve();
  expect(disk.get('welcomeDone')).toBe(true);

  const second = await TauriStore.create([...STARTUP_KEYS]);
  expect(second.get('welcomeDone')).toBe(true);
});
