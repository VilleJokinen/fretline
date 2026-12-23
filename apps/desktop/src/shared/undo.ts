// Undo and redo in a shared song (docs/22#sync-history-undo-autosave): only what this device did.

import { anchorOf, caretAt, project, type Song } from '@fretline/song-core';
import { diff, sameJson } from '@fretline/song-core/live';
import type { EditorSession } from '../editor/editor.ts';
import type { SharedConnection } from './client.ts';

/**
 * Undo or redo one step of the editor's history against the shared song. Null when there is no
 * step. A key someone has changed since (a bandmate, another device, a restore) is left, and the
 * step remembers it: the song it is retargeted to holds their value, which redo must not take for
 * its own. `changed`: something was applied; `left`: something stayed. Throws when the step can't
 * be expressed as keys of the song as it is now.
 */
export function sharedStep(
  ed: EditorSession,
  conn: SharedConnection,
  kind: 'undo' | 'redo',
): { song: Song; changed: boolean; left: boolean } | null {
  const doc = conn.doc!;
  const h = kind === 'undo' ? ed.history.undo() : ed.history.redo();
  if (!h) return null;
  const left = ed.history.left(kind);
  const from = project(h.from, doc.keys);
  const all = diff(from, project(h.song, doc.keys));
  for (const op of all) if (!sameJson(doc.keys.get(op.k), from.get(op.k))) left.add(op.k);
  const ops = all.filter((op) => !left.has(op.k));
  if (ops.length) conn.revert(ops);
  const live = conn.doc!.song;
  const caret = anchorOf(h.song, h.caret);
  ed.adopt(live, (caret && caretAt(live, caret)) ?? h.caret);
  if (kind === 'undo') ed.history.retargetUndone(live);
  else ed.history.retarget(live);
  return { song: live, changed: ops.length > 0, left: ops.length < all.length };
}
