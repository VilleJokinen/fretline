// One notice at a time, the most urgent (docs/07#notices).
import { expect, test } from 'bun:test';
import { mostUrgent, NOTICES, type NoticeKind } from '../src/components/notices/order.ts';

test('the most urgent of what there is', () => {
  expect(mostUrgent({})).toBeNull();
  expect(mostUrgent({ sounds: true, backup: false })).toBe('sounds');
  // Each one answered lets the next one through.
  const there: Partial<Record<NoticeKind, boolean>> = Object.fromEntries(NOTICES.map((k) => [k, true]));
  const seen: (NoticeKind | null)[] = [];
  for (let k = mostUrgent(there); k; k = mostUrgent(there)) {
    seen.push(k);
    there[k] = false;
  }
  expect(seen).toEqual([...NOTICES]);
});

test('what can be lost comes before what can wait', () => {
  const before = (a: NoticeKind, b: NoticeKind) => NOTICES.indexOf(a) < NOTICES.indexOf(b);
  const order: NoticeKind[] = [
    'take',
    'save',
    'offline',
    'gone',
    'readOnly',
    'quota',
    'draft',
    'viewer',
    'update',
    'backup',
    'sounds',
    'listening',
  ];
  for (let i = 1; i < order.length; i++) expect(before(order[i - 1]!, order[i]!)).toBe(true);
});
