// What Bands costs, as the app tells a band starting out (Start a band dialog). Keep in step with
// PRICES in apps/site/src/site.config.ts, which the website shows.

export const CURRENCY = '€';

export const BANDS_PRICE = { yearly: 36, monthly: 4 } as const;

/** "€36 a year (or €4 a month)". */
export const bandsPriceText = (): string => `${CURRENCY}${BANDS_PRICE.yearly} a year (or ${CURRENCY}${BANDS_PRICE.monthly} a month)`;

/** Days a lapsed Bands keeps working, matching the server's grace (docs/29 §7). */
export const BANDS_GRACE_DAYS = 7;

/** True when `bandsUntil` (ms) lets this account make band rooms now. */
export const hasBands = (bandsUntil: number | null, now = Date.now()): boolean =>
  bandsUntil !== null && bandsUntil + BANDS_GRACE_DAYS * 86_400_000 > now;
