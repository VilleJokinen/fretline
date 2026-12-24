# 33 — Microsoft Store (MSIX)

The Store build is an MSIX package of the same `fretline.exe` as the MSI and NSIS installers. The Store signs it, so it installs without the unknown-publisher warning and without a code-signing certificate of our own. Why MSIX and how it is built: [ADR-0012](adr/0012-msix-for-the-microsoft-store.md).

## Build

Windows only. Needs the [dev setup](12-dev-setup.md) plus the Windows SDK (`makeappx.exe`, `signtool.exe`; `winget install Microsoft.WindowsSDK.10.0.26100` if missing).

```powershell
bun run package:msix                  # Store upload: unsigned, identity from apps/desktop/msix/store-identity.json
bun run package:msix -- --test        # sideload test: test identity, signed with a local self-signed certificate
bun run package:msix -- --test --skip-build   # repack the last build
```

Output: `apps/desktop/src-tauri/target/msix/Fretline_<version>.0_x64[_test].msix`. The version comes from `tauri.conf.json` (`0.13.0` becomes `0.13.0.0`; the Store wants the last part 0, and every upload needs a higher version). Not run in CI.

Files:

- `apps/desktop/msix/AppxManifest.xml`: manifest template. Full-trust desktop app, `.fretline` file association, `runFullTrust` and `microphone` capabilities, Windows 10 2004 (19041) or newer.
- `apps/desktop/msix/store-identity.json`: the Partner Center identity. **Placeholders** until filled in (below); the Store build refuses to run while any value contains `TODO`.
- `apps/desktop/scripts/package-msix.ts`: builds the exe (`tauri build --no-bundle`), stages it with `THIRD_PARTY_NOTICES.txt` and the logos from `src-tauri/icons`, fills the manifest, packs, and with `--test` signs.

## Sideload test

`--test` makes a self-signed certificate (subject `CN=Fretline Sideload Test`) on first use in `src-tauri/target/msix/` (`test-cert.pfx`, `test-cert.cer`, `test-cert.password`; git-ignored, never commit them). Windows installs the package only if that certificate is trusted, which needs an admin PowerShell once:

```powershell
Import-Certificate -FilePath apps\desktop\src-tauri\target\msix\test-cert.cer -CertStoreLocation Cert:\LocalMachine\TrustedPeople
```

Then, as a normal user:

```powershell
Add-AppxPackage apps\desktop\src-tauri\target\msix\Fretline_0.13.0.0_x64_test.msix
```

It shows in Start as "Fretline (test)" and installs next to an MSI/NSIS install without touching it. Remove it with Settings → Apps, or `Get-AppxPackage Fretline.SideloadTest | Remove-AppxPackage`. Remove the certificate afterwards from `certlm.msc` → Trusted People.

## How the packaged app differs

- **Data dir**: `%LOCALAPPDATA%\Packages\<family name>\LocalCache\Roaming\fi.villejokinen.fretline`, not `%APPDATA%\fi.villejokinen.fretline`. Windows would redirect the app's AppData writes there anyway; the app uses the real path so the MCP server and Claude Code can see it. Settings → Claude shows it. Uninstalling deletes it.
- **Claude Code server**: installed to `…\LocalCache\Local\fi.villejokinen.fretline\mcp\`. The `claude mcp add` command in Settings → Claude points there.
- **MCP server**: finds a Store install's data dir by itself, and if both the Store and an MSI/NSIS install exist, uses the one used most recently. `FRETLINE_HOME` overrides as before.
- **Updates**: the Store's. Settings → Updates → Check now says "This copy is updated by the Microsoft Store."; the startup check stays quiet. A downloaded Claude Code server is still replaced with the matching version after each update.
- **Old data**: a user moving from the MSI/NSIS install starts with an empty library in the Store version (not migrated yet).

## Test results

Sideload test on 2026-12-21: Windows 11 (build 26300), version 0.13.0 plus this branch, `--test` package, with the normal NSIS install of 0.13.0 also present.

| Check                        | Result                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Install / launch             | Installs after the test certificate is trusted; launches from Start; WebView2 (Evergreen) renders the UI.                                                                                                                                                                                                                                      |
| Second copy running          | **Collision.** With the NSIS install running, starting the Store copy only focuses the NSIS window: both use the same single-instance lock (the app identifier). Fine for real users, who have one copy; close the other copy to test.                                                                                                         |
| Audio output                 | Plays (heard on the default device); the latency estimate reads the device (50 ms).                                                                                                                                                                                                                                                            |
| Recording (cpal/WASAPI)      | Works. The Input picker lists the system default USB interface (48 kHz, 2 ch), the level meter moves, and a 9 s take saved as WAV in the package data dir. One "buffer underrun or overrun" notice appeared when the input opened; not compared with the NSIS build.                                                                           |
| File import                  | The web file dialog opens; importing a `.gp` file adds the song.                                                                                                                                                                                                                                                                               |
| File export                  | WAV export (each track and mix) writes to `Downloads\Fretline\…`, the real folder.                                                                                                                                                                                                                                                             |
| Song save                    | New songs and takes are saved under `…\LocalCache\Roaming\fi.villejokinen.fretline\library`.                                                                                                                                                                                                                                                   |
| Data location                | `%LOCALAPPDATA%\Packages\Fretline.SideloadTest_<hash>\LocalCache\Roaming\fi.villejokinen.fretline`. The existing `%APPDATA%\fi.villejokinen.fretline` of the NSIS install was not touched.                                                                                                                                                     |
| WebView2 profile             | Before the fix, the Store copy opened the NSIS install's existing `%LOCALAPPDATA%\fi.villejokinen.fretline\EBWebView` in place (shared local storage). Fixed: it now uses `…\LocalCache\Local\fi.villejokinen.fretline\EBWebView`.                                                                                                             |
| Better sounds (31 MB)        | Download installs into the package data dir.                                                                                                                                                                                                                                                                                                   |
| Claude Desktop extension     | `fretline.mcpb` downloads to the real Downloads folder and opens (the install dialog in Claude Desktop was not confirmed). A process run inside Claude Desktop's own package can write to the Store app's data dir, so the extension's server can reach it.                                                                                    |
| Claude Code server           | Downloads to `…\LocalCache\Local\fi.villejokinen.fretline\mcp\fretline-mcp.exe` (real path, runs from outside); Settings → Claude shows a `claude mcp add` command with that path.                                                                                                                                                             |
| MCP server finds the library | The server from this branch picks the Store data dir: `list_songs` lists its songs, `get_app_status` sees the running app, and `open_song` opens a song in it. The released 0.13.0 server does not: it reads the NSIS data dir and reports the app as not running. **The Store build needs a release whose MCP assets come from this branch.** |
| Updates                      | Check now: "This copy is updated by the Microsoft Store."; nothing is downloaded.                                                                                                                                                                                                                                                              |
| Uninstall                    | Removes the app and its whole package folder (library, settings, sounds, WebView2 profile, Claude Code server). Files the user exported or downloaded (Downloads) stay. The NSIS install's data stayed untouched.                                                                                                                              |

Open issues (not fixed here):

- Moving from the MSI/NSIS install to the Store copy starts with an empty library; there is no import of the old data dir yet.
- After an uninstall, Claude Code's config still points at the deleted server, and Claude Desktop keeps the extension; both then fail to start the server.
- Settings → Updates still shows the GitHub text and the "Check for updates at startup" switch in the Store copy.
- The logos have no scale or target-size variants (no `resources.pri`), so the taskbar icon may sit on a coloured plate. Run the Windows App Certification Kit before the first upload.
- The NSIS and Store copies can't run at the same time (single-instance lock).

## Submitting to the Store

Partner Center is Ville's: nothing here signs up for anything.

1. **Account.** Sign up as an individual developer at <https://storedeveloper.microsoft.com> (free for individuals). Identity verification can take a few days.
2. **Reserve the name.** Partner Center → Apps and games → New product → MSIX or PWA app → reserve the product name. Use the name the app will sell under; it must match `DisplayName` in the package (the script takes it from `productName` in `tauri.conf.json`).
3. **Copy the identity.** The product → Product management → Product identity. Copy into `apps/desktop/msix/store-identity.json`:
   - `Package/Identity/Name` → `name`
   - `Package/Identity/Publisher` (`CN=…`) → `publisher`
   - `Package/Properties/PublisherDisplayName` → `publisherDisplayName`

   These are not secrets; commit them.

4. **Build.** `bun run package:msix` on Windows. Optionally run the Windows App Certification Kit on the `.msix` (`appcertui.exe` from the Windows SDK) before uploading.
5. **Submission.** Start a submission:
   - **Pricing and availability**: markets, price (or free with in-app purchases later), visibility. A private or hidden listing first is a good dry run.
   - **Properties**: category Music; privacy policy URL (required, because the app records audio, connects to the sync service and has accounts).
   - **Age ratings**: the IARC questionnaire.
   - **Packages**: upload the `.msix`. Device family: Desktop.
   - **Submission options → restricted capabilities**: explain `runFullTrust` ("Desktop app built with Tauri/Win32; runs as a full-trust process.") Explain the microphone use in the listing too ("Records guitar from audio interfaces and microphones for practice takes and transcription.").
   - **Store listings**: description, at least one screenshot (1366×768 or larger), logos. Mention that the Claude integration downloads a separate MCP server from GitHub.
   - **Notes for certification**: how to try the app without an account, and that the Claude server download is optional.
6. **Submit.** Certification usually takes 1–3 business days. Failures come back with a report; fix and resubmit with a higher version.
7. **Each release.** Bump the version as usual, `bun run package:msix`, upload in a new submission. The GitHub release and its MCP assets must exist first: the Store app downloads the Claude server matching its version from there.
