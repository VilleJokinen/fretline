import type { APIRoute } from 'astro';
import { atomFeed, feedResponse } from '../../lib/feed.ts';
import { posts } from '../../lib/posts.ts';
import { COPYRIGHT_HOLDER, PRODUCT_NAME, SITE_URL } from '../../site.config.ts';

export const GET: APIRoute = () =>
  feedResponse(
    atomFeed({
      title: `${PRODUCT_NAME} blog`,
      link: `${SITE_URL}/blog/`,
      self: `${SITE_URL}/blog/feed.xml`,
      author: COPYRIGHT_HOLDER,
      entries: posts().map((p) => ({
        url: `${SITE_URL}/blog/${p.slug}/`,
        title: p.title,
        date: p.date,
        html: p.html,
        summary: p.description,
      })),
    }),
  );
