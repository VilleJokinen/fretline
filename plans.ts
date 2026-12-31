/**
 * What the plans cost and what is in them: THE ONE PLACE. The website (apps/site/src/site.config.ts) and the app
 * (apps/desktop/src/account/prices.ts) both take it from here, so they can't disagree.
 */
export const CURRENCY = '€';

/** Prices in whole euros. LAUNCH_OFFER switches the Pro launch price on and off. */
export const PRICES = {
  pro: 29,
  proLaunch: 24,
  bandsYearly: 36,
  bandsMonthly: 4,
} as const;

export const LAUNCH_OFFER = true;

export interface Plan {
  id: 'free' | 'pro' | 'bands';
  name: string;
  /** Short line under the name. */
  blurb: string;
  features: string[];
}

/** What Pro adds to Free, by the names the app has for its Pro features (apps/desktop/src/account/pro.ts). */
export const PRO_ADDS = {
  recording: 'Record takes from your audio interface',
  wavExport: 'Export the mix and each track as WAV',
  transcription: 'Write a take as tab',
  stats: 'Practice history and stats: time, clean tempo and progress per section',
  statsExercises: 'Exercises built from your practice stats',
} as const;

/**
 * What each plan includes. DRAFT: confirm before launch.
 * Songs are never locked behind a plan, and loop and speed are never paywalled: keep both promises
 * in every version of this list.
 */
export const PLANS: Plan[] = [
  {
    id: 'free',
    name: 'Free',
    blurb: 'Write, play and practise. No account, no time limit.',
    features: [
      'Tab editor for guitar, bass, drums and keys',
      'Import Guitar Pro, MusicXML and alphaTex files',
      'Export every song as Guitar Pro or MIDI',
      'Player with a mixer, solo and mute per track',
      'Loop any bars, slow them down, and count in',
      'Speed trainer: it raises the tempo after each run of good passes',
      'Optional Claude connection: Claude writes and edits songs with you',
      'Windows app and the browser version',
    ],
  },
  {
    id: 'pro',
    name: 'Pro',
    blurb: 'Pay once, keep it. Works offline after one sign-in.',
    features: ['Everything in Free', ...Object.values(PRO_ADDS)],
  },
  {
    id: 'bands',
    name: 'Bands',
    blurb: 'One payment covers the whole band.',
    features: [
      'Hosted shared songs for your band',
      'Edit the same song live with your bandmates',
      'Shared recorded takes everyone can hear',
      'Invite bandmates with a link',
      'Cloud backup of your own songs (not recordings), for the member who pays',
    ],
  },
];

export const price = (amount: number): string => `${CURRENCY}${amount}`;
