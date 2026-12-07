// Compact text tab of a whole song, for a model to read: one line per track per bar, patterns once.
// Used by critique_song and by the eval's judge and critic.

import type { Beat, Song } from '@fretline/song-core';

/** One beat as `d8.t[6/0pm 5/2]{E5}x4`: duration, dots, t = tuplet, string/fret+techniques, chord, times. */
export function beatText(b: Beat): string {
  let x = `d${b.d}${'.'.repeat(b.dots ?? 0)}${b.tuplet ? `t${b.tuplet.join(':')}` : ''}`;
  if (b.rest) x += 'r';
  if (b.notes) {
    x += `[${b.notes
      .map(
        (n) =>
          `${n.s}/${n.f}${(n.tech ?? []).map((t) => `+${t}`).join('')}${n.tie ? '~' : ''}${n.bend ? `+bend:${JSON.stringify(n.bend)}` : ''}`,
      )
      .join(' ')}]`;
  }
  if (b.drums) x += `(${b.drums.join('+')})`;
  if (b.pitches) x += `<${b.pitches.join(' ')}>`;
  if (b.chord) x += `{${b.chord}}`;
  if (b.pick) x += `^${b.pick}`;
  if (b.times && b.times > 1) x += `x${b.times}`;
  return x;
}

export function renderSong(s: Song): string {
  const out: string[] = [];
  out.push(`Title: ${s.meta.title}. Tempo ${s.tempo}, time ${s.timeSignature.join('/')}, key ${s.key ?? '(none)'}.`);
  if (s.meta.description) out.push(`Description: ${s.meta.description}`);
  if (s.meta.practice) out.push(`Practice: ${JSON.stringify(s.meta.practice)}`);
  for (const t of s.tracks)
    out.push(
      `Track ${t.id}: ${t.kind}, ${t.instrument ?? 'default sound'}${t.tuning ? `, tuning string1→low ${t.tuning.join(' ')}` : ''}${t.capo ? `, capo ${t.capo}` : ''}${t.role ? `, role ${t.role}` : ''}`,
    );
  for (const [id, p] of Object.entries(s.patterns ?? {})) out.push(`Pattern ${id} (${p.kind}): ${p.beats.map(beatText).join(' ')}`);
  out.push(`Arrangement: ${(s.arrangement ?? s.sections.map((x) => x.id)).join(' → ')}`);
  for (const sec of s.sections) {
    out.push(`\n== Section ${sec.id} "${sec.name}"${sec.repeat ? ` ×${sec.repeat}` : ''}`);
    sec.bars.forEach((bar, i) => {
      const extra = [
        bar.tempo && `tempo ${bar.tempo}`,
        bar.timeSignature && `time ${bar.timeSignature.join('/')}`,
        bar.marker && `"${bar.marker}"`,
      ]
        .filter(Boolean)
        .join(', ');
      out.push(`Bar ${i + 1}${extra ? ` (${extra})` : ''}`);
      for (const [tid, e] of Object.entries(bar.tracks ?? {}))
        out.push(`  ${tid}: ${e.pattern ? `pattern ${e.pattern}` : (e.beats ?? []).map(beatText).join(' ')}`);
    });
  }
  return out.join('\n');
}
