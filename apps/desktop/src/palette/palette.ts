/**
 * Command palette (Ctrl+K, docs/07): one search over actions, songs and sections.
 * Pure ranking so it is testable without the UI.
 */
import { fuzzyScore } from '../library/library.ts';

export type PaletteItem =
  /** `also`: an older name it is found by. */
  | { kind: 'action'; id: string; label: string; hint?: string; also?: string }
  | { kind: 'song'; id: string; label: string; hint?: string }
  | { kind: 'section'; id: number; label: string; hint?: string }
  /** An editor command (index into EDIT_PALETTE), listed only in Edit mode. */
  | { kind: 'edit'; id: number; label: string; hint?: string }
  /** A form on Settings → Help (docs/30). */
  | { kind: 'help'; id: 'report' | 'feedback'; label: string; hint?: string };

/** Kinds shown first when the query is empty or scores tie. */
const KIND_ORDER = { edit: 0, section: 1, action: 2, help: 3, song: 4 } as const;
export const PALETTE_LIMIT = 30;

/** Items matching `query`, best first. An empty query lists editor commands, sections, actions, help, then songs. */
export function rankPalette(query: string, items: PaletteItem[], limit = PALETTE_LIMIT): PaletteItem[] {
  const q = query.trim();
  return items
    .map((item, i) => ({
      item,
      i,
      s: q ? fuzzyScore(q, `${item.label} ${item.hint ?? ''} ${'also' in item ? (item.also ?? '') : ''}`) : 0,
    }))
    .filter((r) => r.s >= 0)
    .sort((a, b) => b.s - a.s || KIND_ORDER[a.item.kind] - KIND_ORDER[b.item.kind] || a.i - b.i)
    .slice(0, limit)
    .map((r) => r.item);
}
