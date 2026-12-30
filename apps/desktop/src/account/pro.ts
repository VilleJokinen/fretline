// Pro features and the launch switch (docs/31). The account's signed certificate says whether the
// user owns Pro (docs/28 §5); this module says which features need it. Songs, recordings and the
// free features never do: a locked feature opens the Pro window, and existing takes still play
// and export.

/**
 * The launch switch. While false, every feature is open to everyone and nothing in the app changes.
 * Flip it on launch day, once the production signing key is in `TRUSTED_KEYS` (cert.ts).
 */
export const PRO_GATING_ENABLED = false;

export type ProFeature = 'recording' | 'transcription' | 'wavExport' | 'stats' | 'statsExercises';

export interface ProFeatureInfo {
  /** What the user was about to do: the heading of the Pro window. */
  heading: string;
  /** One sentence on what it does. */
  blurb: string;
}

export const PRO_FEATURES: Readonly<Record<ProFeature, ProFeatureInfo>> = {
  recording: {
    heading: 'Record yourself over the song',
    blurb: 'Keep every take on its track and hear it with the band.',
  },
  transcription: {
    heading: 'Write a take as tab',
    blurb: 'Play it once, and get a first draft of the tab to correct.',
  },
  wavExport: {
    heading: 'Export the mix and each track',
    blurb: 'Every track, the backing tracks and the whole mix as WAV files, for any studio program.',
  },
  stats: {
    heading: 'See how far you have come',
    blurb: 'Your passes, how many were clean, the speed you reached and the parts that still need work, for each song.',
  },
  statsExercises: {
    heading: 'Exercises for your weak spots',
    blurb: 'Claude reads your progress and writes exercises for the parts that need work.',
  },
};

/** The last line of the Pro window. */
export const FREE_FEATURES = 'Playing, looping, slowing down and writing stay free. Your songs and takes are never locked.';

/** Whether Pro features are locked: only when gating is on and the account doesn't own Pro. */
export function proLocked(gating: boolean, pro: boolean): boolean {
  return gating && !pro;
}

/**
 * What the app tells the MCP server in the heartbeat (`plan` in `runtime/app.json`), so the stats
 * tool can show the same prompt. The server treats a missing `plan` as not gated.
 */
export interface PlanFile {
  gated: boolean;
  pro: boolean;
}

export function planFile(gating: boolean, pro: boolean): PlanFile {
  return { gated: gating, pro };
}
