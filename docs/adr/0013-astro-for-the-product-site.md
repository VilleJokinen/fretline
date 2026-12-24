# ADR-0013 — Astro for the product website

- **Status:** accepted
- **Date:** 2026-12-21

## Context

Downloads and sales move from GitHub to our own website on Cloudflare: Pages serves the site, R2 serves the installers, Polar takes payments later. GitHub Pages is out: GitHub's terms don't allow running a business there.

The site is a handful of mostly static pages (home, pricing, download, changelog, help, four legal pages). Two of them come from repository files at build time: the changelog from `CHANGELOG.md`, the legal pages from Markdown in `legal/`. It must be fast on phones, accessible, look like the app, and need no server. The product name, domain, support address, download links and prices are not final, so they must live in one place and the build must pick them up everywhere.

## Decision

Build the site with **Astro** (static output) in `apps/site`. Pages are `.astro` files with scoped CSS and no client JavaScript. All names, URLs and prices come from `apps/site/src/site.config.ts`. A small build-time module (`src/lib/content.ts`, using `marked`) reads `CHANGELOG.md` and `legal/*.md`. `bun run site:build` writes `apps/site/dist/`, which Cloudflare Pages serves as is (`public/_headers` sets security and cache headers).

Screenshots are taken from the real browser build by `apps/site/scripts/screenshots.ts` (Playwright), so they can be retaken after a UI change or the rename.

## Alternatives considered

| Option                                    | Pros                                                                                                                                                             | Cons                                                                                                                                                                                                  |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Astro, static** (chosen)                | Ships HTML and CSS only, no JS unless a page asks; file-based routing; reads files at build time; can host Svelte components later if a page needs interactivity | One more framework in the repo; Astro 7 wants Node ≥ 22.23.4, so the scripts run it on Bun (`bun --bun astro`)                                                                                        |
| Vite + Svelte (as the app)                | Same stack as the app                                                                                                                                            | A single-page app by default: an empty HTML shell until JS runs, which is worse for search, link previews and slow phones. Prerendering several pages and Markdown needs SvelteKit or custom plumbing |
| SvelteKit with the static adapter         | Svelte throughout, prerenders                                                                                                                                    | Heavier: router, hydration and a client runtime for pages that are text and images                                                                                                                    |
| Hand-written HTML plus a Bun build script | No framework at all                                                                                                                                              | Re-implements layouts, routing, dev server and asset hashing; harder for anyone else to edit                                                                                                          |

## Consequences

- The site is plain static files: any host works, and Cloudflare Pages needs only the build command and the output folder. No deploy is wired up yet, and no CI job builds it (CI minutes are limited); `bun run typecheck` runs `astro check`.
- Renaming the product is a one-line change in `site.config.ts` plus re-running `bun run site:screenshots`. The changelog's working name is replaced on the way in, whole words only.
- A legal page shows "coming soon" until its file exists in `legal/` (file names listed in `LEGAL_PAGES`).
- The site copies the app's theme tokens by hand (`src/styles/global.css`). The light theme's accent is a shade darker than the app's so body-size text and buttons reach 4.5:1.
