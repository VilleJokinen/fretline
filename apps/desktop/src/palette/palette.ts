/**
 * Command palette (Ctrl+K, docs/07): one search over actions, songs and sections.
 * Pure ranking so it is testable without the UI.
 */
import { fuzzyScore } from '../library/library.ts';

export type PaletteItem =
  | { kind: 'action'; id: string; label: string; hint?: string }
  | { kind: 'song'; id: string; label: string; hint?: string }
  | { kind: 'section'; id: number; label: string; hint?: string };

/** Kinds shown first when the query is empty or scores tie. */
const KIND_ORDER = { section: 0, action: 1, song: 2 } as const;
export const PALETTE_LIMIT = 30;

/** Items matching `query`, best first. An empty query lists sections, then actions, then songs. */
export function rankPalette(query: string, items: PaletteItem[], limit = PALETTE_LIMIT): PaletteItem[] {
  const q = query.trim();
  return items
    .map((item, i) => ({ item, i, s: q ? fuzzyScore(q, `${item.label} ${item.hint ?? ''}`) : 0 }))
    .filter((r) => r.s >= 0)
    .sort((a, b) => b.s - a.s || KIND_ORDER[a.item.kind] - KIND_ORDER[b.item.kind] || a.i - b.i)
    .slice(0, limit)
    .map((r) => r.item);
}
