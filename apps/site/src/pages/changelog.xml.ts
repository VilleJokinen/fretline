import type { APIRoute } from 'astro';
import { atomFeed, feedResponse } from '../lib/feed.ts';
import { loadChangelog } from '../lib/content.ts';
import { REPO_ROOT } from '../lib/repo.ts';
import { COPYRIGHT_HOLDER, PRODUCT_NAME, SITE_URL, WORKING_NAME } from '../site.config.ts';

export const GET: APIRoute = () => {
  const page = `${SITE_URL}/changelog/`;
  const releases = loadChangelog(REPO_ROOT, WORKING_NAME, PRODUCT_NAME).slice(0, 20);
  return feedResponse(
    atomFeed({
      title: `${PRODUCT_NAME} changelog`,
      subtitle: `New versions of ${PRODUCT_NAME}.`,
      link: page,
      self: `${SITE_URL}/changelog.xml`,
      author: COPYRIGHT_HOLDER,
      entries: releases.map((r) => ({ url: `${page}#${r.id}`, title: `${PRODUCT_NAME} ${r.version}`, date: r.date, html: r.html })),
    }),
  );
};
