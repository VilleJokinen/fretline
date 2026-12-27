// Pitches in scientific notation (C4 = middle C = MIDI 60) and tuning presets.

const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const PITCH_RE = /^([A-G])(#|b)?(-?\d)$/;

/** "C#2" → 37. Returns null for anything that isn't letter + optional #/b + octave. */
export function parsePitch(p: string): number | null {
  const m = PITCH_RE.exec(p);
  if (!m) return null;
  const midi = 12 * (Number(m[3]) + 1) + LETTERS[m[1]!]! + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
  return midi >= 0 && midi <= 127 ? midi : null;
}

/** 37 → "C#2". Always spelled with sharps. */
export function pitchName(midi: number): string {
  return `${SHARP_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

export const KEYS_RANGE = { min: 21, max: 108 } as const; // A0–C8

/** String counts the validator accepts per kind. */
export const STRING_COUNTS = { guitar: { min: 6, max: 8 }, bass: { min: 4, max: 6 } } as const;

/** Tunings ordered string 1 (highest) → lowest, as in tab and alphaTex. */
export const GUITAR_TUNINGS: Record<string, string[]> = {
  'Standard E': ['E4', 'B3', 'G3', 'D3', 'A2', 'E2'],
  'Eb Standard': ['Eb4', 'Bb3', 'Gb3', 'Db3', 'Ab2', 'Eb2'],
  'Drop D': ['E4', 'B3', 'G3', 'D3', 'A2', 'D2'],
  'Drop C#': ['D#4', 'A#3', 'F#3', 'C#3', 'G#2', 'C#2'],
  'Drop C': ['D4', 'A3', 'F3', 'C3', 'G2', 'C2'],
  'D Standard': ['D4', 'A3', 'F3', 'C3', 'G2', 'D2'],
  'B Standard (7-string)': ['E4', 'B3', 'G3', 'D3', 'A2', 'E2', 'B1'],
};

export const BASS_TUNINGS: Record<string, string[]> = {
  Standard: ['G2', 'D2', 'A1', 'E1'],
  'Eb Standard': ['Gb2', 'Db2', 'Ab1', 'Eb1'],
  'Drop D': ['G2', 'D2', 'A1', 'D1'],
  'D Standard': ['F2', 'C2', 'G1', 'D1'],
  'Drop C#': ['F#2', 'C#2', 'G#1', 'C#1'],
  'Drop C': ['F2', 'C2', 'G1', 'C1'],
  '5-string': ['G2', 'D2', 'A1', 'E1', 'B0'],
  'Eb 5-string': ['Gb2', 'Db2', 'Ab1', 'Eb1', 'Bb0'],
  'Drop A 5-string': ['G2', 'D2', 'A1', 'E1', 'A0'],
  'High C 5-string': ['C3', 'G2', 'D2', 'A1', 'E1'],
};

/** The bass tuning that matches each guitar tuning (same low note, an octave down). */
export const BASS_FOR_GUITAR: Record<string, string> = {
  'Standard E': 'Standard',
  'Eb Standard': 'Eb Standard',
  'Drop D': 'Drop D',
  'Drop C#': 'Drop C#',
  'Drop C': 'Drop C',
  'D Standard': 'D Standard',
  'B Standard (7-string)': '5-string',
};

/** The 5-string bass preset that pairs with each 4-string one. Others fall back to '5-string'. */
const BASS_FIVE_FOR_FOUR: Record<string, string> = {
  Standard: '5-string',
  'Eb Standard': 'Eb 5-string',
  'Drop D': 'Drop A 5-string',
};

/** Bass preset names with the given string count (4 or 5), in list order. */
export function bassPresetNames(strings: 4 | 5): string[] {
  return Object.entries(BASS_TUNINGS)
    .filter(([, t]) => t.length === strings)
    .map(([n]) => n);
}

/**
 * The bass preset to switch to when going to `strings` strings from the named tuning.
 * Keeps the family where there is one (Standard ↔ 5-string); otherwise the plain standard preset.
 */
export function bassPresetFor(name: string | undefined, strings: 4 | 5): string {
  const current = name ? BASS_TUNINGS[name] : undefined;
  if (current?.length === strings) return name!;
  if (strings === 5) return (name && BASS_FIVE_FOR_FOUR[name]) || '5-string';
  const four = Object.entries(BASS_FIVE_FOR_FOUR).find(([, five]) => five === name)?.[0];
  return four ?? 'Standard';
}

/**
 * Index (1-based string number) of the first string that is higher than the string above it,
 * or 0 when the tuning descends correctly. Equal pitches are allowed (unison courses).
 */
export function firstAscendingString(midis: number[]): number {
  for (let i = 1; i < midis.length; i++) if (midis[i]! > midis[i - 1]!) return i + 1;
  return 0;
}

const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

/**
 * A tuning in the words players use, from its MIDI pitches (string 1 first): "E standard", "Drop D", or its notes from the
 * lowest string up when it has no such name. `capo` is said after it.
 */
export function tuningWords(pitches: readonly number[], capo = 0): string {
  const steps = pitches.slice(1).map((p, i) => pitches[i]! - p);
  const low = NAMES[(pitches.at(-1) ?? 0) % 12];
  // From one string down to the next: a bass goes in fourths, a guitar has a third between its second and third string.
  const fourths = (guitar: boolean, s: readonly number[]) => s.every((n, i) => n === (guitar && i === 1 ? 4 : 5));
  const all = (s: readonly number[]) => fourths(true, s) || fourths(false, s);
  const dropped = steps.length > 2 && steps.at(-1) === 7;
  const name =
    steps.length > 2 && all(steps)
      ? `${low} standard`
      : dropped && all(steps.slice(0, -1))
        ? `Drop ${low}`
        : [...pitches]
            .reverse()
            .map((p) => NAMES[p % 12])
            .join(' ');
  return capo ? `${name}, capo ${capo}` : name;
}
