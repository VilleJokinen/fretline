/**
 * Where Report a problem mails go (docs/29 §5).
 *
 * TODO(domain): PLACEHOLDER. The product name and domain aren't final, so this is an address that
 * can never deliver (`.invalid` is reserved, RFC 2606). Replace it with the real support address
 * before the first paid release. This is the only place it is set.
 */
export const SUPPORT_EMAIL = 'support@example.invalid';

/** True while SUPPORT_EMAIL is still the placeholder (the dialog shows a note in dev builds). */
export const SUPPORT_EMAIL_IS_PLACEHOLDER = SUPPORT_EMAIL.endsWith('.invalid');
