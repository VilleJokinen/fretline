# Product website

Static site for Cloudflare Pages, built with Astro ([ADR-0013](../../docs/adr/0013-astro-for-the-product-site.md)).

```sh
bun run site:dev          # http://localhost:4321
bun run site:build        # writes apps/site/dist/
bun run site:preview      # serves dist/
```

- **Names, links and prices:** `src/site.config.ts` only. Prices and what each plan has come from `plans.ts` at the repository root, which the app uses too. The product name comes from `product-name.ts` at the repository root (a placeholder shows until the final name is set there), the support address from `support-address.ts` at the repository root ([docs/30](../../docs/30-crash-reports.md#setting-the-support-address)); until it is set, pages say so instead of showing an address. The product name, domain, download and checkout URLs and the Mac waiting-list endpoint are placeholders there.
- **Colours and typeface:** the app's own ([docs/38](../../docs/38-design.md)). `src/lib/theme.ts` reads the colours from the app's theme at build time and `src/styles/global.css` loads the app's font files, so a change there reaches the site. Don't write a colour in a page: use the names (`--ink`, `--dim`, `--page`). The visitor's system picks dark or light.
- **Header and footer:** `NAV` and `FOOTER_NAV` in `src/site.config.ts`. What isn't in the header has to be in the footer.
- **Icon and mark:** `public/favicon.svg`, `icon.svg`, `mark.svg` and `apple-touch-icon.png` are written by `bun run icons:app` ([docs/38](../../docs/38-design.md)); don't edit them.
- **Changelog:** generated from the repository's `CHANGELOG.md` at build time (released versions only).
- **Legal pages:** rendered from `legal/*.md` at the repository root; file names are in `LEGAL_PAGES`. A missing file shows "coming soon".
- **Screenshots:** `bun run site:screenshots` makes every picture of the app: `public/screenshots/`, the ones in the root README (`docs/img/`) and the Microsoft Store's ([apps/desktop/msix/store-listing](../desktop/msix/store-listing/README.md)). It builds the app and starts it by itself, with made-up songs, people and takes, and with a clock that stands still, so the same app gives the same pictures, but for a few pixels at the edge of a name in Focus. The band in them needs the sync server, which it starts too. A word after the command makes only the pictures with that word in their name (`bun run site:screenshots phone`). What is in a picture is set in `scripts/screenshots.ts`; the songs and the people come from `apps/desktop/scripts/design-shots/`. It also writes WebP copies at the full and half width of each PNG, which pages serve before the PNGs (`Shot.astro` takes the size from the file); after replacing a PNG by hand, run `bun run site:webp`. Look at the new pictures against their texts for people who can't see them (`alt`).
- **Link previews:** `public/og/`, made by `bun run site:og` in the app's colours, typeface and mark. The texts are in `scripts/og-images.ts`. It also makes the Store page's wide picture.

Cloudflare Pages settings: build command `bun install && bun run site:build`, output directory `apps/site/dist`.
