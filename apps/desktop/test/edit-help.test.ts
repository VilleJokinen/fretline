import { describe, expect, test } from 'bun:test';
import { EDIT_HELP, EDIT_PALETTE } from '../src/editor/help.ts';
import { editCommandFor, type EditKey } from '../src/editor/keys.ts';
import { ACTIONS, bindingLabel, DEFAULT_SHORTCUTS, EDIT_PASSTHROUGH, keyLabel } from '../src/shortcuts/shortcuts.ts';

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
    const rows = EDIT_HELP.flatMap((g) => g.rows).filter((r) => r.run && r.keys);
    expect(rows.length).toBeGreaterThan(30);
    for (const r of rows) expect({ label: r.label, cmd: editCommandFor(press(r.probe!)) }).toEqual({ label: r.label, cmd: r.run as never });
  });

  test('the key a row shows is the one its probe presses', () => {
    const keys = (label: string) => EDIT_PALETTE.find((r) => r.label === label)!.keys;
    expect(
      ['Rest', 'Delete beat', 'Whole note', 'Transpose down an octave', 'Insert bar after', 'Shorter note', 'Dotted'].map(keys),
    ).toEqual(['R', 'Shift+Del', 'Alt+1', 'Ctrl+Shift+↓', 'Ctrl+Shift+Ins', '−', '.']);
    // Help without a command says its keys itself; nothing else may.
    for (const r of EDIT_HELP.flatMap((g) => g.rows)) expect(!!r.keys && !r.run).toBe(!r.run);
  });

  test('in Edit a button shows no player key that writes into the tab', () => {
    const app = { mode: 'edit', settings: { shortcuts: {} } };
    for (const a of ACTIONS) {
      const code = DEFAULT_SHORTCUTS[a];
      expect({ a, key: keyLabel(app, a) }).toEqual({ a, key: EDIT_PASSTHROUGH.has(a) ? bindingLabel(code) : '' });
      expect(keyLabel({ ...app, mode: 'play' }, a)).toBe(bindingLabel(code));
      // On a page the player's keys that work there are what they always are.
      expect(keyLabel({ ...app, place: 'home' }, a)).toBe(bindingLabel(code));
    }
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
