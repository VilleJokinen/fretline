# Step 13 — Icon, website and shop pictures

The new icon on the desktop, a home page that shows the coloured song, a clear price page, and new pictures everywhere.

|        |                                                                                     |
| ------ | ----------------------------------------------------------------------------------- |
| Needs  | all steps before it                                                                 |
| Size   | medium                                                                              |
| Target | [icon](img/icon.webp), [site](img/site.webp), [site-pricing](img/site-pricing.webp) |
| Today  | `10-site-home`, `10-site-pricing`                                                   |

![Target: icon](img/icon.webp)

![Target: site](img/site.webp)

![Target: site-pricing](img/site-pricing.webp)

## The vision

Someone who has never heard of the app sees one picture and gets it: a song in colours, a play button, a guitar. The website looks like the app because it is made of the same parts.

## What you see

**Icon:** a guitar pick lying on its side, which is also a play button, in three song colours. No letter and no name in it, so it survives a change of name.
**Home page:** three coloured blocks that read as one sentence ("Write the song together, record your part, practise it until it’s tight."), the real app under them, then Write, Record and Practise with real screens.
**Prices:** Free, Pro once, Bands per year, with what each has and what always stays free.

## Build it like this

1. **Icon:** one source drawing, `src-tauri/app-icon.svg`; the desktop sizes, `public/icons`, both favicons and the touch icon are made from it. At 16 and 24 px a version without gaps smaller than one pixel. The mark without its tile is used in the navigation and on the site.
2. **Website** (`apps/site`): colours and type from the same values as the app, the same buttons. Rebuild `index.astro`, `pricing/`, `download.astro` and `Base.astro` (top and bottom of every page). Guide, help, blog, changelog, press, legal and 404 get the new look through the shared layouts.
3. The part colours are used where a song is shown and in the three blocks, nowhere else.
4. **Pictures:** `site:screenshots`, `site:webp` and `site:og` run against the finished app. New ones for the guide, the read-me, the press page and the Microsoft Store page. Demo songs only, all original.
5. The product name comes from the one place it is defined, as today. Prices come from `site.config.ts`.
6. Help pages and the guide use the new names (Songs, Click, Mute me, Focus, Progress).

## Must still be there

Every page and address, the legal texts word for word, the change log's feed, download buttons for each version, the page descriptions for search engines, dark and light.

## Checks

- The site's build and link check. No text in a picture that is not also in words.
- 375, 768, 1440 px, both themes, no script needed to read.
- The icon in Windows: taskbar, Start, window corner, installer, dark and light.

## Done when

- The first screen of the site shows the app, says what it is, and has one main button.
- No picture anywhere shows the old look.
- It is decided whether a new desktop version goes out.
