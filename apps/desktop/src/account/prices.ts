// What Bands and Pro cost, as the app says it. The numbers are the website's: plans.ts at the repository root.
import { LAUNCH_OFFER, price, PRICES } from '../../../../plans.ts';

export { PRO_ADDS } from '../../../../plans.ts';

/** "€36 a year (or €4 a month)". */
export const bandsPriceText = (): string => `${price(PRICES.bandsYearly)} a year (or ${price(PRICES.bandsMonthly)} a month)`;

/** What Pro costs now, and while that is the launch price, what it costs after it. */
export const proPrice = (launch: boolean = LAUNCH_OFFER): { now: string; later?: string } =>
  launch ? { now: price(PRICES.proLaunch), later: price(PRICES.pro) } : { now: price(PRICES.pro) };

/** Days a lapsed Bands keeps working, matching the server's grace (docs/29 §7). */
export const BANDS_GRACE_DAYS = 7;

/** True when `bandsUntil` (ms) lets this account make band rooms now. */
export const hasBands = (bandsUntil: number | null, now = Date.now()): boolean =>
  bandsUntil !== null && bandsUntil + BANDS_GRACE_DAYS * 86_400_000 > now;
