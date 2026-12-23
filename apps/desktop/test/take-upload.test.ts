// A take's details travel in a header, which carries ASCII only (shared/client.ts).

import { afterEach, expect, test } from 'bun:test';
import { uploadTake } from '../src/shared/client.ts';

const realFetch = globalThis.fetch;
afterEach(() => void (globalThis.fetch = realFetch));

test('a take named in any language reaches the server with its name intact', async () => {
  const names: string[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    const raw = new Headers(init.headers).get('X-Take')!;
    expect(raw).toMatch(/^[\x20-\x7e]*$/);
    names.push((JSON.parse(raw) as { name: string }).name);
    return Response.json({});
  }) as unknown as typeof fetch;
  const s = { server: 'http://x', room: 'r', song: 's', key: 'k' } as Parameters<typeof uploadTake>[0];
  const all = ['Take 1', 'Säkeistö', '日本 “solo”', 'Best 🎸', 'back\\slash "q"'];
  for (const name of all) await uploadTake(s, 't', { track: 'gtr', name, startMs: 0, offsetMs: 0, durationMs: 1 }, new Uint8Array(4));
  expect(names).toEqual(all);
});
