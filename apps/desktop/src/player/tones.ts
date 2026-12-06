/**
 * Sounds offered in the Tracks popover. Song JSON stores the preset name
 * (song-core's INSTRUMENTS); imported files only have a GM program, so a
 * program that is no preset shows as "Original".
 */
import { INSTRUMENTS, type InstrumentName } from '@fretline/song-core';

export interface ToneGroup {
  label: string;
  tones: { name: InstrumentName; label: string }[];
}

export const TONE_GROUPS: ToneGroup[] = [
  {
    label: 'Guitar',
    tones: [
      { name: 'distortion_guitar', label: 'Distortion' },
      { name: 'overdrive_guitar', label: 'Overdrive' },
      { name: 'clean_guitar', label: 'Clean electric' },
      { name: 'jazz_guitar', label: 'Jazz' },
      { name: 'muted_guitar', label: 'Muted electric' },
      { name: 'acoustic_guitar', label: 'Acoustic (steel)' },
      { name: 'nylon_guitar', label: 'Nylon (classical)' },
    ],
  },
  {
    label: 'Bass',
    tones: [
      { name: 'pick_bass', label: 'Pick bass' },
      { name: 'finger_bass', label: 'Finger bass' },
      { name: 'slap_bass', label: 'Slap bass' },
      { name: 'fretless_bass', label: 'Fretless bass' },
      { name: 'acoustic_bass', label: 'Acoustic bass' },
      { name: 'synth_bass', label: 'Synth bass' },
    ],
  },
  {
    label: 'Keys & more',
    tones: [
      { name: 'piano', label: 'Piano' },
      { name: 'electric_piano', label: 'Electric piano' },
      { name: 'organ', label: 'Organ' },
      { name: 'strings', label: 'Strings' },
      { name: 'pad', label: 'Pad' },
      { name: 'synth_lead', label: 'Synth lead' },
    ],
  },
];

/** The preset that plays a GM program, if any. */
export function toneOfProgram(program: number): InstrumentName | null {
  for (const g of TONE_GROUPS) for (const t of g.tones) if (INSTRUMENTS[t.name] === program) return t.name;
  return null;
}

export function toneLabel(program: number): string {
  const name = toneOfProgram(program);
  for (const g of TONE_GROUPS) for (const t of g.tones) if (t.name === name) return t.label;
  return `Original (GM ${program + 1})`;
}
