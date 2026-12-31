/** What the actions are called, now and before, and how the shortcut list groups them. Not needed by the first screen. */
import type { Action } from './shortcuts.ts';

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
  Share: 'make shared, invite your band, share as .fretline, send a file, start a band, invite link',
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
