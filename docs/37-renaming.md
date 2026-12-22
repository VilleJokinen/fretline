# 37 — Renaming the product

How the app gets its new name without anybody losing songs, settings or sign-ins. **Status: prepared, not done.** The display name is one setting; the identifiers below are untouched. The installer step in [Installed copies](#installed-copies-windows) has to be built before a renamed release goes out. The owner decides on this plan first ([Decisions](#decisions-for-the-owner)).

Facts about the installers were read from the Tauri 2.13.0 bundler's templates (`installer.nsi`, `main.wxs`) and the plugins in `Cargo.lock`. A renamed installer has been built and read, but not installed yet: that is what the [test list](#4-test-on-an-installed-copy) is for.

## How the display name works

`product-name.ts` at the repository root sets `PRODUCT_NAME`, like `support-address.ts` does for the support address.

| Where | How it follows |
|---|---|
| App, song-core, MCP server, `.mcpb` manifest, sync server, notices | Import it |
| Rust (`paths::PRODUCT_NAME`) | `build.rs` reads `productName` from `tauri.conf.json` |
| Window title, installers, file type, web page title, web manifest, macOS microphone text | `bun run rename` writes it; `product-name.test.ts` fails when one differs |
| MSIX package | `package-msix.ts` fills it in from `tauri.conf.json` |
| Release title | The release workflow reads `tauri.conf.json` |
| Website and Claude plugin | Show a placeholder while the name is still `WORKING_NAME`, then follow |
| Legal pages | `{{PRODUCT_NAME}}`, filled in by the website |
| README, setup guide, help pages, and docs/03 and docs/13 (the MCP server hands these to Claude) | `bun run rename` rewrites them |
| Old CHANGELOG entries | Never changed. The website swaps `WORKING_NAME` for the new name |

`product-name-guard.test.ts` fails when somebody types the name into a shipped text. Its allow list holds the few identifiers that look like the name. Internal names stay: `@fretline/*` packages, the crate, `window.fretline` in tests, comments, the other docs.

## Identifiers: keep or change

"Keep" is the default for anything users don't see.

### On the user's computer

| Identifier | Decision | What changing it would cost |
|---|---|---|
| App identifier `fi.villejokinen.fretline` (`tauri.conf.json`, `paths.rs`, `data-dir.ts`) | **Keep** | See [below](#the-app-identifier) |
| `fretline.exe` (the crate name) | **Keep** | The installer looks for a running app and points shortcuts by this name. Task Manager's details tab is the only place it shows. Could change later with `mainBinaryName`; the installer deletes the old exe in the same folder |
| `productName` (install folder, Start menu, Apps list, uninstall entry, installer file name) | **Change** with the name, with the installer step | [Installed copies](#installed-copies-windows) |
| MSI upgrade code (made from `productName`) | **Keep**, by writing it down in the rename release | Otherwise Windows sees a different product and installs next to the old one |
| Credential Manager service `Fretline account` | **Keep** | Everybody signed in would be signed out. It shows only inside Windows' Credential Manager |
| `FRETLINE_HOME`, `FRETLINE_ADMIN_TOKEN` | **Keep** | The app and the MCP server would look in different folders; people set it by hand |
| `Downloads\<name>` export folder | **Change** (it follows the name already) | Nothing is lost: old exports stay in the old folder, new ones go to the new. A folder picked in Settings is untouched |

### Files

| Identifier | Decision | What changing it would cost |
|---|---|---|
| `"format": "fretline.song"`, `fretline.bundle`, `fretline.backup` inside files | **Keep forever** | Every song, bundle and backup ever saved carries it, and older app versions refuse anything else. People don't see it |
| Extension `.fretline` | **Keep for the rename release**, then decide | It is visible (Explorer, Share, help texts). A new extension for new files means bandmates on an older version can't open them by double-click or in the file picker. If it changes: read both forever, write the new one, register both in `tauri.conf.json` and `AppxManifest.xml`, and update every text that says `.fretline` |
| Extension `.fretline-backup` | As `.fretline` | Same |
| Room backup marker `"fretline":"room-backup"` | **Keep forever** | Server backups made before the change could not be restored |
| MIME type `application/x-fretline` | **Keep** | Invisible |

Old files stay readable because nothing above changes in the rename release. A rename must never touch `BUNDLE_FORMAT`, `BACKUP_FORMAT` or the `fretline.song` checks. The fixtures in `packages/fixtures` and the bundle and backup tests fail if one does.

### In the browser version

| Identifier | Decision | What changing it would cost |
|---|---|---|
| Databases `fretline`, `fretline-recordings`, `fretline-backing`, `fretline-soundfonts` | **Keep** | The library, takes and backing tracks would look empty |
| localStorage keys `fretline.*` | **Keep** | Settings, practice stats and the sign-in would be lost |
| Service worker cache `fretline-shell-v1` | **Keep** | Only a cache |
| **The address `fretline.villejokinen.fi`** | Changes when the web app moves. **Needs its own migration** | Browsers keep data per address. On a new address everybody starts with an empty library, whatever the databases are called |

Moving the web app, when it happens:

1. Keep the old address running with a notice: back up all songs (Settings → Backup), open the new address, restore there. A backup holds songs, takes and backing tracks. Settings, practice stats, song history and the sign-in are not in it ([32](32-browser-version.md)): say so in the notice, or carry them over first.
2. Don't turn the old address into a plain redirect while people may still have songs there: a redirect hides them.
3. Old invite links point at the old address. Its page must pass them on to the new one with the part after `#` intact.
4. Set `WEB_JOIN` in `shared/client.ts` to the new address, and add it to `ALLOWED_ORIGINS` in `wrangler.jsonc` before the switch, next to the old one.

### Claude

| Identifier | Decision | What changing it would cost |
|---|---|---|
| MCP server name `fretline` (extension manifest, `claude mcp add fretline`, `mcpServers.fretline`) | **Keep** in the rename release | It sits in each user's Claude config. With another name the old entry stays and runs beside the new one: two copies of every tool. People see `fretline` only in config and logs; the extension's title (`display_name`) follows the product name |
| `fretline://` resource addresses | **Keep** | Invisible; saved prompts may name them |
| `fretline.mcpb`, `fretline-mcp-*` download names | **Keep** | The app downloads them by name from the release with its own version |
| Installed server path `%LOCALAPPDATA%\fi.villejokinen.fretline\mcp\fretline-mcp.exe` | **Keep** | Claude Code's config holds this path |
| Plugin slug | New from the start | Not published yet: use the final name |

### Updates and servers

| Identifier | Decision | What changing it would cost |
|---|---|---|
| Updater key pair | **Keep** | Installed apps accept only updates signed with it. With a new key they can never update again |
| Update address `github.com/VilleJokinen/fretline/releases` | **Keep it answering** | Installed apps have it built in. The last release there must point to the new place before anything moves; `downloads.json` → `primary` does that ([12](12-dev-setup.md#download-hosts)). GitHub redirects a renamed repository until another one takes the old name |
| Protocol messages, `x-…` headers, entitlement certificates | **Keep** | None carries the product name. Old apps must keep talking to the server |
| Cloudflare Worker, D1 and R2 names | **Free to change before the first production deploy, keep after** | Another Worker name is another Worker: it starts with no rooms. Buckets and databases can't be renamed, only copied. People see the Worker name in the server address unless it has its own domain |
| Server address in the app (`SYNC_SERVER_PRODUCTION`) | Use a domain of the final product from the first deploy | Changing it later strands older apps unless the old address keeps answering. A new domain also has to be in the CSP in `tauri.conf.json` |
| `MAIL_FROM`, `APP_NAME` | Change with the name | `MAIL_FROM` is set by hand per environment. `APP_NAME` isn't set, so mails follow `PRODUCT_NAME` |

## The app identifier

**Recommendation: keep `fi.villejokinen.fretline` for good.** It is never shown as a name. The only place people can meet it is the library folder's path (Settings → Claude, Explorer).

What hangs on it:

| | If it changed |
|---|---|
| **Library and settings**: `%APPDATA%\fi.villejokinen.fretline` | The app would open an empty library. Songs, takes, stats, sounds and settings would have to be moved at first start, for gigabytes of takes, safely against a crash halfway and an old copy still running |
| **MCP server**: finds the same folder by the same constant (`data-dir.ts`) | A Claude Desktop extension doesn't update itself. Until each user reinstalls it, the old one keeps writing songs into the old folder, where the app no longer looks |
| **WebView2 profile and Claude Code server**: `%LOCALAPPDATA%\fi.villejokinen.fretline` | The profile would start fresh (little is kept there on desktop); the path in Claude Code's config would point at nothing |
| **Updater** | Works either way: it checks version and signature, not the identifier |
| **NSIS installer** | Its memory of the install folder is under `Software\villejokinen\<productName>`, where `villejokinen` comes from the identifier. A change loses a custom install folder. The uninstaller's "delete app data" would clear the new folder only |
| **MSI** | Same registry key. Upgrades go by the upgrade code, which comes from `productName` |
| **Credential Manager** | Not affected: the entry has its own service name |
| **One running copy** | The lock is named after the identifier. With a new one, the old and new app could run at once on the same songs |
| **MSIX (Store)** | The package has its own identity from Partner Center. The identifier only names the folder inside the package |

Options considered: **keep** (nothing to build, no risk; the old name stays in a folder path), **change and move the data** (weeks of care for something invisible, and old extensions still break), **change for new installs only** (two layouts to support and find forever). Keep wins.

A new identifier makes sense only for a separate product that starts empty. If the owner still wants it, the cheapest moment is before the first paid release, with a move at first start that leaves the old folder in place and a server that looks in both.

## Installed copies (Windows)

This is the one part of the rename that breaks without extra work.

**NSIS (the normal install).** Everything the installer uses to recognise an earlier version contains `productName`: the folder `%LOCALAPPDATA%\Fretline`, the uninstall entry `…\Uninstall\Fretline` and the key `Software\villejokinen\Fretline`. A renamed update arrives through the updater, finds none of them and **installs a second app next to the old one**. The new one starts and shows the same library, since the data folder is the same. But the old app, its shortcuts and its entry in Apps stay. Two dangers follow:

- someone opens the old shortcut, and the old version works on a library the new one has written;
- someone tidies up by uninstalling the old app with "delete the application data" ticked, which **deletes the library both share**.

So the rename release must remove the old copy itself. Tauri's `bundle.windows.nsis.installerHooks` takes a script for this. In `NSIS_HOOK_PREINSTALL`, when `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Fretline` exists:

1. Read `InstallLocation` and `UninstallString`. Go on only if that folder holds `fretline.exe`.
2. Run the old uninstaller silently and wait: `uninstall.exe /S _?=<folder>`, **without** `/UPDATE`. Silent mode leaves the app data alone. `/UPDATE` would leave dead shortcuts behind.
3. Delete what `_?=` leaves: `uninstall.exe` and the folder, if empty.
4. Remember whether there was a desktop shortcut, so nobody gets one they had removed.
5. If the uninstaller fails, install anyway and leave the old copy.

It must run before the new file association is written, because the old uninstaller removes `.fretline`. Pins to the taskbar and Start are lost; say so in the release notes. An old installation in a custom folder is removed too, and the new one goes to the default folder.

Keep the hook in every later release: people skip versions.

**MSI.** The upgrade code is made from `productName`. Set today's value in `bundle.windows.wix.upgradeCode`: `992d8784-4de9-5fb6-a93e-c010b1aef710`, computed as Tauri does and the same as in a locally built MSI. Then Windows replaces the old version by itself. Check it against a published MSI first (`tauri inspect wix-upgrade-code` prints it before the rename).

**MSIX.** The package identity comes from a name reserved in Partner Center and can't change after publishing. Nothing is published, so reserve the final name and never publish under the working name. `Application Id="Fretline"` can change until the first upload, then stays.

**File type.** The name "Fretline song" is also the registry entry for `.fretline`. The new installer writes its own and points the extension to it. If a user chose an app for the extension by hand, Windows may ask once.

**Publisher.** Apps shows "villejokinen", from the identifier. Setting `bundle.publisher` changes the registry key above, so do it in the rename release or not at all.

## Rename checklist

### 1. Before

- [ ] The name is cleared and the domains are bought; the Partner Center name is reserved.
- [ ] The decisions below are made.
- [ ] The NSIS hook and the pinned upgrade code are built, and tested with a test name.

### 2. Edit

- [ ] `bun run rename "New Name"`, then read the diff. Letters, digits, spaces and hyphens only.
- [ ] If the name starts with a vowel sound: search for `a ${PRODUCT_NAME}`, `a {PRODUCT_NAME}` and "a New Name" in the documents. Text says "a Fretline song", "not a Fretline backup".
- [ ] README: the first line, the links and the heading links, which contain the old name.
- [ ] `apps/site/src/site.config.ts`: `SITE_URL`, `LINKS`. Posts and legal pages need nothing.
- [ ] `plugin/product.json`: slug and addresses. The name comes from `product-name.ts`.
- [ ] `apps/desktop/msix/store-identity.json` from Partner Center.
- [ ] Sync server: `MAIL_FROM` per environment, domains, `ALLOWED_ORIGINS`; `WEB_JOIN` if the web app moves.
- [ ] A CHANGELOG line at the top: what the app was called, that songs and settings stay, that pins must be made again.

### 3. Regenerate

- [ ] Icon, if it changes: `apps/desktop/src-tauri/app-icon.svg`, then `bunx tauri icon`; also `public/favicon.svg`, `public/icons/` and the site's `favicon.svg` and `apple-touch-icon.png`.
- [ ] Site images: `bun run site:screenshots`, `bun run site:webp`, `bun run site:og`.
- [ ] Screenshots in the README and `docs/img`, and the plugin's ([list](../plugin/SCREENSHOTS.md)).
- [ ] `bun run plugin:build`.
- [ ] `bun run lint`, `bun run typecheck`, `bun test`, `cargo test`, e2e. The guard test finds texts with either name typed in.

### 4. Test on an installed copy

On a computer or virtual machine that isn't the developer's own, with a backup of the data folder. Install the last release under the old name, sign in, add a song with a take, change a setting, connect Claude Desktop and Claude Code. Then update to the renamed build through the updater.

- [ ] One app in Apps, one in the Start menu, no dead shortcuts, the old folder is gone.
- [ ] Songs, takes, stats, settings, sounds and the sign-in are there.
- [ ] Double-clicking an old `.fretline` file opens it; an old `.fretline-backup` restores in the browser version.
- [ ] Claude Desktop (extension not reinstalled) and Claude Code still list the songs.
- [ ] The next update after the rename installs over it.
- [ ] Uninstall without "delete the application data", install again: the library is still there.
- [ ] The same from an MSI install, from a custom install folder, and from a version two releases back.
- [ ] A shared song between an old and a renamed app.
- [ ] Browser version: a library made before the change opens after it, at the same address.

### 5. Release

- [ ] Publish to a few testers before marking the release latest: installed apps update from the latest one.
- [ ] Keep the old release page, web address and update address working.

## What a trial rename showed

Run on 2026-12-22 in a scratch copy with the name "Testname": the web app, website, MCP server, Windows app and both installers were built, and their output searched for the old name. None shows it as a display name. The unit, Rust and browser tests gave the same results as without the rename. What still says "fretline", in lower case:

- `.fretline` and `.fretline-backup` in texts and file names (app, website, help);
- `fretline.mcpb`, in the Claude steps and old changelog entries;
- `fretline.song` and `fretline://` in what Claude reads;
- the library folder's path, the GitHub addresses, and `FRETLINE_HOME` in one warning.

In the Windows app only `Fretline account` (kept on purpose) and a comment inside `downloads.json` hold the old name.

The installers came out as `Testname_0.13.0_x64-setup.exe` and `.msi`. They confirm the problem above: the NSIS script's keys use `Testname`, and the MSI's upgrade code changed from `992d8784-…` to `064195f5-…`, so neither recognises an installed Fretline. They were not installed. Screenshots and images were not regenerated.

## Decisions for the owner

1. **The app identifier**: keep it (recommended).
2. **The file extension**: keep `.fretline` for the rename (recommended), and decide later about a new one for new files.
3. **The installer step**: build and test the hook described above before the rename release (needed, not optional).
4. **The web app's address**: whether it moves with the rename, and how long the old one stays up. At least a year is suggested.
5. **Cloudflare names and the server's domain**: pick them before the first production deploy, while they are free to change.
6. **Publisher name** in Windows' Apps list: a proper name instead of "villejokinen", in the rename release.
