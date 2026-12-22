import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as site from '../../site/src/site.config.ts';
import { isPlaceholderAddress, SUPPORT_EMAIL } from '../../../support-address.ts';
import * as app from '../src/support/address.ts';

const ROOT = join(import.meta.dir, '../../..');

describe('support address', () => {
  test('the app and the site use the same one', () => {
    expect(app.SUPPORT_EMAIL).toBe(SUPPORT_EMAIL);
    expect(site.SUPPORT_EMAIL).toBe(SUPPORT_EMAIL);
  });

  test('a placeholder is never shown as an address', () => {
    for (const a of [
      '',
      'support',
      'support@localhost',
      'support@example.invalid',
      'help@example.com',
      'help@mail.example.org',
      'a@b.test',
      'two@band.fi, more@band.fi',
      'a@band.fi?cc=b@band.fi',
    ])
      expect(isPlaceholderAddress(a)).toBe(true);
    for (const a of ['help@band.fi', 'support+app@my-example.com']) expect(isPlaceholderAddress(a)).toBe(false);
    if (SUPPORT_EMAIL !== null) expect(isPlaceholderAddress(SUPPORT_EMAIL)).toBe(false);
  });

  test('no other file sets its own support address', () => {
    // -z and a plain list: the repository's tracked files that could hold one.
    const files = Bun.spawnSync(['git', 'ls-files', '-z', 'apps', 'packages', 'legal', 'plugin', 'docs/help', 'docs/marketing'], {
      cwd: ROOT,
    })
      .stdout.toString()
      .split('\0')
      .filter((f) => /\.(ts|svelte|astro|md|json|jsonc|rs|html)$/.test(f) && !/\/(test|e2e|fixtures)\//.test(f));
    expect(files.length).toBeGreaterThan(100);
    const own = files.filter((f) => {
      const text = readFileSync(join(ROOT, f), 'utf8');
      return /\bsupport@[a-z0-9-]+\.[a-z]/i.test(text) || /SUPPORT_EMAIL"?\s*[:=]\s*['"][^'"]*@/.test(text);
    });
    expect(own).toEqual([]);
  });
});
