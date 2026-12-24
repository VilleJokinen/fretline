import { expect, test } from 'bun:test';
import { outdated } from '../scripts/icons.ts';

test('src/ui/icons/ is what scripts/icons.ts writes', () => {
  expect(outdated()).toEqual([]);
});
