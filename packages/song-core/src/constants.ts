// Name tables shared by the schema, validator and converter.

export const TRACK_KINDS = ['guitar', 'bass', 'drums', 'keys'] as const;
export type TrackKind = (typeof TRACK_KINDS)[number];

/** Instrument preset → General MIDI program (0-based). */
export const INSTRUMENTS = {
  clean_guitar: 27,
  overdrive_guitar: 29,
  distortion_guitar: 30,
  muted_guitar: 28,
  acoustic_guitar: 25,
  nylon_guitar: 24,
  jazz_guitar: 26,
  finger_bass: 33,
  pick_bass: 34,
  acoustic_bass: 32,
  fretless_bass: 35,
  slap_bass: 36,
  synth_bass: 38,
  piano: 0,
  electric_piano: 4,
  organ: 16,
  synth_lead: 81,
  pad: 89,
  strings: 48,
  drums: -1, // percussion channel
} as const;
export type InstrumentName = keyof typeof INSTRUMENTS;
export const INSTRUMENT_NAMES = Object.keys(INSTRUMENTS) as [InstrumentName, ...InstrumentName[]];

export const DEFAULT_INSTRUMENT: Record<TrackKind, InstrumentName> = {
  guitar: 'distortion_guitar',
  bass: 'pick_bass',
  drums: 'drums',
  keys: 'piano',
};

/** Drum piece name → General MIDI percussion note. */
export const DRUM_PIECES: Record<string, number> = {
  kick: 36,
  snare: 38,
  snareRim: 37,
  hhClosed: 42,
  hhOpen: 46,
  hhPedal: 44,
  tomHigh: 50,
  tomMid: 47,
  tomLow: 45,
  tomFloor: 43,
  ride: 51,
  rideBell: 53,
  crash: 49,
  crash2: 57,
  china: 52,
  splash: 55,
  cowbell: 56,
};

/**
 * Drum lanes for the editor, top to bottom on the staff. Pieces drawn on the same staff line sit next to each
 * other, the more common one first. Every DRUM_PIECES name appears once.
 */
export const DRUM_LANES = [
  'china',
  'crash',
  'splash',
  'hhClosed',
  'hhOpen',
  'crash2',
  'ride',
  'rideBell',
  'cowbell',
  'tomHigh',
  'snare',
  'snareRim',
  'tomMid',
  'tomLow',
  'tomFloor',
  'kick',
  'hhPedal',
] as const;

export type DrumPiece = (typeof DRUM_LANES)[number];

/** Display names for the status line. */
export const DRUM_LANE_NAMES: Record<DrumPiece, string> = {
  china: 'China',
  crash: 'Crash',
  splash: 'Splash',
  hhClosed: 'Hi-hat (closed)',
  hhOpen: 'Hi-hat (open)',
  crash2: 'Crash 2',
  ride: 'Ride',
  rideBell: 'Ride bell',
  cowbell: 'Cowbell',
  tomHigh: 'High tom',
  snare: 'Snare',
  snareRim: 'Snare rim',
  tomMid: 'Mid tom',
  tomLow: 'Low tom',
  tomFloor: 'Floor tom',
  kick: 'Kick',
  hhPedal: 'Hi-hat pedal',
};

/** Technique token → alphaTex note effect (verified against alphaTab 1.9.0). */
export const TECHNIQUES: Record<string, string> = {
  pm: 'pm',
  lr: 'lr',
  h: 'h',
  sl: 'sl',
  ss: 'ss',
  slideInBelow: 'sib',
  slideInAbove: 'sia',
  slideOutDown: 'sod',
  slideOutUp: 'sou',
  v: 'v',
  vw: 'vw',
  g: 'g',
  ac: 'ac',
  hac: 'hac',
  st: 'st',
  nh: 'nh',
  ah: 'ah',
  ph: 'ph',
  th: 'th',
  tap: 'tt',
};

/** Techniques whose target is the next note on the same string. */
export const LEGATO_TECHNIQUES = new Set(['h', 'sl', 'ss']);

export const DYNAMICS = ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff'] as const;

export const BEND_PRESETS = ['quarter', 'half', 'full', '1.5', '2'] as const;
export type BendPreset = (typeof BEND_PRESETS)[number];
/** Bend preset → amount in quarter-tones (4 = whole step). */
export const BEND_AMOUNTS: Record<BendPreset, number> = { quarter: 1, half: 2, full: 4, '1.5': 6, '2': 8 };

export const LIMITS = {
  maxRawBytes: 2 * 1024 * 1024,
  maxExpandedBars: 2000,
  maxTracks: 8,
  maxSections: 64,
  maxDiagnostics: 50,
  bendMaxQuarterTones: 12,
  whammyMin: -48,
  whammyMax: 8,
  pointOffsetMax: 60,
} as const;

export const ID_PATTERNS = {
  track: /^[a-z][a-z0-9-]{0,23}$/,
  section: /^[a-z][a-z0-9-]{0,31}$/,
  pattern: /^[a-z][a-z0-9-]{0,31}$/,
  /** Stable bar ids (docs/22): random, made by the app, never authored by hand. */
  bar: /^[A-Za-z0-9_-]{1,32}$/,
} as const;
