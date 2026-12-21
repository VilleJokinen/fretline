// Pro features and the launch switch (docs/31). The account's signed certificate says whether the
// user owns Pro (docs/28 §5); this module says which features need it. Songs, recordings and the
// free features never do: a locked feature shows an upgrade prompt, and existing takes still play
// and export.

/**
 * The launch switch. While false, every feature is open to everyone and nothing in the app changes.
 * Flip it on launch day, once the production signing key is in `TRUSTED_KEYS` (cert.ts).
 */
export const PRO_GATING_ENABLED = false;

export type ProFeature = 'recording' | 'transcription' | 'wavExport' | 'stats' | 'statsExercises';

export interface ProFeatureInfo {
  /** Short name, for the prompt's title. */
  name: string;
  /** One sentence on what it does. */
  blurb: string;
}

export const PRO_FEATURES: Readonly<Record<ProFeature, ProFeatureInfo>> = {
  recording: {
    name: 'Recording and takes',
    blurb: 'Record yourself over the song, keep takes per track and play them back in the mix.',
  },
  transcription: {
    name: 'Transcription',
    blurb: 'Turn a recorded take into a rough draft tab.',
  },
  wavExport: {
    name: 'WAV export',
    blurb: 'Write every track, the backing tracks and a mix as WAV files.',
  },
  stats: {
    name: 'Practice history and stats',
    blurb: 'See passes, good rates, tempo progress, goals and weak spots for each song.',
  },
  statsExercises: {
    name: 'Exercises from your stats',
    blurb: 'Let Claude read your practice stats and write exercises for your weak spots.',
  },
};

/** The free features, for the upgrade prompt's reassurance line. */
export const FREE_FEATURES =
  'Playing, importing, looping, the speed trainer, count-in, the tab editor and the Claude connection stay free.';

/** Whether `feature` is locked: only when gating is on and the account doesn't own Pro. */
export function proLocked(gating: boolean, pro: boolean): boolean {
  return gating && !pro;
}

/**
 * What the app tells the MCP server (`runtime/plan.json`), so the stats tools can show the same
 * prompt. The server treats a missing file as not gated: nothing changes for older apps.
 */
export interface PlanFile {
  gated: boolean;
  pro: boolean;
}

export function planFile(gating: boolean, pro: boolean): PlanFile {
  return { gated: gating, pro };
}
