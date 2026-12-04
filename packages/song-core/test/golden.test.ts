// Converter output for every valid fixture, compared with packages/fixtures/golden/*.atex.
// Regenerate with `bun run test:update-golden` and review the diff.

import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { toAlphaTex } from '../src/to-alphatex.ts';
import { validate } from '../src/validate.ts';
import { FIXTURES, loadFixtures } from './helpers.ts';

const UPDATE = process.env.UPDATE_GOLDEN === '1';

describe('golden alphaTex', () => {
  for (const fx of loadFixtures('valid')) {
    test(fx.name, () => {
      const { song } = validate(fx.json);
      const { tex } = toAlphaTex(song!);
      const file = join(FIXTURES, 'golden', `${fx.name}.atex`);
      if (UPDATE || !existsSync(file)) writeFileSync(file, tex);
      expect(tex).toBe(readFileSync(file, 'utf8').replace(/\r\n/g, '\n'));
    });
  }
});
