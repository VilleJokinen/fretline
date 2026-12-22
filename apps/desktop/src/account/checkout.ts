// Where to buy and manage plans (docs/31). One constant: the payment provider's pages are set up
// at launch, so this is a placeholder until then. The account id goes along so the purchase lands
// on this account (docs/28, "Polar checkout passes the account id as the external customer id").

/** Placeholder until the store is set up. Ends in a slash; plan pages hang off it. */
export const CHECKOUT_URL = 'https://example.com/checkout/';

/**
 * The query parameter that carries the account id. The sync server's Polar webhook finds the
 * account by the checkout's external customer id (apps/sync/src/billing/polar.ts); check at launch
 * that the store's checkout links take it under this name.
 */
export const ACCOUNT_PARAM = 'customer_external_id';

export type Plan = 'pro' | 'bands';

function page(path: string, accountId: string, base: string): string {
  const u = new URL(path, base);
  u.searchParams.set(ACCOUNT_PARAM, accountId);
  return u.toString();
}

/** The checkout page for `plan`, for this account. */
export function checkoutUrl(plan: Plan, accountId: string, base = CHECKOUT_URL): string {
  return page(plan, accountId, base);
}

/** The page where a subscription (Bands) is changed or cancelled and receipts are found. */
export function manageUrl(accountId: string, base = CHECKOUT_URL): string {
  return page('manage', accountId, base);
}
