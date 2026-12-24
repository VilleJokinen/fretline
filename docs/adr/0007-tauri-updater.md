# ADR-0007 — In-app updates with the Tauri updater from GitHub releases

- **Status:** accepted
- **Date:** 2026-12-04

## Context

Releases are public on GitHub (MSI, NSIS setup, MCP server assets). Without updates, users stay on whatever version they installed, and the MCP server they downloaded (matched to the app version) stays behind with it. The app is unsigned (no Authenticode certificate yet), so an update channel must carry its own proof that a download came from us.

## Decision

Use `tauri-plugin-updater` from the Rust shell (two commands, `update_check` and `update_install`; no JS plugin package or capability). It reads a static `latest.json` attached to the newest published GitHub release, written by the release workflow, and installs only installers signed with our minisign key (public key in `tauri.conf.json`, private key as a repo secret). The UI offers updates; nothing installs without a click. After an update, the app replaces an installed standalone MCP server with the new version's at startup.

## Alternatives considered

| Option                                                  | Pros                                                                        | Cons                                                                                          |
| ------------------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Tauri updater, static `latest.json` on GitHub releases  | No server; signature check built in; picks MSI or NSIS to match the install | A lost key strands installed apps; GitHub's `latest` must only point at complete releases     |
| `tauri-action` to build and publish                     | Writes `latest.json` itself                                                 | Replaces our release workflow, which also publishes the MCP assets in the same draft          |
| Notify only (link to the release page)                  | Trivial                                                                     | Users must download and run installers by hand; the MCP server still drifts                   |
| Updater from the JS side (`@tauri-apps/plugin-updater`) | Standard examples                                                           | Extra package and capability; the restart, heartbeat cleanup and MCP sync live in Rust anyway |

## Consequences

- Every release needs `TAURI_SIGNING_PRIVATE_KEY` and its password; the release workflow fails early without them.
- `publish` must keep marking a release latest only after `latest.json` and the installers are uploaded.
- The key must be backed up; losing it means shipping a new public key that existing installs can't trust, so they would reinstall by hand once.
- `0.1.0` has no updater; its users install the next version by hand.
- The Claude Desktop extension (`.mcpb`) is not updated automatically.
