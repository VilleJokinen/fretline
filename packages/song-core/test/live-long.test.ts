// A long shared song still opens (docs/22): the app hands it over as Song JSON text, which has a size limit.

import { expect, test } from 'bun:test';
import { compact, validate } from '../src/index.ts';
import { diff, flatten, project, shareKeys } from '../src/live/index.ts';
import { generateLongSong } from '../../fixtures/scripts/generate-long.ts';

test('a 1000-bar shared song fits the size limit when written out as a file has it, and is still the same song', () => {
  const keys = shareKeys(validate(generateLongSong()).song!);
  const live = flatten(keys);
  // Beat by beat it doesn't: opening it that way failed.
  expect(validate(JSON.stringify(live)).ok).toBe(false);
  const opened = validate(JSON.stringify(compact(live)));
  expect(opened.ok).toBe(true);
  expect(diff(keys, project(opened.song!, keys))).toEqual([]);
});
