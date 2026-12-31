/** Pitches as people say them: "Eb4" is E♭, "F#2" is F♯. */
export const noteName = (pitch: string): string =>
  pitch
    .replace(/-?\d+$/, '')
    .replace('#', '♯')
    .replace(/b$/, '♭');

/** How many strings a tuning has to choose from here; another number is a tuning by hand. */
export const stringCounts = (tunings: Record<string, string[]>): number[] =>
  [...new Set(Object.values(tunings).map((t) => t.length))].sort((a, b) => a - b);
