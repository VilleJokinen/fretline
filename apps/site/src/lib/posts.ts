// Blog posts for the pages: src/blog/*.md with the site's values filled in (content.ts loadPosts).
import { join } from 'node:path';
import { loadPosts, type Post } from './content.ts';
import { REPO_ROOT } from './repo.ts';
import {
  COPYRIGHT_HOLDER,
  LAUNCH_OFFER,
  LINKS,
  PRICES,
  PRODUCT_NAME,
  SHOW_DRAFTS,
  SITE_URL,
  SUPPORT_EMAIL,
  price,
} from '../site.config.ts';

export const POST_VALUES: Record<string, string> = {
  PRODUCT: PRODUCT_NAME,
  SITE_URL,
  WEB_APP: LINKS.webApp,
  // Not set yet: the post shows {{SUPPORT_EMAIL}}, so an unfinished draft is easy to spot.
  ...(SUPPORT_EMAIL ? { SUPPORT_EMAIL } : {}),
  AUTHOR: COPYRIGHT_HOLDER,
  PRO_PRICE: price(LAUNCH_OFFER ? PRICES.proLaunch : PRICES.pro),
  BANDS_PRICE: price(PRICES.bandsYearly),
};

/** Drafts show in `astro dev` and in builds with SHOW_DRAFTS=1, never in a normal build. */
export function posts(): Post[] {
  // From the repo root, not import.meta.dirname: the build bundles this file elsewhere.
  return loadPosts(join(REPO_ROOT, 'apps/site/src/blog'), POST_VALUES, import.meta.env.DEV || SHOW_DRAFTS);
}

export function formatDate(date: string): string {
  if (!date) return 'Draft';
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}
