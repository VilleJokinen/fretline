// Every public page of the site, for sitemap.xml. Pages are found from src/pages, so a new page is listed
// without touching this file; dynamic routes are expanded from their data.
import { LEGAL_PAGES } from '../site.config.ts';
import { posts } from './posts.ts';

/** `./pages/pricing/compare.astro` → `/pricing/compare/`; null for dynamic routes, endpoints and the 404 page. */
export function routeFromFile(file: string): string | null {
  const m = /^(?:\.|\/src)?\/pages\/(.*)\.astro$/.exec(file);
  if (!m) return null;
  const path = m[1]!;
  if (path.includes('[') || path === '404') return null;
  const clean = path === 'index' ? '' : path.replace(/\/index$/, '');
  return clean ? `/${clean}/` : '/';
}

export function siteRoutes(): string[] {
  const files = Object.keys(import.meta.glob('../pages/**/*.astro'));
  const pages = files.map((f) => routeFromFile(f.replace(/^\.\./, ''))).filter((r): r is string => r !== null);
  const legal = LEGAL_PAGES.map((p) => `/legal/${p.slug}/`);
  const blog = posts()
    .filter((p) => !p.draft)
    .map((p) => `/blog/${p.slug}/`);
  return [...new Set([...pages, ...legal, ...blog])].sort();
}
