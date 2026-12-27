/**
 * The search (Ctrl+K, docs/07): one list over the open song's parts, the songs, and everything there is to do.
 * Pure ranking so it is testable without the UI.
 */
import { fuzzyScore } from '../library/library.ts';
import type { MenuIcon } from '../menus/menu.ts';
import type { Action } from '../shortcuts/shortcuts.ts';

interface Row {
  label: string;
  /** Its key, or whose song it is. */
  hint?: string;
  /** Other words it is found by: an older name, what it is for. */
  also?: string;
}
export type PaletteItem = Row &
  (
    | { kind: 'action'; id: Action }
    | { kind: 'song'; id: string }
    /** A part of the open song: `label` is its name, on its `color`. */
    | { kind: 'section'; id: number; color: string }
    /** An editor command (index into EDIT_PALETTE), listed only in Edit mode. */
    | { kind: 'edit'; id: number }
    /** Something else the app does, that has no key of its own. */
    | { kind: 'do'; id: string; icon: MenuIcon; run: () => void }
  );

export const GROUPS = ['In this song', 'Songs', 'Do'] as const;
export type Group = (typeof GROUPS)[number];
const GROUP_OF = { section: 0, song: 1, edit: 2, action: 2, do: 2 } as const;
export const groupOf = (item: PaletteItem): Group => GROUPS[GROUP_OF[item.kind]];

export const PALETTE_LIMIT = 40;
/** So many songs before anything is typed, or there would be nothing else to see. */
const SONGS_AT_REST = 5;
const DIRECT = 500;

const words = (i: PaletteItem) => `${i.kind === 'section' ? 'Loop ' : ''}${i.label} ${i.hint ?? ''} ${i.also ?? ''}`;

/**
 * Items matching `query`, group by group and best first in each. Scattered letters only count when nothing has the words as
 * they were typed. An empty query lists everything there is room for.
 */
export function rankPalette(query: string, items: readonly PaletteItem[], limit = PALETTE_LIMIT): PaletteItem[] {
  const q = query.trim();
  let songs = 0;
  const hits = items
    .map((item, i) => ({ item, i, g: GROUP_OF[item.kind] as number, s: q ? fuzzyScore(q, words(item)) : 0 }))
    .filter((r) => r.s >= 0 && (q || r.item.kind !== 'song' || ++songs <= SONGS_AT_REST));
  const direct = hits.filter((r) => r.s > DIRECT);
  return (direct.length ? direct : hits)
    .sort((a, b) => a.g - b.g || b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map((r) => r.item);
}

/** What else finds a part of the song: its bar, and "Verse (2)", as the second verse was once written. */
export const partWords = (name: string, firstBar: number): string => `bar ${firstBar + 1} ${name.replace(/ (\d+)$/, ' ($1)')}`;

/** A drawing for every action: a group of lines has one each or none has. */
export const ACTION_ICONS: Partial<Record<Action, MenuIcon>> = {
  playPause: 'play',
  stop: 'pause',
  loopToggle: 'loop',
  loopStart: 'loopStart',
  loopEnd: 'loopEnd',
  loopClear: 'loop',
  prevBar: 'loopStart',
  nextBar: 'loopEnd',
  prevSection: 'loopStart',
  nextSection: 'loopEnd',
  home: 'loopStart',
  speedUp: 'tempo',
  speedDown: 'tempo',
  speedUpFine: 'tempo',
  speedDownFine: 'tempo',
  countIn: 'tempo',
  metronome: 'tempo',
  myPart: 'mute',
  cycleView: 'article',
  fretboard: 'fretboard',
  toggleLibrary: 'notes',
  toggleMixer: 'sliders',
  importFile: 'import',
  exportSong: 'export',
  practiceMode: 'eye',
  zoomIn: 'add',
  zoomOut: 'eye',
  zoomReset: 'eye',
  gradeGood: 'star',
  gradeBad: 'history',
  trainer: 'up',
  stats: 'star',
  recordPanel: 'waveform',
  record: 'waveform',
  help: 'keyboard',
  editMode: 'edit',
  modePlay: 'play',
  modeEdit: 'edit',
  modeTracks: 'waveform',
  newSong: 'add',
  history: 'history',
};
