/**
 * The support address: THE ONE PLACE it is set. The app (Settings → About and updates), the website, the legal
 * pages, the launch post and the Claude plugin all read it from here.
 *
 * To set it: put a mailbox you can read below, run `bun test support-address`, and release the app and
 * the site. Until then it is a placeholder that can never deliver (`.invalid` is reserved, RFC 2606):
 * the app hides its mail buttons and the site says support isn't set up yet (docs/30 §5).
 */
const ADDRESS = 'support@example.invalid';

/** Reserved names that can't be anyone's mailbox (RFC 2606), and anything that isn't one plain address. */
export function isPlaceholderAddress(address: string): boolean {
  return (
    !/^[^\s@<>?&,;:"]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(address) ||
    /(@|\.)example\.(com|net|org)$/i.test(address) ||
    /\.(invalid|example|test|localhost)$/i.test(address)
  );
}

/** The support address, or null while it is still the placeholder. Show no address or mail link then. */
export const SUPPORT_EMAIL: string | null = isPlaceholderAddress(ADDRESS) ? null : ADDRESS;
