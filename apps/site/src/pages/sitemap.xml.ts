import type { APIRoute } from 'astro';
import { siteRoutes } from '../lib/routes.ts';
import { SITE_URL } from '../site.config.ts';

export const GET: APIRoute = () => {
  const urls = siteRoutes()
    .map((r) => `  <url><loc>${new URL(r, `${SITE_URL}/`).href}</loc></url>`)
    .join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
