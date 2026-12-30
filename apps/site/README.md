# Product website

Static site for Cloudflare Pages, built with Astro ([ADR-0013](../../docs/adr/0013-astro-for-the-product-site.md)).

```sh
bun run site:dev          # http://localhost:4321
bun run site:build        # writes apps/site/dist/
bun run site:preview      # serves dist/
```

- **Names, links and prices:** `src/site.config.ts` only. Prices and what each plan has come from `plans.ts` at the repository root, which the app uses too. The product name comes from `product-name.ts` at the repository root (a placeholder shows until the final name is set there), the support address from `support-address.ts` at the repository root ([docs/30](../../docs/30-crash-reports.md#setting-the-support-address)); until it is set, pages say so instead of showing an address. The product name, domain, download and checkout URLs and the Mac waiting-list endpoint are placeholders there.
- **Changelog:** generated from the repository's `CHANGELOG.md` at build time (released versions only).
- **Legal pages:** rendered from `legal/*.md` at the repository root; file names are in `LEGAL_PAGES`. A missing file shows "coming soon".
- **Screenshots:** `public/screenshots/`, taken from the browser build. Start it with `bun run dev:web`, then run `bun run site:screenshots` (set `APP_URL` for another address). It also writes WebP copies at full and half width, which pages serve before the PNGs; after replacing a PNG by hand, run `bun run site:webp`.

Cloudflare Pages settings: build command `bun install && bun run site:build`, output directory `apps/site/dist`.
