/**
 * Keyboard shortcut map. Bindings use KeyboardEvent.code plus modifiers, e.g.
 * "Space", "KeyL", "Shift+ArrowLeft", "Ctrl+KeyB". Action ids are stable: the
 * planned foot-controller mapping reuses them (docs/07).
 */

export const ACTIONS = [
  'playPause',
  'stop',
  'loopToggle',
  'loopStart',
  'loopEnd',
  'loopClear',
  'prevBar',
  'nextBar',
  'prevSection',
  'nextSection',
  'home',
  'speedUp',
  'speedDown',
  'speedUpFine',
  'speedDownFine',
  'countIn',
  'metronome',
  'myPart',
  'cycleView',
  'fretboard',
  'toggleLibrary',
  'toggleMixer',
  'importFile',
  'exportSong',
  'practiceMode',
  'zoomIn',
  'zoomOut',
  'zoomReset',
  'gradeGood',
  'gradeBad',
  'trainer',
  'stats',
  'recordPanel',
  'record',
  'help',
  'palette',
  'editMode',
  'modePlay',
  'modeEdit',
  'modeTracks',
  'newSong',
  'history',
  'solo1',
  'solo2',
  'solo3',
  'solo4',
  'solo5',
  'solo6',
  'solo7',
  'solo8',
  'mute1',
  'mute2',
  'mute3',
  'mute4',
  'mute5',
  'mute6',
  'mute7',
  'mute8',
] as const;

export type Action = (typeof ACTIONS)[number];

export const DEFAULT_SHORTCUTS: Record<Action, string> = {
  playPause: 'Space',
  stop: 'Escape',
  loopToggle: 'KeyL',
  loopStart: 'BracketLeft',
  loopEnd: 'BracketRight',
  loopClear: 'Shift+KeyL',
  prevBar: 'ArrowLeft',
  nextBar: 'ArrowRight',
  prevSection: 'Shift+ArrowLeft',
  nextSection: 'Shift+ArrowRight',
  home: 'Home',
  speedUp: 'ArrowUp',
  speedDown: 'ArrowDown',
  speedUpFine: 'Shift+ArrowUp',
  speedDownFine: 'Shift+ArrowDown',
  countIn: 'KeyC',
  metronome: 'KeyM',
  myPart: 'KeyP',
  cycleView: 'KeyV',
  fretboard: 'KeyF',
  toggleLibrary: 'Ctrl+KeyB',
  toggleMixer: 'KeyX',
  importFile: 'Ctrl+KeyO',
  exportSong: 'Ctrl+Shift+KeyE',
  practiceMode: 'F11',
  zoomIn: 'Ctrl+Equal',
  zoomOut: 'Ctrl+Minus',
  zoomReset: 'Ctrl+Digit0',
  gradeGood: 'KeyG',
  gradeBad: 'KeyB',
  trainer: 'KeyT',
  stats: 'KeyS',
  recordPanel: 'KeyR',
  record: 'Shift+KeyR',
  help: 'F1',
  palette: 'Ctrl+KeyK',
  editMode: 'KeyE',
  modePlay: 'Ctrl+Digit1',
  modeEdit: 'Ctrl+Digit2',
  modeTracks: 'Ctrl+Digit3',
  newSong: 'Ctrl+KeyN',
  history: 'Ctrl+Shift+KeyH',
  solo1: 'Digit1',
  solo2: 'Digit2',
  solo3: 'Digit3',
  solo4: 'Digit4',
  solo5: 'Digit5',
  solo6: 'Digit6',
  solo7: 'Digit7',
  solo8: 'Digit8',
  mute1: 'Shift+Digit1',
  mute2: 'Shift+Digit2',
  mute3: 'Shift+Digit3',
  mute4: 'Shift+Digit4',
  mute5: 'Shift+Digit5',
  mute6: 'Shift+Digit6',
  mute7: 'Shift+Digit7',
  mute8: 'Shift+Digit8',
};

export interface KeyLike {
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** Normalised binding string for an event: modifiers in fixed order Ctrl, Alt, Shift. */
export function bindingOf(e: KeyLike): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(e.code);
  return parts.join('+');
}

/** Normalise a user-written binding ("shift+ctrl+keyb" → "Ctrl+Shift+KeyB"). */
export function normaliseBinding(binding: string): string {
  const parts = binding.split('+').map((p) => p.trim());
  const key = parts.pop() ?? '';
  const mods = new Set(parts.map((p) => p.toLowerCase()));
  const out: string[] = [];
  if (mods.has('ctrl') || mods.has('cmd') || mods.has('meta')) out.push('Ctrl');
  if (mods.has('alt')) out.push('Alt');
  if (mods.has('shift')) out.push('Shift');
  out.push(key.length === 1 ? (/\d/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`) : key);
  return out.join('+');
}

export type Keymap = Map<string, Action>;

/** Build a lookup from bindings to actions. User overrides replace defaults per action. */
export function buildKeymap(overrides: Partial<Record<string, string>> = {}): Keymap {
  const map: Keymap = new Map();
  for (const action of ACTIONS) {
    const binding = overrides[action] ?? DEFAULT_SHORTCUTS[action];
    if (binding) map.set(normaliseBinding(binding), action);
  }
  return map;
}

export function actionFor(map: Keymap, e: KeyLike): Action | undefined {
  return map.get(bindingOf(e));
}

/** Human label for a binding, for tooltips. */
export function bindingLabel(binding: string): string {
  return binding
    .split('+')
    .map((p) =>
      p
        .replace(/^Key/, '')
        .replace(/^Digit/, '')
        .replace('ArrowLeft', '←')
        .replace('ArrowRight', '→')
        .replace('ArrowUp', '↑')
        .replace('ArrowDown', '↓')
        .replace('Slash', '/')
        .replace('BracketLeft', '[')
        .replace('BracketRight', ']')
        .replace('Equal', '=')
        .replace('Minus', '-')
        .replace('Escape', 'Esc')
        .replace('Delete', 'Del')
        .replace('Insert', 'Ins'),
    )
    .join('+');
}

/** The player's shortcuts that keep working in Edit; every other key goes to the editor. */
export const EDIT_PASSTHROUGH = new Set<Action>([
  'playPause',
  'modePlay',
  'modeEdit',
  'modeTracks',
  'help',
  'palette',
  'editMode',
  'newSong',
  'exportSong',
  'history',
  'zoomIn',
  'zoomOut',
  'zoomReset',
  'toggleLibrary',
  'practiceMode',
  'fretboard',
]);

type HasShortcuts = { mode?: string; place?: string; settings: { shortcuts: Partial<Record<string, string>> } };
/** The key an action has now, for people. Empty in Edit for one whose key writes into the tab there. */
export const keyLabel = (app: HasShortcuts, a: Action): string =>
  app.mode === 'edit' && (app.place ?? 'song') === 'song' && !EDIT_PASSTHROUGH.has(a)
    ? ''
    : bindingLabel(app.settings.shortcuts[a] ?? DEFAULT_SHORTCUTS[a]);
/** A button's tooltip: its name and its key. */
export const keyTip = (app: HasShortcuts, label: string, a: Action): string => `${label} (${keyLabel(app, a)})`;

/** Names for the shortcut list in Settings and the cheat sheet (solo/mute 1–8 are described together). */
export const ACTION_LABELS: Partial<Record<Action, string>> = {
  playPause: 'Play / pause',
  stop: 'Stop, return to start (a recording goes on)',
  loopToggle: 'Toggle loop',
  loopStart: 'Loop start at bar',
  loopEnd: 'Loop end at bar',
  loopClear: 'Clear loop',
  prevBar: 'Previous bar',
  nextBar: 'Next bar',
  prevSection: 'Previous section',
  nextSection: 'Next section',
  home: 'Back to the start: of the loop, the song or the take you are recording',
  speedUp: 'Speed +5 %',
  speedDown: 'Speed −5 %',
  speedUpFine: 'Speed +1 %',
  speedDownFine: 'Speed −1 %',
  countIn: 'Count-in',
  metronome: 'Click: a tick on every beat',
  myPart: 'Mute me: the band plays without my part',
  cycleView: 'Next view: Page, Strip or Highway',
  fretboard: 'Fretboard under the tab',
  toggleLibrary: 'Songs: from the song to the pages, and back',
  toggleMixer: 'Mix: mute, solo, volume',
  importFile: 'Import file',
  exportSong: 'Export song: Guitar Pro, MIDI and more',
  practiceMode: 'Focus: only the tab and the controls',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  zoomReset: 'Reset zoom',
  gradeGood: 'Good: the pass went well',
  gradeBad: 'Again: the pass didn’t go well',
  trainer: 'Speed trainer',
  stats: 'Progress: passes, clean speed and goal',
  recordPanel: 'Tracks: record and manage takes',
  record: 'Record the armed track, or stop',
  help: 'Keyboard shortcuts',
  palette: 'Search: songs, parts and things to do',
  editMode: 'Edit mode on or off',
  modePlay: 'Play',
  modeEdit: 'Edit: choose a track to edit',
  modeTracks: 'Tracks: takes, backing audio and mixer',
  newSong: 'New song',
  history: 'Song history: restore an earlier version',
};

/** What an action was called before (docs/38-design.md#words): the search finds that too. */
export const OLD_LABELS: Partial<Record<Action, string>> = {
  toggleLibrary: 'library',
  practiceMode: 'practice mode',
  metronome: 'metronome',
  myPart: 'play along, mute my part',
  stats: 'practice stats',
  cycleView: 'cycle views',
  gradeGood: 'grade pass good',
  gradeBad: 'grade pass bad',
};

/** The same for what has no key: its line in the search, and other words that find it. */
export const OLD_WORDS = {
  Share: 'make shared, invite your band, share as .fretline, send a file',
  'Line up with the tab': 'auto-align',
  'Write it as tab': 'transcribe to tab, transcription',
  'Import audio': 'add audio, backing track, clip, stem',
  'Recording input': 'microphone, interface, channel, level, test your input, punch in',
  Tuner: 'tune, tuning',
  'Test timing': 'calibrate, calibration, latency, offset',
  'Export the mix': 'export wav, export flac, stems, every track',
  'Change tracks and tuning': 'track setup, capo',
  'Change the click volume': 'metronome',
  'Lowest string at the top': "player's view",
};

/** The groups of the shortcut list (components/ShortcutList.svelte): as the app's screens have them, what is used most first. */
export const ACTION_GROUPS: { name: string; actions: Action[] }[] = [
  { name: 'Playing', actions: ['playPause', 'stop', 'home', 'prevBar', 'nextBar', 'prevSection', 'nextSection'] },
  {
    name: 'Loop and practice',
    actions: ['loopToggle', 'loopStart', 'loopEnd', 'loopClear', 'gradeGood', 'gradeBad', 'countIn', 'stats'],
  },
  { name: 'Speed', actions: ['speedUp', 'speedDown', 'speedUpFine', 'speedDownFine', 'trainer'] },
  { name: 'Mix', actions: ['toggleMixer', 'metronome', 'myPart'] },
  { name: 'View', actions: ['cycleView', 'fretboard', 'practiceMode', 'zoomIn', 'zoomOut', 'zoomReset'] },
  { name: 'Tracks', actions: ['recordPanel', 'record'] },
  {
    name: 'Everywhere',
    actions: [
      'toggleLibrary',
      'palette',
      'modePlay',
      'modeEdit',
      'modeTracks',
      'editMode',
      'newSong',
      'importFile',
      'exportSong',
      'history',
      'help',
    ],
  },
];
