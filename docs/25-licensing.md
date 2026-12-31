# 25 — Licensing: can Fretline be sold?

Status: research (2026-12-16). Docs only, no code. **This is not legal advice.** It is an engineering audit of what the repository ships, so a lawyer has less to dig for. The last section lists what a lawyer should confirm.

## Bottom line

- **Yes, you can sell Fretline today, as GPL software.** Nothing Fretline ships forbids commercial distribution. Every runtime dependency is permissive (MIT, Apache-2.0, BSD, ISC, Zlib) or weak copyleft (MPL-2.0, LGPL inside Bun), and all of them are GPLv3-compatible. What the GPL does not let you do is stop buyers from sharing the binary or the source: you sell convenience (signed installers, updates, support, hosted sync), not exclusivity.
- **You can also sell it under a proprietary licence (or dual-license it), because you hold the copyright alone.** All 183 PRs and every commit on `main` are yours; nobody outside has contributed code, and no third-party GPL code is copied in. No dependency would stop a closed version either. Versions already published under GPL stay GPL forever, so anyone may fork them.
- **One item was a real problem for any paid version: the optional guitar-fl transcription model** (Settings > General > Experimental). Its weights are tagged MIT, but it was trained on MAESTRO (CC BY-NC-SA 4.0) and on François Leduc's commercially sold transcriptions, and the app's own Settings text said that data "only allows non-commercial use". **Resolved (Unreleased): removed from the app** (docs/19, "Removed"); Basic Pitch is the only transcription model.
- **Compliance gaps exist today, even for free releases:** the installer ships no third-party notices file and no GPL text or source pointer, and the Basic Pitch `NOTICE` (Apache-2.0 §4(d)) is compiled into the binary without its notice. Fix these before charging money, since paid releases attract more scrutiny.

### Must replace or ask permission for

| Item | Why | Action |
|---|---|---|
| ~~guitar-fl model (optional download, our GitHub release `transcribe-model-guitar-fl-b7bec65`)~~ | Trained on non-commercial data; paid distribution is commercial use | **Done: removed from the app.** Delete the GitHub pre-release by hand so the file is no longer distributed |
| alphaTab attribution mark | Must stay visible in rendered scores (with more than 10 bars or 2 tracks) | Never hide or crop "♪ alphaTab.net"; ask the maintainers for an alternative credit if wanted. No paid removal exists |
| "Fretline" name | No trademark clearance done | Search EUIPO/TMview and USPTO before spending on branding; "Fretlight" (LED guitars) is a known, similar mark |

Nothing else needs replacing. Two low risks are explained below: the provenance of the default SONiVOX SoundFont and of the GeneralUser GS samples.

## 1. Fretline's own licence and copyright

- `LICENSE` is GPL-3.0; every `package.json` and `Cargo.toml` says `GPL-3.0-or-later`.
- Git history on `main`: 49 commits authored by Ville, 1 authored as `Claude <noreply@anthropic.com>` (d3b3ca9, UI tweaks, made by a Claude Code session at Ville's request). GitHub contributors: VilleJokinen, plus the `claude` account for that commit. All 183 PRs were opened by VilleJokinen. No issues or PRs from anyone else.
- No code copied from other projects: no third-party copyright headers or "ported from" notes in `apps/` or `packages/`. YourMT3 (GPL-3.0) is only downloaded by the eval scripts in `apps/desktop/scripts/transcribe-eval/heavy/` and never shipped.
- The bundled demo songs (`packages/fixtures/valid/`) are original (written by Claude or as test fixtures), and `CONTRIBUTING.md` bans transcriptions of copyrighted songs.
- There is no copyright line anywhere (`README.md`, `LICENSE`, About screen). Add "Copyright © 2026 Ville Jokinen" to the README and the app's About text; it costs nothing and records who owns it.

**AI-written code.** Most of Fretline was written by Claude Code sessions under Ville's direction. Anthropic's terms give the user the rights Anthropic has in outputs, so there is no other owner. But EU law (originality = the author's own intellectual creation) and the US Copyright Office both treat purely machine-generated material as unprotected, so some of the code may carry no copyright at all. For selling under GPL this changes nothing. For a proprietary licence it means a copier might argue parts are free to take. A lawyer should say how much human selection, direction and editing counts here.

**What the GPL allows.** Selling copies, charging any price, selling support or hosted services. It requires that each buyer gets the Corresponding Source (a link to the exact tag is enough under GPLv3 §6(d) if it stays up), the GPL text, and the same freedoms to share and modify. You cannot add "no redistribution" terms to a GPL build.

**App stores.** Microsoft Store and itch.io / Gumroad / own site are fine with GPL. Apple's Mac App Store terms are widely held to conflict with the GPL's no-further-restrictions rule. As sole copyright holder you can publish your own code there anyway (no one else can complain), and the dependencies are all permissive or MPL, so this is workable but worth a lawyer's look.

## 2. Runtime dependencies

Checked from `bun.lock` (walking the production dependency tree of `apps/desktop`, `packages/mcp-server`, `packages/song-core`, `apps/sync`) and `Cargo.lock` with `cargo-license 0.7` (`--avoid-dev-deps --avoid-build-deps`, all targets). Dev-only tools (TypeScript, ESLint, Playwright, Vite, Tauri CLI, mcpb) are not shipped and don't matter.

### JavaScript shipped in the app or the MCP server

| Package | Licence | Notes |
|---|---|---|
| `@coderline/alphatab` 1.9.0 | MPL-2.0 | See §5 |
| `spessasynth_lib` 4.4.12, `spessasynth_core` 4.4.15 | Apache-2.0 | See §5 |
| `svelte` runtime (compiled into the bundle) | MIT | |
| `@tauri-apps/api` | Apache-2.0 OR MIT | |
| `zod`, `ulid` | MIT | |
| `@modelcontextprotocol/server` 2.6.0, `core` | Apache-2.0 | MCP server |
| `onnxruntime-web` 1.31.1 (+ `onnxruntime-common`, `flatbuffers`, `long`, `protobufjs` and `@protobufjs/*`, `guid-typescript`, `platform`) | MIT, Apache-2.0, BSD-3-Clause, ISC | Web build only; desktop transcribes in Rust |
| `stb-vorbis` 0.0.8 | Apache-2.0 | |
| `fflate`, `nanoid`, `picocolors` | MIT / ISC | |

Nothing copyleft except alphaTab (weak, file-level). Nothing non-commercial.

### Rust crates in the desktop binary (563 crates)

| Licence | Count | Notes |
|---|---|---|
| Apache-2.0 OR MIT (and variants with Zlib, ISC, BSD, LLVM exception, 0BSD, BlueOak, CC0, Unlicense) | ~395 | Pick MIT or Apache |
| MIT | 122 | |
| Unicode-3.0 | 18 | ICU data, permissive |
| ISC, Apache-2.0, BSD-3-Clause, Zlib, BSL-1.0 | ~19 | Permissive |
| MPL-2.0 | 5 | `cssparser`, `cssparser-macros`, `selectors`, `dtoa-short` (Tauri's HTML tooling), `option-ext` (via `dirs`). Unmodified, so only notice + source location. Since then the 12 `symphonia` crates (audio decoding, MPL-2.0) were added; same obligations |
| CDLA-Permissive-2.0 | 2 | `webpki-roots`, `webpki-root-certs` (Mozilla CA list as data). Permissive |
| CC0-1.0 | 1 | `notify` |
| Apache-2.0 OR LGPL-2.1-or-later OR MIT | 2 | `r-efi`; choose MIT |

Notable ones by name: Tauri and its plugins (Apache-2.0/MIT), `tract-onnx` (Apache-2.0/MIT), `cpal` (Apache-2.0), `ureq`, `rfd`, `serde`, `flate2` (MIT/Apache). No GPL, AGPL, SSPL, BUSL or non-commercial crate.

### The MCP server binary

`fretline-mcp-*` is built with `bun build --compile`, which embeds the Bun runtime (MIT) and its statically linked JavaScriptCore/WebKit (LGPL-2.0/2.1 and BSD). LGPL is GPL-compatible, so this is fine for GPL releases. For a proprietary build, LGPL static linking means you must let users relink (Bun's source is public, which most lawyers accept, but confirm). The `fretline.mcpb` Claude Desktop extension is plain JS run on Claude Desktop's Node, which avoids the question.

## 3. Bundled assets

| Asset | Where | Licence | Selling? |
|---|---|---|---|
| Schibsted Grotesk, the typeface (`apps/desktop/src/theme/fonts/`) | Two files from `@fontsource-variable/schibsted-grotesk` 5.3.1, with `OFL.txt` beside them. The website loads the same files and has the licence at `/licences.txt` | SIL OFL 1.1, © The Schibsted-Grotesk Project Authors | Yes, as for Bravura |
| Phosphor Icons, most of the icons (`apps/desktop/src/ui/icons/`) | The ones in use, from `@phosphor-icons/core` 2.1.1, written by `apps/desktop/scripts/icons.ts` with `LICENSE.txt` beside them. Drums and bass are made for Fretline. Three more are drawn in the website's `Icon.astro`, with the licence at `/licences.txt` | MIT, © Phosphor Icons | Yes, with notice |
| Bravura music font (`Bravura.woff2`) | Copied from alphaTab into the app by `vite.config.ts`, with `Bravura-OFL.txt` and `FONTLOG` | SIL OFL 1.1, © Steinberg | Yes. OFL allows bundling with sold software; only selling the font by itself is barred. Keep the OFL text; don't rename a modified copy "Bravura" |
| `sonivox.sf2` (default sounds) | Copied from alphaTab with its `LICENSE` and `README.md` | Apache-2.0 (Sonic Network / Android Open Source Project) | Yes, with notice. Low risk: alphaTab's README for it describes a messy chain ("ported from Samsung… Creative Sound Blaster GM bank") rather than a straight copy of the AOSP bank. It ships in a widely used library and nobody has complained, but a lawyer may want a clean bank for a commercial product (GeneralUser GS or the CC0 FreePats bank) |
| GeneralUser GS 2.0.3 (optional "better sounds" pack, ~31 MB) | Our release `soundfont-generaluser-gs-2.0.3` (desktop) and `fretline.villejokinen.fi/soundfonts/` (web), with its licence | GeneralUser GS License v2.0 | Yes. "Please feel free to use it in your software projects", commercial music use explicitly OK, and we host our own copy as it asks. The author admits he can't be 100% sure of every sample's origin; he has had no complaints since 2000. Low risk |
| App icons and mark (`app-icon.svg` and what `bun run icons:app` makes of it) | `apps/desktop/src-tauri/`, `apps/desktop/public/`, `apps/site/public/` | Made for Fretline in this repo | Yours |
| Demo songs | `packages/fixtures/valid/` | Original, `license: original` | Yours |
| User-added SoundFonts | User's data folder | Whatever the user got | Not distributed by you |

## 4. ML models

| Model | How it ships | Licence | Training data | Selling? |
|---|---|---|---|---|
| Basic Pitch (`nmp.onnx`, Spotify) | Compiled into the desktop binary (`include_bytes!`) and served to the web build | Apache-2.0, `LICENSE` + `NOTICE` in `src-tauri/models/basic-pitch/` | Spotify's own mix of public datasets | Yes. Spotify licenses the weights under Apache-2.0 without restriction. Must ship the `NOTICE` text with the app (gap today) |
| guitar-fl CRNN (Riley, Edwards, Dixon 2024) | **Removed (Unreleased).** Was an optional ~99 MB download from our GitHub release, ONNX exported by us, run with `tract` | Model card says MIT | Pre-trained on MAESTRO (CC BY-NC-SA 4.0), fine-tuned on François Leduc's commercially sold transcriptions | Not without permission, so it was dropped rather than asked for. The app deletes a downloaded copy on its next start |
| YourMT3+, guitar-gaps | Eval scripts only, never shipped | YourMT3 code GPL-3.0, HF space Apache-2.0 | Various | Not shipped, no issue |
| onnxruntime-web | Web build only | MIT | – | Yes |
| tract | Desktop | Apache-2.0 / MIT | – | Yes |

## 5. alphaTab and SpessaSynth

**alphaTab 1.9.0** — verified MPL-2.0 (`LICENSE`, 378 lines, standard text, no "Incompatible With Secondary Licenses" notice), © Daniel Kuschny and contributors. It bundles TinySoundFont and SFZero (MIT) and Bravura (OFL).

- MPL is file-level copyleft: if you modify alphaTab's own files, you must publish those changed files under MPL. Using it unmodified (we do) only requires keeping its notices and telling users where its source is. MPL-2.0 §3.3 makes it GPL-compatible; it does not block a proprietary build.
- **Attribution mark.** alphaTab 1.9 renders "♪ alphaTab.net" in scores with more than 10 bars or 2 tracks. Its licence header and https://alphatab.net/docs/attribution say it must stay visible; hiding, covering or cropping needs the maintainers' permission. The site says MPL itself has no UI-credit clause, so today this is a request rather than a licence term, but it also says a future release may move to CPAL-1.0 or similar, which would make it binding. Commercial use is free, and there is **no paid licence or paid removal**. Fretline doesn't hide it (no CSS or setting touches it); keep it that way, and re-check the licence before upgrading past 1.9.x.

**SpessaSynth** — `spessasynth_lib` 4.4.12 and `spessasynth_core` 4.4.15, verified Apache-2.0 in their `package.json`. Obligations: ship the licence text, keep copyright notices, and pass on any `NOTICE` file (none found). Commercial use is fine.

## 6. Hosted pieces and names

- **Sync server (`apps/sync`, Cloudflare Workers + Durable Objects + R2).** Our own GPL code. GPLv3 has no network clause (that's AGPL), so running it as a paid service creates no source obligation. Cloudflare's terms allow commercial use. Charging for sync is a clean business model that fits GPL. Note privacy (GDPR) obligations grow once people pay, but that's not licensing.
- **Web build (`fretline.villejokinen.fi`).** Serving the JS to browsers is distribution, so the same notices apply; the public repo satisfies the source requirement.
- **"Fretline".** No trademark search has been done. A quick web search found no app with this exact name, but that is not clearance. Do a proper search in your markets before buying a domain or ads.
- **Third-party names in the UI and marketing.** "Claude", "Claude Desktop", "Guitar Pro" are others' trademarks. Describing compatibility ("works with Claude Desktop", "imports Guitar Pro files") is fine; don't use their logos or suggest endorsement.

## 7. Ways to charge, and what blocks each

| Option | How it works | Blocked by | Effort |
|---|---|---|---|
| **A. Sell GPL builds** | Paid signed installers / auto-updates / support, or pay-what-you-want; source stays public. Ardour and Krita work this way | ~~guitar-fl~~ (removed); notices gap; buyers may redistribute for free | Small: notices file + About screen |
| **B. Charge for the service, not the app** | App stays free GPL; paid tier for sync/shared projects (hosted by you) | Nothing licensing-wise | Product work, not legal |
| **C. Dual-license (GPL + commercial)** | Same code; companies that want to embed it without GPL buy a commercial licence | Needs every copyright holder's consent: currently only you, but future outside PRs need a CLA. AI-code copyright question weakens what you're selling | CLA + licence text from a lawyer |
| **D. Switch future versions to proprietary** | New versions closed; existing GPL releases remain forkable | Same as C; LGPL relink question for the Bun-compiled MCP binary; the fork risk is real since everything to date is public | Biggest change; hardest to undo socially |

Recommended order: A and B together. They need no relicensing, keep the open-source reputation, and only require fixing notices (guitar-fl is already removed). Keep C or D possible by adding a CLA (or DCO plus a relicensing clause) before accepting the first outside contribution.

## Compliance checklist (do before charging)

1. **Done (Unreleased, see `licenses/README.md`).** Generate a third-party notices file at build time (e.g. `cargo about` for Rust, a script over `bun.lock` for JS), including the Basic Pitch `NOTICE`, the alphaTab MPL notice with a source link, SpessaSynth and MCP SDK Apache texts, OFL, SONiVOX licence. Ship it in the installer and show it in an About > Licences screen.
2. Put the GPL text and "source: https://github.com/VilleJokinen/fretline/tree/vX.Y.Z" in the installer and the About screen.
3. **Done.** Add a copyright line for Ville to `README.md` and the About screen.
4. **Done (Unreleased).** Decide on guitar-fl for paid builds: removed from the app. Delete the `transcribe-model-guitar-fl-b7bec65` pre-release on GitHub by hand.
5. Keep the alphaTab mark visible; re-check alphaTab's licence on every upgrade.
6. Trademark search for "Fretline".
7. Add a CLA/DCO note to `CONTRIBUTING.md` if C or D might ever happen.

## What a lawyer should confirm

- That selling GPL builds with a public-repo source link meets GPLv3 §6 in your jurisdiction (Finland/EU) and on your chosen store.
- How much of Fretline is protected by copyright given AI-written code under your direction, and how that affects a commercial or dual licence.
- Whether a model trained on CC BY-NC-SA / non-commercial data can be distributed in a paid product, and whether the authors' permission is enough (moot for guitar-fl, which was removed; relevant to any future model).
- Whether the SONiVOX and GeneralUser GS sample provenance is acceptable for a commercial product.
- LGPL obligations for the Bun-compiled MCP binary in a non-GPL build.
- Trademark clearance for "Fretline" and correct wording for Claude / Guitar Pro compatibility claims.
- Consumer-law, VAT and refund terms for selling software in the EU (outside this audit).

## Sources

- alphaTab attribution policy: https://alphatab.net/docs/attribution
- GeneralUser GS licence: https://github.com/mrbumpy409/GeneralUser-GS (`documentation/LICENSE.txt`)
- guitar-fl model card: https://huggingface.co/xavriley/midi-transcription-models ; paper https://arxiv.org/abs/2402.15258
- Basic Pitch: https://github.com/spotify/basic-pitch (Apache-2.0)
- MAESTRO dataset: CC BY-NC-SA 4.0 (magenta.tensorflow.org/datasets/maestro)
- Tooling: `cargo-license` 0.7.0 over `apps/desktop/src-tauri/Cargo.lock`; dependency walk over installed `bun.lock` packages, 2026-12-16
