import { describe, expect, test } from 'bun:test';
import { EDIT_HELP, EDIT_PALETTE } from '../src/editor/help.ts';
import { editCommandFor, type EditKey } from '../src/editor/keys.ts';

const press = (p: Partial<EditKey> & { code: string }): EditKey => ({
  key: '',
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...p,
});

describe('editor key help', () => {
  test('every probed row maps to its command, so the sheet cannot drift from keys.ts', () => {
    const rows = EDIT_HELP.flatMap((g) => g.rows).filter((r) => r.probe);
    expect(rows.length).toBeGreaterThan(30);
    for (const r of rows) expect({ label: r.label, cmd: editCommandFor(press(r.probe!)) }).toEqual({ label: r.label, cmd: r.run as never });
  });

  test('every technique letter in keys.ts is listed', () => {
    const listed = new Set(EDIT_HELP.flatMap((g) => g.rows).map((r) => r.keys));
    for (const k of ['H', 'S', 'B', 'V', 'P', 'I', 'O', 'N', 'A', 'X', 'R', 'T', 'L']) expect(listed.has(k)).toBe(true);
  });

  test('the palette gets the runnable rows, with unique labels', () => {
    const labels = EDIT_PALETTE.map((r) => r.label);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels).toContain('Insert bar after');
    expect(labels).toContain('Tracks: add, tuning, capo');
  });
});
