// Takes apart what `toAlphaTex` wrote, so that after an edit only the tracks that changed have to be parsed again.

export interface TexTrack {
  /** The track's own lines before its first bar: name, staff, instrument, tuning. */
  header: string;
  /** One line per bar. */
  bars: string;
}

export interface TexParts {
  /** The song's own lines: title, artist, tempo. */
  head: string;
  tracks: TexTrack[];
  /** What the first track's bars say for every track: per bar its meter, tempo, section and repeat signs ('' for none). */
  master: string[];
}

const TRACK = '\n\n\\track ';
const BAR_META = /^(?:\\ts \(\d+ \d+\) |\\tempo \([\d.]+\) |\\section \("(?:[^"\\]|\\.)*"\) |\\ro |\\rc \(\d+\) )+/;
const HEADER_LINE = /^\\(?:track|staff|instrument|articulation|tuning|capo) /;

/** The parts of `toAlphaTex`'s output, or null for any other alphaTex. */
export function texParts(tex: string): TexParts | null {
  if (!tex.startsWith('\\title ') || !tex.endsWith(' |\n')) return null;
  const [head, ...blocks] = tex.split(TRACK);
  if (!blocks.length) return null;
  const tracks: TexTrack[] = [];
  for (const block of blocks) {
    let at = block.indexOf('\n') + 1;
    while (at > 0 && HEADER_LINE.test(block.slice(at, at + 16))) at = block.indexOf('\n', at) + 1;
    if (at <= 0) return null;
    tracks.push({ header: `\\track ${block.slice(0, at)}`, bars: block.slice(at).trimEnd() });
  }
  return { head: head!, tracks, master: tracks[0]!.bars.split('\n').map((line) => BAR_META.exec(line)?.[0] ?? '') };
}

/** One track as a song of its own: its bars get what the first track says for all. Null when the bars don't match up. */
export function soloTex(parts: TexParts, track: number): string | null {
  const t = parts.tracks[track]!;
  let bars = t.bars;
  if (track > 0) {
    const lines = bars.split('\n');
    if (lines.length !== parts.master.length) return null;
    bars = lines.map((line, i) => parts.master[i]! + line).join('\n');
  }
  return `${parts.head}\n\n${t.header}${bars}\n`;
}

/** The parts put together again: the alphaTex they were taken from. */
export const wholeTex = (parts: TexParts): string => `${[parts.head, ...parts.tracks.map((t) => t.header + t.bars)].join('\n\n')}\n`;
