import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { checkImport } from '../src/library/importCheck.ts';

const fixture = (p: string) => new Uint8Array(readFileSync(new URL(`../../../packages/fixtures/${p}`, import.meta.url)));
const text = (s: string) => new TextEncoder().encode(s);

describe('checkImport', () => {
  test('accepts a Guitar Pro file and reads its title and artist', async () => {
    const r = await checkImport('song.gp', fixture('import/three-section-song.gp'));
    expect(r).toEqual({ ok: true, title: 'Glass Harbor', artist: 'Claude' });
  });

  test('rejects a damaged Guitar Pro file', async () => {
    const gp = fixture('import/three-section-song.gp');
    const r = await checkImport('broken.gp5', gp.slice(0, 40));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('Guitar Pro');
  });

  test('rejects an XML file that is not MusicXML', async () => {
    const r = await checkImport('notes.xml', text('<?xml version="1.0"?><html><body/></html>'));
    expect(r.ok).toBe(false);
  });

  test('accepts alphaTex and rejects garbage alphaTex', async () => {
    const ok = await checkImport('riff.atex', fixture('golden/minimal.atex'));
    expect(ok.ok).toBe(true);
    expect((await checkImport('bad.atex', text('\\title "X" . zz.qq {{{ |'))).ok).toBe(false);
  });

  test('validates Song JSON at the door', async () => {
    expect(await checkImport('ok.json', fixture('valid/minimal.json'))).toEqual({ ok: true });
    const bad = await checkImport('bad.json', fixture('invalid/E001-missing-tuning.json'));
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.reason.length).toBeGreaterThan(10);
    expect((await checkImport('x.json', text('{nope'))).ok).toBe(false);
  });

  test('rejects empty and unknown files', async () => {
    expect(await checkImport('empty.gp', new Uint8Array())).toEqual({ ok: false, reason: 'the file is empty' });
    expect((await checkImport('song.mp3', text('x'))).ok).toBe(false);
  });
});
