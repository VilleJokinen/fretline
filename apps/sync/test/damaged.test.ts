import { describe, expect, test } from 'bun:test';
import { runTarget, targetTimeout } from '../../../packages/fixtures/damage/runner.ts';
import { targets } from './damaged.targets.ts';

const module = new URL('./damaged.targets.ts', import.meta.url);

describe('damaged sync messages and songs', () => {
  for (const [name, t] of Object.entries(targets))
    test(name, async () => expect(await runTarget(module, name, t.cases)).toEqual([]), targetTimeout(t.cases));
});
