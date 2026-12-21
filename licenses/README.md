# Third-party notices

Every build of Fretline ships `THIRD_PARTY_NOTICES.txt`: the licence texts and notices of the third-party code and assets it contains (docs/25-licensing.md, compliance step 1). Settings → About lists the same components from `notices.json`.

| Build | Where the file goes | Made by |
|---|---|---|
| Desktop (Windows installer) | Install folder, via `bundle.resources` in `tauri.conf.json`; also in the app's web assets | `apps/desktop/vite.config.ts` when `TAURI_ENV_PLATFORM` is set |
| Web | `licenses/THIRD_PARTY_NOTICES.txt` and `licenses/notices.json` next to `index.html` | `apps/desktop/vite.config.ts` |
| MCP server | Release asset `THIRD_PARTY_NOTICES.txt` and inside `fretline.mcpb` | `packages/mcp-server/scripts/release.ts` |

You can also run `bun licenses/notices.ts <desktop|web|mcp> <out-dir>`.

## What counts as shipped

- **npm**: the production dependencies (`dependencies`, `optionalDependencies`) of `apps/desktop` (desktop and web) or `packages/mcp-server`, walked through `bun.lock`, plus the dev dependencies whose code is compiled into the bundle (`BUNDLED_DEV` in `inventory.ts`: the Svelte runtime). `@types/*` never ship. The Vite build fails if the bundle holds a package that is not listed.
- **Rust**: crates reachable from `fretline` through normal dependencies on `x86_64-pc-windows-msvc`. Build-script, test and other-platform crates are listed as excluded. Kept in `cargo.json` so the check runs without cargo.
- **Assets, models, runtimes**: listed by hand in `EXTRAS` in `notices.ts` (Basic Pitch, Bravura, SONiVOX, TinySoundFont, SFZero, the Bun runtime). The optional guitar-fl download is listed with its NOTICE.

## The check

`licenses/notices.test.ts` (part of `bun test`) fails when:

- `cargo.json` does not cover exactly the packages in `apps/desktop/src-tauri/Cargo.lock`. Run `bun run notices:cargo` (needs cargo and the crate sources; add `--offline` if they are already fetched) and commit the result.
- A shipped component's licence is not on the allowlist in `spdx.ts` (permissive licences, MPL-2.0 and OFL-1.1). A component that offers a choice uses the first allowed option, MIT preferred. The only exception is LGPL for the Bun runtime inside the standalone MCP binary.
- A component has no licence text, or a notice docs/25 requires is missing.

When a package ships no licence file, the standard text in `texts/` is used with the copyright holder from its manifest.

`texts/bun-LICENSE.md` is Bun's `LICENSE.md` at the Bun version used for releases; update it when Bun is upgraded.
