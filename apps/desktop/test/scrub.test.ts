import { afterEach, describe, expect, test } from 'bun:test';
import cases from './scrub-cases.json';
import { clearSecrets, registerSecret, scrub } from '../src/support/scrub.ts';

describe('scrub (shared cases, also run by cargo test)', () => {
  for (const c of cases) test(c.name, () => expect(scrub(c.in)).toBe(c.out));
  test('is idempotent', () => {
    for (const c of cases) expect(scrub(c.out)).toBe(c.out);
  });
});

describe('registered secrets', () => {
  afterEach(clearSecrets);
  test('a session token is removed wherever it appears', () => {
    registerSecret('abc123secret');
    expect(scrub('x-session: abc123secret; again abc123secret')).toBe('x-session: <token>; again <token>');
  });
  test('the signed-in email becomes <email>', () => {
    registerSecret('someone@mail.test');
    expect(scrub('signed in as someone@mail.test')).toBe('signed in as <email>');
  });
  test('short values are not registered', () => {
    registerSecret('ab');
    expect(scrub('tab')).toBe('tab');
  });
});
