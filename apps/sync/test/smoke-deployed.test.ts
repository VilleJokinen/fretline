// The deployed smoke test itself runs against a real server (scripts/smoke-deployed.ts); this
// checks its address helper and keeps the script typechecked.

import { describe, expect, test } from 'bun:test';
import { testAddress } from '../scripts/smoke-deployed.ts';

describe('smoke test addresses', () => {
  test('plus addresses on your own mailbox', () => {
    expect(testAddress('ville@example.com', '1-a')).toBe('ville+smoke-1-a@example.com');
    expect(testAddress('ville+fl@example.com', '1-b')).toBe('ville+fl-smoke-1-b@example.com');
    expect(() => testAddress('not-an-address', 'x')).toThrow();
    expect(() => testAddress('ville@', 'x')).toThrow();
  });
});
