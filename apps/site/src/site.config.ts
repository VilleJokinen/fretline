/**
 * Everything that changes when the product is named, priced or hosted lives here.
 * Pages read these values; nothing else in the site hard-codes a name, domain, email,
 * URL or price. The name and the support address are the exceptions: the app needs them too, so they
 * are set in product-name.ts and support-address.ts at the repository root.
 */
import { PUBLIC_NAME } from '../../../product-name.ts';

/**
 * The product's name: a placeholder until the app has its final one (product-name.ts), then that. Also
 * replaces the app's working name in the rendered changelog.
 */
export const PRODUCT_NAME: string = PUBLIC_NAME ?? 'Product';

/** The app's working name, as it appears in CHANGELOG.md. Swapped for PRODUCT_NAME on the site. */
export { WORKING_NAME } from '../../../product-name.ts';

/** Canonical origin of the site, without a trailing slash. */
export const SITE_URL = 'https://example.com';

/** The support address, or null until it is set (support-address.ts at the repository root). */
export { SUPPORT_EMAIL } from '../../../support-address.ts';

/** Year shown in the footer's copyright line. */
export const COPYRIGHT_HOLDER = 'Ville Jokinen';

export const LINKS = {
  /** Windows installer on R2 (or a redirect that always points at the latest one). */
  windowsInstaller: 'https://downloads.example.com/latest/windows-x64-setup.exe',
  /** The browser version of the app. */
  webApp: 'https://app.example.com/',
  /** Checkout links, filled in when payments are connected. Empty string = button shows "Coming soon". */
  buyPro: '',
  buyBands: '',
  /**
   * Receives the "Want a Mac app?" form as a normal POST (field: email). Placeholder: no mailing list
   * is connected. Empty string = the form is shown but disabled.
   */
  macWaitlistEndpoint: '',
} as const;

export const CURRENCY = '€';
/** ISO 4217 code of CURRENCY, for structured data. */
export const CURRENCY_CODE = 'EUR';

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
    features: [
      'Everything in Free',
      'Record takes from your audio interface',
      'Export the mix and each track as WAV',
      'Transcribe a take to tab',
      'Practice history and stats: time, clean tempo and progress per section',
      'Exercises built from your practice stats',
    ],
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

/** One row of the detailed plan comparison (/pricing/compare/). `true` = included, a string = included with a note. */
export interface CompareRow {
  feature: string;
  free: boolean | string;
  pro: boolean | string;
  bands: boolean | string;
}

/**
 * The detailed comparison, grouped. DRAFT, like PLANS: keep the two in step, and keep the promises (loop and speed in
 * Free, songs never locked). Source for what is Pro: docs/31-pro.md. Open question: whether Bands includes Pro for the member who pays; until that is decided
 * the Bands column says "With Pro" for Pro features. Bandmates join shared songs with a free account.
 */
export const COMPARISON: { group: string; rows: CompareRow[] }[] = [
  {
    group: 'Write',
    rows: [
      { feature: 'Tab editor: guitar, bass, drums and keys', free: true, pro: true, bands: true },
      { feature: 'Import Guitar Pro, MusicXML and alphaTex', free: true, pro: true, bands: true },
      { feature: 'Export every song as Guitar Pro or MIDI', free: true, pro: true, bands: true },
      { feature: 'Unlimited songs in your own library', free: true, pro: true, bands: true },
      { feature: 'Share a song as a .fretline file', free: true, pro: true, bands: true },
      { feature: 'Optional Claude connection (Windows app)', free: true, pro: true, bands: true },
    ],
  },
  {
    group: 'Play and practise',
    rows: [
      { feature: 'Player with mixer, solo and mute', free: true, pro: true, bands: true },
      { feature: 'Loop any bars or a whole section', free: true, pro: true, bands: true },
      { feature: 'Slow down and speed up', free: true, pro: true, bands: true },
      { feature: 'Count-in and metronome', free: true, pro: true, bands: true },
      { feature: 'Speed trainer', free: true, pro: true, bands: true },
      { feature: 'Daily practice goal and streak', free: true, pro: true, bands: true },
      { feature: 'Practice history and stats per section', free: false, pro: true, bands: 'With Pro' },
      { feature: 'Exercises built from your practice stats', free: false, pro: true, bands: 'With Pro' },
    ],
  },
  {
    group: 'Record',
    rows: [
      { feature: 'Record takes from your audio interface', free: false, pro: true, bands: 'With Pro' },
      { feature: 'Several takes per track, punch-in', free: false, pro: true, bands: 'With Pro' },
      { feature: 'Export the mix and each track as WAV', free: false, pro: true, bands: 'With Pro' },
      { feature: 'Transcribe a take to tab (experimental)', free: false, pro: true, bands: 'With Pro' },
    ],
  },
  {
    group: 'Together',
    rows: [
      { feature: 'Join a bandmate’s shared song', free: 'Free account', pro: true, bands: true },
      { feature: 'Make songs shared and invite your band', free: false, pro: false, bands: true },
      { feature: 'Edit the same song live with your bandmates', free: 'In shared songs', pro: 'In shared songs', bands: true },
      { feature: 'Hear bandmates’ takes in a shared song', free: true, pro: true, bands: true },
      { feature: 'Share your takes with the band', free: false, pro: false, bands: true },
      { feature: 'Version history of shared songs', free: false, pro: false, bands: true },
    ],
  },
  {
    group: 'Account',
    rows: [
      { feature: 'Cloud backup of your own songs (not recordings)', free: false, pro: false, bands: 'For the member who pays' },
      { feature: 'Account needed', free: 'No', pro: 'Free account, sign in once', bands: 'Free account' },
      { feature: 'Works offline', free: true, pro: 'After one sign-in', bands: 'Your own songs; shared songs need a connection' },
      { feature: 'Windows app and browser version', free: true, pro: true, bands: true },
    ],
  },
];

/** Press kit (/press/): the short texts journalists and stores copy. Uses PRODUCT_NAME at render time. */
export const PRESS = {
  oneLiner: 'Tabs, takes and practice for bands.',
  short:
    'A tab editor and practice player your whole band works in at once: write the song together, record your part, practise it until it’s tight.',
  maker: COPYRIGHT_HOLDER,
} as const;

/** Show draft blog posts. Always on in `astro dev`; set SHOW_DRAFTS=1 to include them in a build for a preview. */
export const SHOW_DRAFTS = process.env.SHOW_DRAFTS === '1';

export const NAV = [
  { href: '/', label: 'Home' },
  { href: '/pricing/', label: 'Pricing' },
  { href: '/download/', label: 'Download' },
  { href: '/changelog/', label: 'Changelog' },
  { href: '/help/', label: 'Help' },
] as const;

/**
 * Legal pages, rendered from the repository's top-level legal/ folder at build time. The first file
 * that exists (case-insensitive) wins; with none, the page says "coming soon".
 */
export const LEGAL_PAGES = [
  { slug: 'terms', title: 'Terms of Service', files: ['terms.md', 'terms-of-service.md', 'tos.md'] },
  { slug: 'privacy', title: 'Privacy Policy', files: ['privacy.md', 'privacy-policy.md'] },
  { slug: 'refunds', title: 'Refund Policy', files: ['refunds.md', 'refund-policy.md', 'refund.md'] },
  {
    slug: 'eula',
    title: 'End User Licence Agreement',
    files: ['eula.md', 'end-user-licence-agreement.md', 'end-user-license-agreement.md'],
  },
] as const;

export const SYSTEM_REQUIREMENTS = {
  windows: [
    'Windows 10 or Windows 11, 64-bit',
    'WebView2 runtime (built into Windows 11; the installer adds it on Windows 10 if needed)',
    '4 GB RAM, 300 MB free disk space plus room for your takes',
    'For recording: any audio interface or microphone Windows can see',
  ],
  browser: [
    'A recent Chrome, Edge, Firefox or Safari on macOS, Linux or Windows',
    'For recording: allow microphone access when the browser asks',
  ],
} as const;

export function price(amount: number): string {
  return `${CURRENCY}${amount}`;
}
