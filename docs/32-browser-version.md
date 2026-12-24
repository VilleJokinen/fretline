# 32 · The browser version

The browser build is the same free app as the desktop app; Pro unlocks by signing in. Since the desktop app is Windows only, the browser build is the only Fretline for Mac and Linux users, so it has to keep songs safe and say plainly what it can't do.

## Where songs live

Everything is in the browser's storage for the site:

| What                          | Where                                       |
| ----------------------------- | ------------------------------------------- |
| Songs and their history       | IndexedDB `fretline` (`library/library.ts`) |
| Takes (WAV)                   | IndexedDB `fretline-recordings`             |
| Backing clips and peaks       | IndexedDB (`backing/webBacking.ts`)         |
| Extra SoundFonts, sound pack  | IndexedDB (`player/soundfonts.ts`)          |
| Settings, practice stats      | localStorage                                |
| Offline copy of the app files | Cache Storage `fretline-shell-v1` (`sw.js`) |

Clearing browsing data (cookies and site data) deletes all of it. So can the browser itself:

- **Eviction under storage pressure.** Without persistent storage, Chrome and Firefox may clear a site's data when the disk is nearly full.
- **Safari's 7-day rule.** Safari in a normal tab deletes all script-written storage of a site after 7 days of Safari use without a visit to that site. A web app added to the Dock (macOS Sonoma) or Home Screen is exempt.

## Keeping songs safe (`library/backupSession.svelte.ts`)

- **Persistent storage.** The app calls `navigator.storage.persist()` when the user first adds a song of their own, and Settings → Backup shows the result with an "Ask the browser" button. Chrome decides silently (bookmarked, installed or often used sites get it), Firefox asks the user, Safari decides by its own rules. Usage and quota from `navigator.storage.estimate()` are shown too.
- **One warning.** The first time the user has a song of their own (or at startup for someone who already has songs), a notice above the library list says the songs are kept in this browser only and that clearing browsing data deletes them, with Back up, More (Settings → Backup) and Got it. It stays until dismissed or a backup is made, then never comes back (`backup.warned` in the settings store). Not a toast: a toast would replace other messages and cover the record strip. Settings → Backup repeats the warning permanently, and in Safari adds the 7-day rule and how to avoid it.
- **Back up all songs.** Settings → Backup, the library's right-click menu, or the reminder. Downloads `Fretline backup YYYY-MM-DD.fretline-backup`. Takes and backing tracks are included by default; a checkbox leaves them out (they are most of the size). The file is built in memory, so it is bounded by memory and by the 4 GB zip limit; past 4 GB the backup is made without audio and says so.
- **Restore from backup.** Settings → Backup, or by importing or dropping a `.fretline-backup` file. Adds every song the library doesn't already have (same title and identical song file), with its takes and clips; nothing is overwritten. A damaged song is reported and the rest restored.
- **Reminder.** When songs have changed and the oldest change has gone 14 days without a backup, the same notice place offers to back up at startup (Back up, More, Later). At most once every 14 days, and never when there is nothing new to back up. Changes are counted from library writes (imports, edits, renames, restores of individual bundles); recording a take into an existing song doesn't start the clock on its own.

### Backup format

A stored (uncompressed) zip:

```
backup.json                     { "format": "fretline.backup", "version": 1, "exportedAt": "...",
                                  "songs": [{ "file": "songs/1 Title.fretline", "title": "...", "takes": 2, "backing": 0 }] }
songs/<n> <title>.fretline      one song bundle per song (docs/09#song-bundles)
```

Each song is an ordinary `.fretline` bundle, so a single song can be pulled out of a backup with any zip tool and imported on its own, and restoring runs every check bundle import makes. Only `songs/<name>.fretline` entries are read. Cloud backup for paid users is planned on the accounts server; this file is the local safety net.

## What the browser version can't do

Said where it matters, not in a banner:

- **No Claude connection.** Claude reaches Fretline through the MCP server, a local program the desktop app writes and talks to; a web page can't start one or be reached by it. Settings → Claude says so in the browser build. Refine with Claude already says it needs the desktop app.
- **Recording.** The browser's own audio path (getUserMedia and an AudioWorklet) adds more delay than the desktop app's native capture and offers no choice of driver or buffer size. The Recording popover says so next to latency calibration; calibration and the per-take offset make up for the delay. Echo cancellation, noise suppression and auto gain are turned off.
- Also: no Show in folder, exports download one file at a time where the browser has no folder picker (Safari, Firefox), no file associations.

## Install and offline

On a first start the browser version offers the 31 MB sound pack and never downloads it on its own. A phone gets a row above the transport with **Not now** and **Download 31 MB**, which stays until one of them is pressed; a bigger screen gets a message once.

`public/manifest.webmanifest` makes the site installable (Chrome and Edge: Install app; Safari on macOS Sonoma: File → Add to Dock). `public/sw.js` is a network-first service worker: online, requests go to the server as usual and a copy is kept; offline, the copy is served, so the app opens and plays the songs in storage. It skips other origins (sync, accounts, sound pack), the transcription runtime and model (`/ort/`), and range requests. Hashed build files not fetched for 30 days are dropped while online. It is registered only in production web builds (`src/main.ts`), never in the desktop app or `vite dev`. A few seconds after start the page fetches every file of the build that isn't kept yet (`offline.json`, written by `vite.config.ts`), so after one visit everything opens, plays and exports offline. Left out, and kept once used: the experimental SpessaSynth engine. If the sounds are missing offline, an alert says that they need one visit online. Playwright blocks service workers (`playwright.config.ts`), except in `export.e2e.ts` and `offline.e2e.ts`.

Windows, menus and panels are files of their own. One that can't be loaded says so, and the same button tries again. Chrome before 159 remembers a failed `import()` until the page is reloaded, also for the files that one imports, so `src/platform/chunks.ts` fetches a part's files first and imports them only when all have arrived. `retryableImports` in `vite.config.ts` ties that to Vite's preload helper, and the build stops if a new Vite no longer has it.

## Safari audit

Automated tests run in Chromium only. Read from the code, December 2026:

| Area                                               | Safari                                                                                        | What the app does                                                                                                                    |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Site storage                                       | 7-day purge in a tab; quota up to a share of the disk in Safari 17+, 1 GB with prompts before | Backups, the reminder, the Safari note in Settings → Backup recommending Add to Dock                                                 |
| `navigator.storage.persist()`                      | Since 15.2; granted by Safari's own rules (installed web apps)                                | Feature-checked; the status is shown, a refusal is explained                                                                         |
| AudioWorklet (recording, SpessaSynth)              | Since 14.1                                                                                    | `canRecordInBrowser()` checks it; the capture worklet loads from a blob URL                                                          |
| `AudioContext.outputLatency`                       | Not implemented (undefined)                                                                   | Read as 0: automatic output latency compensation is off in Safari, so playback/visual sync and take placement rely on calibration    |
| MediaRecorder                                      | Not used                                                                                      | Takes are raw samples from the worklet, encoded to WAV in JS                                                                         |
| `decodeAudioData` (backing clips)                  | MP3, AAC/M4A, WAV, FLAC yes; Ogg Vorbis not reliably                                          | An Ogg file that fails to decode now says "this browser can't decode Ogg audio; convert it" instead of "damaged"                     |
| File System Access (`showDirectoryPicker`)         | Missing                                                                                       | Feature-checked; WAV exports and shares download instead. `showSaveFilePicker` is not used                                           |
| File input `accept` with own extensions            | May grey out files it has no type for                                                         | Restore uses no filter and checks the file's content; Import still filters (see checklist)                                           |
| `DecompressionStream('deflate-raw')`               | Since 16.4                                                                                    | Needed for compressed zips (`.mxl`, bundles made by other zip tools); older browsers now get "update the browser" instead of a crash |
| WebAssembly SIMD (Basic Pitch via onnxruntime-web) | Since 16.4                                                                                    | One thread, no proxy worker: no SharedArrayBuffer and no cross-origin isolation needed. Model and runtime (~15 MB) load on first use |
| SharedArrayBuffer / wasm threads                   | Only with cross-origin isolation, which GitHub Pages can't set                                | Not used                                                                                                                             |
| Autoplay                                           | AudioContext starts suspended until a user gesture                                            | Playback resumes it on Play; check the first Play works (checklist)                                                                  |
| Fullscreen (Focus)                                 | Unprefixed on macOS since 16.4; not on iPhone                                                 | `requestFullscreen?.()`                                                                                                              |
| `navigator.clipboard.writeText`                    | Needs a user gesture that hasn't been "used up" by an earlier `await`                         | Copy buttons call it directly from the click; check (checklist)                                                                      |
| Keyboard shortcuts                                 | Cmd is the Mac modifier                                                                       | Cmd works wherever Ctrl does; labels still say "Ctrl"                                                                                |
| JavaScript and CSS                                 | Build target es2022; `structuredClone`, `.at()`, `<dialog>` need 15.4, `color-mix()` 16.2     | **Minimum: Safari 16.4** (macOS 11 Big Sur or later with Safari updated). Older Safari is untested and unsupported                   |
| Service worker, web app manifest                   | Supported; Add to Dock from macOS 14 Sonoma                                                   | See Install and offline                                                                                                              |

### Mac test checklist

Run in Safari (latest, and 16.4 if a Mac with it is at hand), then once in Chrome and Firefox on the same Mac. Use the deployed site (HTTPS: service workers and the microphone need a secure origin).

**Storage and backups**

- [ ] Import a Guitar Pro file and a `.json` song with Import: the file dialog lets you pick `.gp`, `.gp5`, `.json`, `.mxl` and `.fretline` files (not greyed out).
- [ ] The "saved in this browser only" notice appears above the library after the first import, stays across a reload, and after Got it doesn't come back.
- [ ] Settings → Backup: the Safari note about the 7-day rule shows in a Safari tab and not in Chrome; storage usage is shown; "Ask the browser" gives an answer and the status line changes or explains.
- [ ] Back up all songs with a recorded take included: the `.fretline-backup` file lands in Downloads with that name (Safari must not add `.zip` or unpack it). Check its size is plausible.
- [ ] Safari → Settings → Privacy → Manage Website Data → remove the site. Reload: the library is empty. Restore the backup: songs, takes (play one) and backing clips come back.
- [ ] Restore the same file again: "0 songs, N already in the library".
- [ ] Drag a `.fretline-backup` onto the window, and pick one with Import: both restore.

**Install and offline**

- [ ] Safari on macOS Sonoma or later: File → Add to Dock. Open from the Dock: the app opens in its own window with the icon; songs imported in the tab are **not** there (the Dock app has its own storage), so restore a backup into it.
- [ ] In the Dock app, Settings → Backup shows no Safari 7-day note and storage shows as kept (or explain what it shows).
- [ ] Turn Wi-Fi off and reopen the app (tab and Dock app): it opens and plays a stored song with the built-in sounds.
- [ ] Chrome: the Install button in the address bar works and the installed app opens.

**Audio and recording**

- [ ] The first press of Play makes sound (AudioContext resumed by the gesture); playback stays in sync with the cursor over a 3-minute song.
- [ ] Settings → Audio latency calibration works; compare the sync with Chrome on the same Mac (Safari reports no output latency).
- [ ] Recording popover: the browser-recording note shows; the microphone prompt appears; the input list names the devices after permission; a USB interface works; the tuner reacts.
- [ ] Record a take over a looping section, calibrate the input latency, record again: the take lines up after calibration. Note the measured latency for the docs.
- [ ] Mono input (built-in mic) and a stereo interface with Channel set to Left and Right.
- [ ] Export WAV: the files download (no folder picker in Safari).
- [ ] Transcribe a take to tab (Experimental): the model downloads and finishes; note the time for a 30-second take.
- [ ] Import backing clips: MP3, M4A, WAV and FLAC work; an `.ogg` file gives the "can't decode Ogg" message rather than "damaged".
- [ ] Download the sound pack (Settings → Audio) and play with it; reload and it is still there.

**Everything else**

- [ ] Settings → Claude says the browser version can't connect, with no install buttons.
- [ ] Share a song as `.fretline` (download) and import it back.
- [ ] Shared songs: join with an invite link, edit together with a Chrome window, Copy invite link puts the link on the clipboard.
- [ ] Sign in with an email code; Pro features unlock.
- [ ] Focus goes fullscreen and back with Esc.
- [ ] Shortcuts with Cmd (Cmd+O import, Cmd+Z undo in the editor); the tab editor works with the Mac keyboard.
- [ ] Highway and fretboard views render (WebGL) and scroll smoothly; the score renders with the Bravura font.
- [ ] Trackpad scrolling and pinch in the score; window resized to 1024×640.
