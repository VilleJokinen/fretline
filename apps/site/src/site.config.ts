/**
 * Everything that changes when the product is named, priced or hosted lives here.
 * Pages read these values; nothing else in the site hard-codes a name, domain, email,
 * URL or price. Rename the product by changing PRODUCT_NAME and rebuilding.
 */

/** Placeholder until the name is final. Also replaces the app's working name in the rendered changelog. */
export const PRODUCT_NAME = 'Product';

/** The app's current working name, as it appears in CHANGELOG.md. Swapped for PRODUCT_NAME on the site. */
export const WORKING_NAME = 'Fretline';

/** Canonical origin of the site, without a trailing slash. */
export const SITE_URL = 'https://example.com';

export const SUPPORT_EMAIL = 'support@example.com';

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
      'Export tracks and takes as WAV',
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
    ],
  },
];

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
