// Text for the harmony tools (docs/21, H4): analyze_harmony's summary and harmonize's result.

import { keyName, writtenBars, type HarmonyAnalysis, type HarmonizeResult, type Song } from '@fretline/song-core';

const MAX_BARS = 400;

/** "Verse bar 3" for a written bar index (0-based). */
export function barLabel(song: Song, bar: number): string {
  const b = writtenBars(song)[bar];
  return b ? `${b.sectionName} bar ${b.sectionBar + 1}` : `bar ${bar + 1}`;
}

/** Keys per section and chords per written bar (1-based, as in get_selection), low-confidence chords marked "?". */
export function analysisText(song: Song, a: HarmonyAnalysis, fromBar: number, toBar: number): string {
  const lines: string[] = [];
  const s = a.song;
  lines.push(
    s.key
      ? `Song key: ${s.name} (${s.source === 'song' ? 'set in the song' : `inferred, confidence ${(s.inferred?.confidence ?? 0).toFixed(2)}`}).`
      : 'Song key: unknown (no pitched notes).',
  );
  for (const k of a.sections) {
    if (!k.key) continue;
    const c = k.inferred && k.source !== 'inferred' ? `; notes suggest ${keyName(k.inferred.key)}` : '';
    lines.push(
      `${k.sectionName}: ${k.name} (${k.source}${k.source === 'inferred' ? `, confidence ${(k.inferred?.confidence ?? 0).toFixed(2)}` : ''}${c}), scale ${k.scale?.join(',')}`,
    );
  }
  lines.push(`Melody track (guess): ${a.melodyTrack ?? 'none'}.`);
  const bars = writtenBars(song);
  const chordLines: string[] = [];
  let cur = -1;
  let row: string[] = [];
  const flush = () => {
    if (row.length) chordLines.push(`${bars[cur]?.sectionName ?? '?'}: ${row.join(' | ')}`);
    row = [];
  };
  let shown = 0;
  for (let bar = fromBar; bar <= toBar && shown < MAX_BARS; bar++, shown++) {
    const spans = a.chords.filter((c) => c.bar === bar);
    if (!spans.length) continue;
    if (cur !== bars[bar]?.sectionIndex) {
      flush();
      cur = bars[bar]?.sectionIndex ?? -1;
    }
    row.push(
      `${bar + 1} ${spans.map((c) => (c.symbol ? `${c.symbol}${c.source === 'inferred' && c.confidence < 0.5 ? '?' : ''}` : '-')).join(' ')}`,
    );
  }
  flush();
  if (chordLines.length) lines.push('Chords by written bar (? = unsure, only inferred from the notes):', ...chordLines);
  return lines.join('\n');
}

export function harmonizeText(song: Song, r: HarmonizeResult, fromBar: number, toBar: number): string {
  const names = r.tracks.map((t) => song.tracks.find((x) => x.id === t)?.name ?? t).join(', ');
  const parts = [
    `Wrote the harmony on ${names} (${r.created.length ? 'new track' : 'existing track'}), ${barLabel(song, fromBar)} to ${barLabel(song, toBar)}.`,
    `Keys used: ${r.keys.map((k) => `${k.sectionId} ${k.key} (${k.source})`).join(', ')}.`,
  ];
  if (r.dropped) parts.push(`${r.dropped} harmony note${r.dropped === 1 ? '' : 's'} left out (out of range or unplayable).`);
  if (r.overwritten) parts.push(`${r.overwritten} beat${r.overwritten === 1 ? '' : 's'} with notes were overwritten.`);
  return parts.join(' ');
}
