import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { joinTrouble } from '../src/components/joinTrouble.ts';

describe('why joining a band did not work', () => {
  test('another link helps, or another try does', () => {
    const cases: [number, string, string, 'link' | 'again'][] = [
      [403, 'This invite has expired or been used up.', 'This link has ended.', 'link'],
      [404, 'No such room.', 'This band isn’t there any more.', 'link'],
      [400, 'Bad invite.', 'This link doesn’t work.', 'link'],
      [0, 'Failed to fetch', 'The band’s server doesn’t answer.', 'again'],
      [500, 'Try later.', 'Joining didn’t work.', 'again'],
    ];
    for (const [status, error, wrong, fix] of cases) expect(joinTrouble(status, error, 'Mika')).toMatchObject({ wrong, fix });
  });
  test('says who to ask, and what the server said when that is all there is', () => {
    expect(joinTrouble(404, '', 'Mika').todo).toContain('Ask Mika');
    expect(joinTrouble(404, '').todo).toContain('Ask the person who sent it');
    expect(joinTrouble(429, 'Too many tries. Wait a minute.').todo).toBe('Too many tries. Wait a minute.');
  });
  // The words are recognised, so they have to stay as the server writes them.
  test('the server still says it in the words looked for', () => {
    const room = readFileSync(join(import.meta.dirname, '../../sync/src/room.ts'), 'utf8');
    const said = [...room.matchAll(/(['"`])(.*?)\1/g)].map((m) => m[2]!);
    const wrong = said.map((s) => joinTrouble(403, s).wrong);
    for (const w of ['This link has ended.', 'Nobody new can join this band now.', 'This band is full.']) expect(wrong).toContain(w);
  });
});
