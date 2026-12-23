import { expect, mock, test } from 'bun:test';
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

test('a dismissed welcome stays dismissed after a restart', async () => {
  const { TauriStore } = await import('../src/platform/tauri.ts');
  const disk = new Map<string, unknown>();
  // mock.module, not mockIPC: other test files mock this module too and bun never undoes that,
  // so the real invoke may not be the one TauriStore calls.
  mock.module('@tauri-apps/api/core', () => ({
    isTauri: () => true,
    invoke: async (cmd: string, args?: { key: string; value?: unknown }) => {
      if (cmd === 'kv_get') return disk.get(args!.key) ?? null;
      if (cmd === 'kv_set') return void disk.set(args!.key, args!.value);
      throw new Error(`unexpected ${cmd}`);
    },
  }));

  const first = await TauriStore.create([...STARTUP_KEYS]);
  expect(first.get('welcomeDone')).toBeUndefined();
  first.set('welcomeDone', true);
  await Promise.resolve();
  expect(disk.get('welcomeDone')).toBe(true);

  const second = await TauriStore.create([...STARTUP_KEYS]);
  expect(second.get('welcomeDone')).toBe(true);
});

test('the store says whether a value reached the disk', async () => {
  const { TauriStore } = await import('../src/platform/tauri.ts');
  let full = false;
  mock.module('@tauri-apps/api/core', () => ({
    isTauri: () => true,
    invoke: async (cmd: string) => {
      if (cmd === 'kv_set' && full) throw new Error('There is not enough space on the disk.');
      return null;
    },
  }));
  const store = await TauriStore.create([]);
  store.set('unsaved', [1]);
  expect(await store.stored('unsaved')).toBe(true);
  full = true;
  store.set('unsaved', [2]);
  expect(await store.stored('unsaved')).toBe(false);
  expect(await store.stored('never set')).toBe(true);
});
