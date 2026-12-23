// The other side of runner.ts: runs cases one after another and reports each.

import { parentPort } from 'node:worker_threads';
import { Rng } from './mutate.ts';
import type { Targets } from './runner.ts';

const hash = (s: string) => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261);

parentPort!.on('message', async (job: { module: string; name: string; from: number; end: number; seed: number }) => {
  const { module, name, from, end, seed } = job;
  // Failures that only reach the log (a promise nobody awaits, say) count too.
  let stray: unknown;
  process.on('unhandledRejection', (x) => (stray = x));
  process.on('uncaughtException', (x) => (stray = x));
  console.warn = console.error = console.log = console.debug = () => {};
  const { targets } = (await import(module)) as { targets: Targets };
  const target = targets[name]!;
  for (let i = from; i < end; i++) {
    parentPort!.postMessage({ start: i });
    try {
      await target.run(i, new Rng(hash(name) ^ Math.imul(seed * 1_000_003 + i, 2654435761)));
      if (stray) throw stray;
    } catch (x) {
      const err = x as Error;
      parentPort!.postMessage({ error: `${err?.name}: ${err?.message}\n${err?.stack?.split('\n').slice(0, 8).join('\n')}` });
    }
    stray = undefined;
  }
  parentPort!.postMessage({ done: true });
});
