// Harmony analysis (docs/21, H1): sounding pitches, key and scale per section, chords per bar
// or half bar. Pure functions on a song; the harmony line op (H2) and the MCP tools (H4) build
// on these.

import { expand } from '../expand.ts';
import type { Song } from '../schema.ts';
import { analyzeChords, type ChordSpan } from './chords.ts';
import { analyzeKeys, type HarmonyOptions, type KeyAnalysis } from './key.ts';
import { trackPitches } from './pitches.ts';

export * from './pitches.ts';
export * from './song-key.ts';
export * from './key.ts';
export * from './chords.ts';

export interface HarmonyAnalysis extends KeyAnalysis {
  /** Chords per bar or half bar in written order. */
  chords: ChordSpan[];
  /** The track that most looks like the melody (see `guessMelodyTrack`), or null. */
  melodyTrack: string | null;
}

/** Key per section and chords per bar in one pass over the song. */
export function analyzeHarmony(song: Song, options: HarmonyOptions = {}): HarmonyAnalysis {
  const expanded = options.expanded ?? expand(song, { unrollRepeats: false });
  const keys = analyzeKeys(song, { ...options, expanded });
  const chords = analyzeChords(song, { ...options, expanded, keys });
  return { ...keys, chords, melodyTrack: guessMelodyTrack(song) };
}

/**
 * The track a harmony line would follow when nothing is selected: the `role: "lead"` guitar or
 * keys track that plays, else the guitar or keys track with the highest average pitch. Bass and
 * drums never. Null when no such track plays a note.
 */
export function guessMelodyTrack(song: Song): string | null {
  const expanded = expand(song, { unrollRepeats: false });
  let best: { id: string; lead: boolean; avg: number } | null = null;
  for (const t of song.tracks) {
    if (t.kind !== 'guitar' && t.kind !== 'keys') continue;
    const beats = trackPitches(song, t.id, { expanded });
    if (!beats.length) continue;
    // The top note of each beat is the line a listener hears.
    const avg = beats.reduce((s, b) => s + Math.max(...b.notes.map((n) => n.midi)), 0) / beats.length;
    const lead = t.role === 'lead';
    if (!best || (lead && !best.lead) || (lead === best.lead && avg > best.avg)) best = { id: t.id, lead, avg };
  }
  return best?.id ?? null;
}
export * from './line.ts';
export * from './save.ts';
