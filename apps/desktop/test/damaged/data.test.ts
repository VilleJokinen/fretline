import { describe, expect, test } from 'bun:test';
import { runTarget, targetTimeout } from '../../../../packages/fixtures/damage/runner.ts';
import { targets } from './data.targets.ts';

const module = new URL('./data.targets.ts', import.meta.url);

describe('damaged bundles, take files, audio and settings', () => {
  for (const [name, t] of Object.entries(targets))
    test(name, async () => expect(await runTarget(module, name, t.cases)).toEqual([]), targetTimeout(t.cases));
});
