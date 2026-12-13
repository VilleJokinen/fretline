import { describe, expect, test } from 'bun:test';
import { validateFull } from '../src/roundtrip.ts';
import { validate } from '../src/validate.ts';
import { loadFixtures } from './helpers.ts';

describe('valid fixtures', () => {
  for (const fx of loadFixtures('valid')) {
    test(fx.name, () => {
      const r = validateFull(fx.json);
      const problems = r.diagnostics.filter((d) => d.severity !== 'info');
      expect(problems).toEqual([]);
      expect(r.ok).toBe(true);
      expect(r.alphaTex?.tex.length).toBeGreaterThan(0);
    });
  }
});

describe('invalid fixtures', () => {
  const fixtures = loadFixtures('invalid');

  test('every error code has a fixture', () => {
    const codes = new Set(fixtures.flatMap((f) => (f.json.$expect as { code: string }[]).map((e) => e.code)));
    const all = [
      'E001',
      'E002',
      'E003',
      'E004',
      'E005',
      'E006',
      'E010',
      'E011',
      'E012',
      'E013',
      'E020',
      'E021',
      'E022',
      'E023',
      'E024',
      'E030',
      'E031',
      'E032',
      'E033',
      'E034',
      'E035',
      'E036',
      'E037',
      'E040',
      'E041',
      'E042',
      'E043',
    ];
    const warnings = ['W100', 'W101', 'W102', 'W103', 'W104', 'W105', 'W106', 'W108', 'W109', 'W110', 'W111', 'W112', 'W113'];
    for (const c of [...all, ...warnings]) expect(codes).toContain(c);
  });

  for (const fx of fixtures) {
    test(fx.name, () => {
      const { $expect, ...song } = fx.json as { $expect: { code: string; path: string }[] };
      const r = validate(song);
      const got = r.diagnostics
        .filter((d) => d.severity !== 'info')
        .map((d) => ({ code: d.code, path: d.path }))
        .sort((a, b) => (a.code + a.path).localeCompare(b.code + b.path));
      const want = [...$expect].sort((a, b) => (a.code + a.path).localeCompare(b.code + b.path));
      expect(got).toEqual(want);
      expect(r.ok).toBe(!want.some((e) => e.code.startsWith('E')));
      // Every diagnostic is usable on its own: a message, and a location or path.
      for (const d of r.diagnostics) {
        expect(d.message.length).toBeGreaterThan(10);
        expect(d.message).not.toContain('undefined');
      }
    });
  }
});
