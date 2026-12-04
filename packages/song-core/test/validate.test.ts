import { describe, expect, test } from 'bun:test';
import { songJsonSchema } from '../src/json-schema.ts';
import { validate } from '../src/validate.ts';
import { baseSong } from './helpers.ts';

describe('validate', () => {
  test('accepts JSON text and objects', () => {
    expect(validate(JSON.stringify(baseSong())).ok).toBe(true);
    expect(validate(baseSong()).ok).toBe(true);
  });

  test('invalid JSON text', () => {
    const r = validate('{ "format": ');
    expect(r.diagnostics[0]!.code).toBe('E001');
    expect(r.diagnostics[0]!.path).toBe('');
  });

  test('raw size limit', () => {
    const r = validate(' '.repeat(2 * 1024 * 1024 + 1));
    expect(r.diagnostics[0]!.code).toBe('E003');
  });

  test('E010 message and hint read like the spec', () => {
    const s = baseSong();
    s.sections[0].bars[0].tracks.gtr.beats.push({ d: 8, notes: [{ s: 6, f: 0 }] });
    const d = validate(s).diagnostics[0]!;
    expect(d).toMatchObject({
      code: 'E010',
      message: "Bar 1 of section 'a', track 'gtr', lasts 4.5 quarter notes but 4/4 needs exactly 4.",
      location: { section: 'a', bar: 1, track: 'gtr' },
      expected: 3840,
      actual: 4320,
    });
    expect(d.hint).toContain('an eighth note too long');
  });

  test('unknown field gets a rename hint', () => {
    const s = baseSong();
    s.sections[0].bars[0].tracks.gtr.beats[0].duration = 1;
    const d = validate(s).diagnostics[0]!;
    expect(d.code).toBe('E001');
    expect(d.hint).toBe('Rename "duration" → "d".');
  });

  test('errors in a pattern are reported once, at the pattern', () => {
    const s = baseSong();
    s.tracks.push({ id: 'drums', name: 'Drums', kind: 'drums' });
    s.patterns = { p: { kind: 'drums', beats: [{ d: 1, drums: ['bongo'] }] } };
    for (let i = 0; i < 4; i++) s.sections[0].bars.push({ tracks: { drums: { pattern: 'p' } } });
    const codes = validate(s).diagnostics.filter((d) => d.code === 'E035');
    expect(codes.map((d) => d.path)).toEqual(['/patterns/p/beats/0/drums/0']);
  });

  test('a tie can continue across the bar line', () => {
    const s = baseSong();
    s.sections[0].bars.push({ tracks: { gtr: { beats: [{ d: 1, notes: [{ s: 6, f: 0, tie: true }] }] } } });
    expect(validate(s).diagnostics.filter((d) => d.severity !== 'info')).toEqual([]);
  });

  test('a tie after a silent bar is an error', () => {
    const s = baseSong();
    s.sections[0].bars.push({}, { tracks: { gtr: { beats: [{ d: 1, notes: [{ s: 6, f: 0, tie: true }] }] } } });
    expect(validate(s).diagnostics.map((d) => d.code)).toContain('E042');
  });

  test('diagnostics are capped at 50 with I999 last', () => {
    const s = baseSong();
    s.sections[0].bars = Array.from({ length: 60 }, () => ({ tracks: { gtr: { beats: [{ d: 2, notes: [{ s: 6, f: 0 }] }] } } }));
    const r = validate(s);
    expect(r.diagnostics.length).toBe(50);
    expect(r.diagnostics.at(-1)!.code).toBe('I999');
    expect(r.diagnostics.at(-1)!.message).toContain('12 more');
  });

  test('same section in the arrangement is checked once', () => {
    const s = baseSong();
    s.sections[0].bars[0].tracks.gtr.beats[0].d = 2;
    s.arrangement = ['a', 'a', 'a'];
    expect(validate(s).diagnostics.filter((d) => d.code === 'E010').length).toBe(1);
  });

  test('I001 summary', () => {
    const r = validate(baseSong());
    expect(r.diagnostics).toEqual([
      { code: 'I001', severity: 'info', message: 'Expands to 1 bar, 0:02 at the written tempo.', path: '', actual: 1 },
    ]);
  });
});

describe('JSON Schema export', () => {
  test('produces an object schema with the top-level fields', () => {
    const schema = songJsonSchema();
    expect(schema.type).toBe('object');
    const props = schema.properties as Record<string, unknown>;
    for (const k of ['format', 'version', 'meta', 'tempo', 'timeSignature', 'tracks', 'patterns', 'sections', 'arrangement'])
      expect(props).toHaveProperty(k);
    expect(JSON.stringify(schema).length).toBeLessThan(40_000);
  });
});
