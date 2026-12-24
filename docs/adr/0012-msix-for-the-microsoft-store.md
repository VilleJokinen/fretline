# ADR-0012 — MSIX package for the Microsoft Store, built with makeappx

- **Status:** accepted
- **Date:** 2026-12-21

## Context

The Windows installers (MSI, NSIS) are unsigned, so Windows warns that they come from an unknown publisher. A code-signing certificate costs money every year. Microsoft Store developer accounts for individuals are free (since September 2025), and the Store signs MSIX packages itself; MSI/EXE submissions would still need our own trusted certificate. So the Store needs an MSIX package of the same app.

Tauri 2 has no MSIX bundle target. An MSIX of a desktop app is the exe plus an `AppxManifest.xml` and a few logo PNGs, zipped by `makeappx.exe`.

Packaged desktop apps run with package identity, which changes two things the app depends on:

- **AppData is redirected.** Since Windows 10 1903, new files a packaged app creates under `%APPDATA%` or `%LOCALAPPDATA%` go to `%LOCALAPPDATA%\Packages\<family name>\LocalCache\Roaming|Local\…`, and only that app sees them at the usual path. The MCP server, started by Claude Desktop or Claude Code outside the package, would find an empty library, and Claude Code could not start a server installed under `%LOCALAPPDATA%`.
- **The Store updates the app.** The app's own updater would download the MSI/NSIS installer, which must not happen.

## Decision

- Build the MSIX with a hand-written manifest template (`apps/desktop/msix/AppxManifest.xml`) and `makeappx`/`signtool` from the Windows SDK, driven by `bun run package:msix` (`apps/desktop/scripts/package-msix.ts`). It builds the exe with `tauri build --no-bundle`, stages it with `THIRD_PARTY_NOTICES.txt` and the logos Tauri already generates, fills in the identity and version, and packs. `--test` uses a test identity and signs with a self-signed certificate made locally under `src-tauri/target/msix/` (git-ignored).
- The Store identity (Name, Publisher, PublisherDisplayName) lives in `apps/desktop/msix/store-identity.json` as placeholders; the script refuses a Store build until they are filled in from Partner Center.
- The Store build is the same exe as the installers. At run time the app asks Windows for its package family name (`GetCurrentPackageFamilyName`); when it has one:
  - the data dir is `%LOCALAPPDATA%\Packages\<family>\LocalCache\Roaming\fi.villejokinen.fretline`, and the Claude Code server goes to `…\LocalCache\Local\fi.villejokinen.fretline\mcp`. These are the folders Windows would redirect to anyway, but opened by their real path, so other processes see them and Windows still deletes them on uninstall;
  - update checks and installs answer "This copy is updated by the Microsoft Store."
- The MCP server looks for Store installs on Windows (`resolveServerDataDir()` in song-core): unless `FRETLINE_HOME` is set, it uses whichever of the usual data dir and any `Packages\*\LocalCache\Roaming\fi.villejokinen.fretline` was used most recently.
- No WebView2 in the package: the Evergreen runtime ships with Windows 11 and nearly every Windows 10 install, and the fixed-version runtime is over 250 MB.
- Not in CI: CI minutes are limited and the Store upload is manual.

## Alternatives considered

| Option                                                                                                | Pros                                                                                             | Cons                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `makeappx` + hand-written manifest (chosen)                                                           | Windows SDK only, already needed for Tauri builds; every step visible in one script; no new tool | We maintain the manifest; no `resources.pri`, so logos have no scale variants                                                                    |
| winapp CLI (`winapp init`, `winapp pack`)                                                             | Microsoft's documented route for Tauri; makes the manifest, assets and a dev cert                | Another tool to install from winget (0.8, young); writes its own manifest and cert files into the repo; `pack` would wrap the same makeappx step |
| MSIX Packaging Tool on the MSI                                                                        | No manifest to write                                                                             | GUI-first, records an install in a clean VM; hard to script; repackages the MSI's updater wiring                                                 |
| Flexible virtualization (`unvirtualizedResources`, excluded AppData folders) instead of package paths | App and server keep the usual `%APPDATA%` path                                                   | Restricted capability that Microsoft says is meant for some games; Store approval unlikely                                                       |
| A separate Store build with the updater compiled out                                                  | Updater code absent                                                                              | Two exes to test; the run-time check already covers it                                                                                           |

## Consequences

- A user who moves from the MSI/NSIS install to the Store version starts with an empty library: the Store app does not read the old `%APPDATA%\fi.villejokinen.fretline`. A one-time import is a follow-up.
- If both installs exist, the MCP server picks the one used last; `FRETLINE_HOME` still overrides.
- Claude Code's config must point at the path the app shows in Settings → Claude; with the Store build that path includes the package family name, which changes only if the Partner Center identity changes.
- The Store submission must declare the restricted capability `runFullTrust` (every packaged desktop app does) and explain the `microphone` capability (recording).
- Each release that goes to the Store needs `bun run package:msix` run on a Windows machine and a manual upload.
