// Runs damaged-input cases in a worker, so a case that hangs or blows up is stopped and named
// instead of taking the test run with it (docs/11-testing.md#damaged-input).

// Node's worker threads by name: another test in the same run can replace the global `Worker`.
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import type { Rng } from './mutate.ts';

export interface Target {
  /** Cases in the normal test run; the long run multiplies this. */
  cases: number;
  /**
   * Make and run case `i`. Throws when the app misbehaved; a refusal with a message is a pass.
   * Everything random comes from `rng`.
   */
  run(i: number, rng: Rng): Promise<void> | void;
}

export type Targets = Record<string, Target>;

const env = process.env;
export const SEED = Number(env.DAMAGE_SEED ?? 1);
/** `bun run test:damaged` sets this: how many times the normal number of cases. */
const SCALE = Number(env.DAMAGE_SCALE ?? 1);
/** Longest one case may take, loading the code included. */
const LIMIT_MS = Number(env.DAMAGE_LIMIT_MS ?? 10_000);
/** Growth of the process past which a case is blamed for using unbounded memory. */
const MEMORY_BYTES = 1500 * 1024 * 1024;

export interface Failure {
  target: string;
  case: number;
  what: string;
}

export function targetTimeout(cases: number): number {
  return 60_000 + cases * SCALE * 200;
}

/** Run a target's cases; `module` is the file that exports them as `targets`. */
export async function runTarget(module: URL, name: string, cases: number): Promise<Failure[]> {
  const only = env.DAMAGE_ONLY?.split(':');
  if (only && only[0] !== name) return [];
  const total = cases * SCALE;
  const failures: Failure[] = [];
  const seen = new Set<string>();
  const fail = (i: number, what: string) => {
    // One line per kind of failure, the first case that shows it.
    const kind = what.split('\n')[0]!.replace(/\d+/g, 'N').slice(0, 120);
    if (!seen.has(kind)) failures.push({ target: name, case: i, what: what.slice(0, 1500) });
    seen.add(kind);
  };
  let next = only?.[1] ? Number(only[1]) : 0;
  const end = only?.[1] ? next + 1 : total;
  while (next < end && failures.length < 12) {
    const from = next;
    await new Promise<void>((resolve) => {
      const worker = new Worker(fileURLToPath(new URL('./worker.ts', import.meta.url)));
      let running = from;
      let timer: ReturnType<typeof setTimeout>;
      const stop = (why?: string) => {
        clearTimeout(timer);
        if (why) {
          fail(running, why);
          next = running + 1;
        }
        void worker.terminate();
        resolve();
      };
      const watch = () => {
        clearTimeout(timer);
        timer = setTimeout(() => stop(`hang: not finished after ${LIMIT_MS} ms`), LIMIT_MS);
      };
      const before = process.memoryUsage.rss();
      worker.on('message', (m: { start?: number; error?: string; done?: boolean }) => {
        watch();
        if (m.start !== undefined) running = m.start;
        if (m.error !== undefined) fail(running, m.error);
        if (process.memoryUsage.rss() - before > MEMORY_BYTES) stop('memory: the process grew by more than 1.5 GB');
        else if (m.done) {
          next = end;
          stop();
        }
      });
      worker.on('error', (e: Error) => stop(`crash: ${e.message}`));
      watch();
      worker.postMessage({ module: module.href, name, from, end, seed: SEED });
    });
  }
  return failures;
}
