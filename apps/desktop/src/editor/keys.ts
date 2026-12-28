/**
 * Edit-mode keymap (tab editor plan, "Keyboard map"). Modelled on Guitar Pro 8. Letters use
 * KeyboardEvent.code like the rest of the app; digits, "+", "-" and "." use KeyboardEvent.key, so
 * they work on any layout (a Finnish keyboard has "+" without Shift).
 */
import type { BeatProps, Bend, DrumPiece, Song, Move, SongInfo, TimeSignature, TrackProps } from '@fretline/song-core';

export type EditCommand =
  /** `hear`: play the beat the caret lands on (Alt+←/→, as in Guitar Pro). */
  | { kind: 'move'; move: Move; hear?: boolean }
  | { kind: 'extend'; move: Move }
  | { kind: 'selectAll' }
  | { kind: 'copy' }
  | { kind: 'cut' }
  | { kind: 'paste' }
  | { kind: 'duplicateSelection' }
  | { kind: 'transpose'; semitones: number }
  | { kind: 'moveString'; dir: -1 | 1 }
  | { kind: 'loopSelection' }
  | { kind: 'askClaude' }
  | { kind: 'digit'; digit: number }
  /** A click on the fretboard panel: this fret on this string at the caret's beat (again: remove it). */
  | { kind: 'fretAt'; string: number; fret: number }
  /** A piece of the drum kit on the toolbar: a hit on it at the caret's beat (again: take it away). */
  | { kind: 'drumAt'; piece: DrumPiece }
  | { kind: 'dead' }
  | { kind: 'deleteNote' }
  | { kind: 'deleteBeat' }
  | { kind: 'insertRest' }
  /** Insert mode on or off (Shift+Insert): typing on a note inserts a beat instead of overwriting. */
  | { kind: 'insertMode' }
  | { kind: 'rest' }
  | { kind: 'longer' }
  | { kind: 'shorter' }
  | { kind: 'duration'; d: number }
  | { kind: 'dot' }
  | { kind: 'triplet' }
  | { kind: 'tie' }
  | { kind: 'tech'; token: string }
  | { kind: 'bend' }
  /** Open the bend picker (Shift+B, or a click on Bend). */
  | { kind: 'bendPicker' }
  /** A bend chosen in the picker; null clears it. */
  | { kind: 'setBend'; bend: Bend | null }
  | { kind: 'beatProps'; props: BeatProps }
  | { kind: 'inspector' }
  | { kind: 'insertBar'; where: 'before' | 'after' }
  | { kind: 'duplicateBar' }
  | { kind: 'deleteBar' }
  | { kind: 'barTempo'; bpm: number | null }
  | { kind: 'barMarker'; text: string | null }
  | { kind: 'timeSignature'; ts: TimeSignature | null }
  | { kind: 'songInfo'; info: SongInfo }
  | { kind: 'songTempo'; bpm: number }
  | { kind: 'songTimeSignature'; ts: TimeSignature }
  | { kind: 'addSection' }
  | { kind: 'renameSection'; name: string }
  | { kind: 'sectionRepeat'; times: number | null }
  | { kind: 'duplicateSection'; mode: 'after' | 'unique' }
  | { kind: 'playSectionAgain' }
  | { kind: 'moveSection'; dir: -1 | 1 }
  | { kind: 'removeSection' }
  | { kind: 'addTrack'; trackKind: 'guitar' | 'bass' | 'drums' | 'keys' }
  | { kind: 'removeTrack'; trackId: string }
  | { kind: 'trackProps'; trackId: string; props: TrackProps }
  | { kind: 'retune'; trackId: string; tuning: string[]; keep: 'frets' | 'pitches'; name?: string }
  | { kind: 'editTrack'; trackId: string }
  /** Put in a song the Harmonize dialog made (harmonizeLine's result), as one undo step. */
  | { kind: 'harmonize'; song: Song; firstChangedBar: number; message?: string }
  | { kind: 'undo' }
  | { kind: 'redo' }
  | { kind: 'exit' };

/** What only moves, opens or copies, and undo: every other command writes in the song, or changes what typing does. */
const HARMLESS = new Set<EditCommand['kind']>([
  'move',
  'extend',
  'selectAll',
  'copy',
  'loopSelection',
  'askClaude',
  'bendPicker',
  'inspector',
  'undo',
  'redo',
  'exit',
]);
export const writes = (cmd: EditCommand): boolean => !HARMLESS.has(cmd.kind);

export interface EditKey {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** Letter key → technique token (Guitar Pro's letters where they exist). */
export const TECH_KEYS: Record<string, string> = {
  KeyP: 'pm',
  KeyH: 'h',
  KeyS: 'sl',
  KeyV: 'v',
  KeyI: 'lr',
  KeyO: 'g',
  KeyN: 'nh',
  KeyA: 'ac',
};

const DURATION_BY_DIGIT = [1, 2, 4, 8, 16, 32, 64];

export function editCommandFor(e: EditKey): EditCommand | null {
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && !e.altKey) {
    if (e.code === 'KeyZ') return { kind: e.shiftKey ? 'redo' : 'undo' };
    if (e.code === 'KeyY') return { kind: 'redo' };
    // Bars, as in Guitar Pro: Ctrl+Insert inserts a bar before the caret's, Ctrl+Delete deletes it.
    if (e.code === 'Insert') return { kind: 'insertBar', where: e.shiftKey ? 'after' : 'before' };
    if (e.code === 'Delete') return { kind: 'deleteBar' };
    if (e.code === 'ArrowLeft') return { kind: e.shiftKey ? 'extend' : 'move', move: 'prevBar' };
    if (e.code === 'ArrowRight') return { kind: e.shiftKey ? 'extend' : 'move', move: 'nextBar' };
    // Transpose: Ctrl+↑/↓ by a semitone, Ctrl+Shift+↑/↓ by an octave.
    if (e.code === 'ArrowUp') return { kind: 'transpose', semitones: e.shiftKey ? 12 : 1 };
    if (e.code === 'ArrowDown') return { kind: 'transpose', semitones: e.shiftKey ? -12 : -1 };
    // Ask Claude about the selection: copies a prompt that points Claude at get_selection.
    if (e.shiftKey && e.code === 'KeyC') return { kind: 'askClaude' };
    if (e.shiftKey && e.code === 'KeyD') return { kind: 'duplicateBar' };
    if (e.shiftKey) return null;
    if (e.code === 'KeyL') return { kind: 'loopSelection' };
    if (e.code === 'KeyA') return { kind: 'selectAll' };
    if (e.code === 'KeyC') return { kind: 'copy' };
    if (e.code === 'KeyX') return { kind: 'cut' };
    if (e.code === 'KeyV') return { kind: 'paste' };
    if (e.code === 'KeyD') return { kind: 'duplicateSelection' };
    return null;
  }
  if (e.altKey) {
    // Alt+↑/↓: the same pitch on the next string up or down.
    if (e.code === 'ArrowUp') return { kind: 'moveString', dir: -1 };
    if (e.code === 'ArrowDown') return { kind: 'moveString', dir: 1 };
    // Alt+←/→: step a beat and hear it.
    if (e.code === 'ArrowLeft') return { kind: 'move', move: 'prevBeat', hear: true };
    if (e.code === 'ArrowRight') return { kind: 'move', move: 'nextBeat', hear: true };
    const m = /^Digit([1-7])$/.exec(e.code);
    return m ? { kind: 'duration', d: DURATION_BY_DIGIT[Number(m[1]) - 1]! } : null;
  }
  if (e.shiftKey) {
    // Shift+arrows extend the selection: beats left and right, Home/End to the bar's ends.
    const ext: Record<string, Move> = { ArrowLeft: 'prevBeat', ArrowRight: 'nextBeat', Home: 'barStart', End: 'barEnd' };
    if (ext[e.code]) return { kind: 'extend', move: ext[e.code]! };
    if (e.code === 'KeyB') return { kind: 'bendPicker' };
    if (e.code === 'Insert') return { kind: 'insertMode' };
  }
  switch (e.code) {
    case 'ArrowLeft':
      return { kind: 'move', move: 'prevBeat' };
    case 'ArrowRight':
      return { kind: 'move', move: 'nextBeat' };
    case 'ArrowUp':
      return { kind: 'move', move: 'stringUp' };
    case 'ArrowDown':
      return { kind: 'move', move: 'stringDown' };
    case 'Home':
      return { kind: 'move', move: 'barStart' };
    case 'End':
      return { kind: 'move', move: 'barEnd' };
    case 'Delete':
    case 'Backspace':
      return { kind: e.shiftKey ? 'deleteBeat' : 'deleteNote' };
    case 'Insert':
      return { kind: 'insertRest' };
    case 'Escape':
      return { kind: 'exit' };
    case 'Enter':
    case 'NumpadEnter':
      return { kind: 'inspector' };
    case 'KeyR':
      return { kind: 'rest' };
    case 'KeyL':
      return { kind: 'tie' };
    case 'KeyT':
      return { kind: 'triplet' };
    case 'KeyB':
      return { kind: 'bend' };
    case 'KeyX':
      return { kind: 'dead' };
    case 'NumpadAdd':
      return { kind: 'longer' };
    case 'NumpadSubtract':
      return { kind: 'shorter' };
    case 'NumpadDecimal':
      return { kind: 'dot' };
  }
  if (TECH_KEYS[e.code] && !e.shiftKey) return { kind: 'tech', token: TECH_KEYS[e.code]! };
  if (/^[0-9]$/.test(e.key)) return { kind: 'digit', digit: Number(e.key) };
  if (e.key === '+') return { kind: 'longer' };
  if (e.key === '-') return { kind: 'shorter' };
  if (e.key === '.') return { kind: 'dot' };
  return null;
}

/** Two digits typed within this window make one fret (1, 2 → 12), as in Guitar Pro. */
export const TWO_DIGIT_MS = 600;
