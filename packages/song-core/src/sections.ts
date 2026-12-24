// The arithmetic of the section map: where a song's sections are in what is played, and how much of the
// time each takes. The player has the played bars from alphaTab and a summary from `expand`; both come
// here, so that a song looks the same in a list and when it is open.

export interface SectionRange {
  name: string;
  /** Played bar indices, inclusive, over all passes. */
  firstBar: number;
  lastBar: number;
  /** Which occurrence of this name this is (1-based), for labels like "Riff 2" ({@link partName}). */
  occurrence: number;
  /** Back-to-back repeats of the same section (a "Riff ×4") are one range with several repeats. */
  repeats: number;
  /** Bars in one pass. */
  repeatBars: number;
}

/** The sections of a song from its played bars: the section's name where one starts, else null. */
export function sectionRanges(starts: readonly (string | null)[]): SectionRange[] {
  const sections: SectionRange[] = [];
  const seen = new Map<string, number>();
  starts.forEach((name, index) => {
    if (!name) return;
    const prev = sections[sections.length - 1];
    if (prev) prev.lastBar = index - 1;
    // A pass of the same section starting exactly where the next pass is due.
    const repeatLen = prev ? (prev.repeats === 1 ? index - prev.firstBar : prev.repeatBars) : 0;
    if (prev && prev.name === name && index === prev.firstBar + repeatLen * prev.repeats) {
      prev.repeatBars = repeatLen;
      prev.repeats++;
    } else {
      const occurrence = (seen.get(name) ?? 0) + 1;
      seen.set(name, occurrence);
      sections.push({ name, firstBar: index, lastBar: index, occurrence, repeats: 1, repeatBars: 1 });
    }
  });
  const last = sections[sections.length - 1];
  if (last) last.lastBar = starts.length - 1;
  for (const sec of sections) if (sec.repeats === 1) sec.repeatBars = sec.lastBar - sec.firstBar + 1;
  return sections;
}

/**
 * What a part is called, everywhere a part is named: "Bridge" when the song has one, else "Verse 2" for the second
 * verse. Where that would read as another name ("Verse 1 2", or a part written as "Verse 2") it is "Verse 1 (2)".
 */
export function partName(sections: readonly SectionRange[], index: number): string {
  const s = sections[index];
  if (!s) return '';
  const same = sections.filter((x) => x.name === s.name).length;
  if (same < 2) return s.name;
  const taken =
    /\d\s*$/.test(s.name) ||
    sections.some((x) => x.name !== s.name && x.name.startsWith(s.name) && /^\s\d+$/.test(x.name.slice(s.name.length)));
  return taken ? `${s.name} (${s.occurrence})` : `${s.name} ${s.occurrence}`;
}

/** {@link partName} with how often the part is played in a row: "Riff ×4". */
export function partLabel(sections: readonly SectionRange[], index: number): string {
  const s = sections[index];
  return s && s.repeats > 1 ? `${partName(sections, index)} ×${s.repeats}` : partName(sections, index);
}

/** One stretch of the section map: a section, or the unmarked bars before the first one (`sectionIndex` -1). */
export interface SectionSpan {
  sectionIndex: number;
  firstBar: number;
  lastBar: number;
  /** Share of the song's played time, 0..1. */
  start: number;
  end: number;
}

/** Sections to scale in played time. `ends` is when each played bar ends, in ms from the start. */
export function spansOf(sections: readonly SectionRange[], ends: readonly number[]): SectionSpan[] {
  const total = ends[ends.length - 1] ?? 0;
  if (total <= 0) return [];
  const at = (bar: number) => (bar < 0 ? 0 : ends[bar]! / total);
  const span = (sectionIndex: number, firstBar: number, lastBar: number): SectionSpan => ({
    sectionIndex,
    firstBar,
    lastBar,
    start: at(firstBar - 1),
    end: at(lastBar),
  });
  const lead = sections[0]?.firstBar ?? ends.length;
  return [...(lead > 0 ? [span(-1, 0, lead - 1)] : []), ...sections.map((s, i) => span(i, s.firstBar, s.lastBar))];
}
