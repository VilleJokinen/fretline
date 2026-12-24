/**
 * What a run of design-shots.ts has to put away, however it ends: finished, failed or interrupted. Each part of
 * the script says how as soon as it has made something.
 */
const steps: (() => unknown)[] = [];
let ending: Promise<void> | undefined;
export let interrupted = false;

/** `step` runs at the end, last registered first. Once the end has begun, it runs at once. */
export function onEnd(step: () => unknown): void {
  if (ending) void step();
  else steps.push(step);
}

export function cleanUp(): Promise<void> {
  return (ending ??= (async () => {
    for (let step = steps.pop(); step; step = steps.pop()) {
      try {
        await step();
      } catch (e) {
        console.error(`cleaning up: ${String(e).split('\n')[0]}`);
      }
    }
  })());
}

for (const [signal, code] of [
  ['SIGINT', 130],
  ['SIGTERM', 143],
  ['SIGHUP', 129],
] as const) {
  process.on(signal, () => {
    interrupted = true;
    void cleanUp().finally(() => process.exit(code));
  });
}
