# 09 — Storage

Everything lives in one data directory (resolution rules in [05](05-mcp-server.md#data-directory-resolution)). The user can back it up by copying the folder.

## Layout

```
<data dir>/
├─ library/
│  ├─ 01JE8Q…/                 # one folder per song, ULID
│  │  ├─ song.json             # Song JSON (JSON songs)  — OR —
│  │  ├─ source.gp             # original import file (imports)
│  │  ├─ meta.json             # imports only: title, tags, etc.
│  │  ├─ view.json             # per-song UI state: zoom, view, mixer, last loop
│  │  ├─ recordings/           # recorded takes: takes.json + <take id>.wav (docs/16)
│  │  ├─ backing/              # backing tracks: clips.json + <clip id>.<ext> + <clip id>.peaks (docs/26)
│  │  └─ history/
│  │     ├─ 1.json             # previous revisions (JSON songs), keep last 20
│  │     └─ 2.json
│  └─ …
├─ stats/
│  ├─ 01JE8Q….jsonl            # practice event log
│  └─ 01JE8Q….summary.json     # compacted older stats
├─ soundfonts/
│  └─ user-*.sf2
├─ runtime/
│  ├─ app.json                 # heartbeat
│  └─ commands/
│     └─ 01JE8R….json          # queued commands from MCP → app
│  └─ shared/
│     └─ shared-….json         # the open shared song, for the MCP server
├─ trash/
│  └─ 01JE8Q…/                 # deleted songs (deleted.json = when), purged after 30 days by the app and the MCP server
├─ logs/
│  ├─ app.log                 # app log, scrubbed (docs/30); app.1.log is the previous MB
│  ├─ crash.log               # last 20 Rust panics, scrubbed (docs/30)
│  └─ mcp.log
├─ state/
│  ├─ unsaved.json             # edits that couldn’t be saved as the app closed; saved at the next start
│  └─ songSummaries.json       # every song's parts, key, tempo and length for the song list; safe to delete
└─ settings.json
```

## Atomic writes

Both processes write into this folder, so every write MUST be atomic:

1. Write to `<target>.tmp-<random>` in the **same directory**.
2. `fsync` the file.
3. Rename over the target (atomic on NTFS and POSIX when on the same volume).
4. On Windows, retry the rename up to 5× with 20 ms backoff if it fails with a sharing violation (antivirus or a file watcher may hold the file briefly).

Readers ignore `*.tmp-*` files.

The one exception is `stats/*.jsonl`: it is append-only with a single writer (the app), so the shell appends whole lines with one write and `fsync`. A crash can tear at most the last line, which readers skip; the next append starts on a new line. Compaction ([08](08-practice-features.md#aggregates-computed-on-demand)) replaces `<id>.summary.json` and then `<id>.jsonl` with atomic writes. A startup sweep deletes stale tmp files older than 1 h.

A UTF-8 byte order mark (Notepad adds one) is ignored when the app reads a JSON file. A file that still isn't JSON is copied to `<name>.damaged` before the app writes over it (`settings.json`, `view.json`, `state/*.json`, `meta.json` on rename, a stats summary on compaction).

## Ownership

| Path                                                             | Written by                                                           | Read by                         |
| ---------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------- |
| `library/*/song.json`, `history/`                                | MCP server, app (import, migration, rename, track sound, tab editor) | both                            |
| `library/*/view.json`                                            | app                                                                  | app; MCP server reads `goalBpm` |
| `library/*/recordings/`                                          | app                                                                  | app                             |
| `library/*/backing/`                                             | app                                                                  | app                             |
| `stats/`                                                         | app                                                                  | both                            |
| `runtime/app.json`                                               | app                                                                  | MCP server                      |
| `runtime/commands/`                                              | MCP server                                                           | app (deletes after handling)    |
| `runtime/shared/`                                                | app                                                                  | MCP server                      |
| `runtime/mcp/`                                                   | MCP server                                                           | app (Settings → Claude)         |
| `state/songSummaries.json`                                       | app                                                                  | app                             |
| `settings.json`, `soundfonts/`, `logs/app.log`, `logs/crash.log` | app                                                                  | app (Report a problem)          |
| `logs/mcp.log`                                                   | MCP server                                                           | user                            |

Single-writer-per-file wherever possible. The one shared case (`song.json`) is guarded by `revision` ([05](05-mcp-server.md#concurrency)).

## Heartbeat (`runtime/app.json`)

```json
{
  "pid": 12345,
  "version": "0.3.0",
  "updatedAt": "2026-12-04T09:41:12Z",
  "openSongId": "01JE8Q…",
  "position": { "section": "riff", "bar": 1 },
  "playing": true,
  "practice": {
    "speed": 0.75,
    "loop": { "firstBar": 3, "lastBar": 6, "enabled": true },
    "metronome": false,
    "countIn": true,
    "trainer": null
  },
  "tracks": [{ "index": 0, "name": "Lead guitar", "mute": false, "solo": false, "volume": 1, "pan": 0, "reverb": 1 }],
  "reverb": 0.2,
  "editor": {
    "songId": "01JE8Q…",
    "revision": 7,
    "dirty": true,
    "caret": { "trackId": "gtr", "bar": 2, "beat": 1, "string": 3 },
    "selection": null
  },
  "mode": "edit",
  "plan": { "gated": false, "pro": false }
}
```

`practice` and `tracks` are `null` until a song is open. `practice.loop` bars are 1-based in played order; `trainer` is `{ speed }` while the speed trainer runs. `tracks` is the mixer; `index` is what the `mixer` command takes (`percussion: true` marks drum tracks).

`mode` is the open top-bar tab: `play`, `edit` or `tracks` (docs/27; missing from older apps). `editor` is present only while the tab editor is open (otherwise `null`). `dirty` is true from the first unsaved edit until the autosave lands; while it is true the MCP server refuses writes to that song with `E_EDITING`. `bar` is the written bar index, `beat` the beat index in it, `string` 1 = highest. `selection` is `{ trackId, from: { bar, beat }, to: { bar, beat } }` (same indices, both ends inclusive) while beats are selected, else `null`; `get_selection` resolves it against the saved song.

`plan` says whether Pro features are locked (docs/31): the MCP server's `get_practice_stats` answers with an upgrade note when `gated` is true and `pro` is false. It is read even from a stale heartbeat; a missing `plan` means not gated.

Written every 2 s while running. Considered **stale** after 6 s. Deleted on clean exit.

## Shared song (`runtime/shared/<id>.json`)

```json
{
  "v": 1,
  "id": "shared-0123456789abcdef-AbC_-123xyZ0",
  "title": "Friday jam",
  "seq": 42,
  "editable": true,
  "song": { "format": "fretline.song", "version": 1 },
  "updatedAt": "2026-12-04T09:41:12.000Z"
}
```

Written by the app (atomic, see above) while a shared song is open, and rewritten as it changes, at most every ~500 ms. `seq` is the song's version on the sync server; `editable` is false while offline or for viewers. `song` is the full Song JSON. `notes` lists the song's notes on bars (docs/22#notes): `{ id, bar (written bar, 1-based, null when deleted), track?, text, by (a name; "You" is the user), claude?, resolved? }`. The file is removed when the song closes and every such file is removed when the app quits. `claudeEdits` lists the outcomes of the latest `sharedEdit` commands that carried an `editId`, newest last (at most 10): `{ id (the editId), ok, message, at }`; absent before app 0.11.1. `claudeEdits` entries carry `drafted: true` when the edit went into a draft for review instead of to the band ([34](34-review-claude-edits.md)). While such a draft exists the file has `draft: { rev, song, bars, removedBars, other, edits, updatedAt }` (`song` stays the band's song); after it is accepted or discarded, `lastDraft: { outcome, at }`. The drafts themselves are kept by the app in its store (`sharedDrafts`, `sharedDraftsLast`), not in this file. The MCP server only reads it; to change the song it queues a `sharedEdit` command.

## Connected Claude apps (`runtime/mcp/<client>.json`)

```json
{ "v": 1, "server": "0.11.0", "client": "claude-ai", "clientVersion": "1.2.3", "connectedAt": "2026-12-13T18:00:00.000Z" }
```

Written by the MCP server (from 0.11.0) when a Claude app connects, one file per MCP client name (`claude-ai` is Claude Desktop, `claude-code` is Claude Code). The Claude Desktop extension doesn't update with the app, so the app compares `server` with its own version: when it is older, Settings → Claude says to install the extension again, and a toast says so once per app version. `get_app_status` also tells Claude when the app is newer than the server.

## Commands (`runtime/commands/<ulid>.json`)

```json
{
  "v": 1,
  "cmd": "open",
  "songId": "01JE8Q…",
  "section": "chorus",
  "bar": 1,
  "loop": true,
  "speed": 0.8,
  "createdAt": "2026-12-04T09:41:10Z"
}
```

- The app processes commands in ULID order, then deletes them.
- Commands older than 10 min are discarded unhandled, so you don't get surprise song switches hours later.
- Unknown `cmd` or `v` → logged and deleted.
- `open`, `audio`, `playback`, `mixer`, `sharedEdit` and `sharedNote` exist in v1.
- `audio` (from `set_sound`): `{ "v": 1, "cmd": "audio", "reverb"?: 0–1, "soundFont"?: "default" | "<file in soundfonts/>" }`, at least one field. The app applies every queued `audio` command in order through its own settings path and shows a notice.
- `playback` (from `control_playback`): `{ "v": 1, "cmd": "playback", "playing"?, "seek"?: { section?, bar? }, "speed"?: 0.25–2, "loop"?: { enabled?, section?, fromBar?, toBar? }, "metronome"?, "countIn"?, "trainer"? }`, at least one field. The app does what the dock buttons do, in this order: speed, loop range and on/off, seek, metronome, count-in, trainer, then play/pause. A loop range is a section's first pass (`fromBar`/`toBar` counted inside it) or song bars; `enabled` alone flips the existing range. The trainer needs a loop turned on, as in the UI.
- `mixer` (from `set_mixer`): `{ "v": 1, "cmd": "mixer", "tracks": [{ "index", "mute"?, "solo"?, "volume"? 0–1, "pan"? −1–1, "reverb"? 0–1 }], "reverb"? 0–1 }` (top-level `reverb` is the song's reverb; `tracks` may be empty then). Same path as the Mix popover, so it is a per-song view setting (saved with the song's view state), not part of the song file.
- `sharedEdit` (from the shared-song edit tool): `{ "v": 1, "cmd": "sharedEdit", "songId": "shared-<16 hex>-<12 chars>", "base": {Song JSON}, "song": {Song JSON}, "editId"?: "<ULID>", "createdAt": "…" }`. `base` is the song Claude read from `runtime/shared/<id>.json`, `song` the new version. The app validates both itself and sends only the difference between them to the sync server, so bandmates' concurrent edits to other notes are kept. Bars without an `id` (new ones) get one and a repeated id is replaced on the copy before the difference is taken. It is ignored unless that shared song is open and editable. With `claude.reviewSharedEdits` on, or while a draft of that song exists, the change goes into the draft instead of to the sync server ([34](34-review-claude-edits.md)). With an `editId`, the app reports the outcome in the shared song file's `claudeEdits` (applied, no change, or why not), and the MCP server waits up to 6 s for it, so the tool call fails when the edit didn't land.
- `sharedNote` (from `add_note`): `{ "v": 1, "cmd": "sharedNote", "songId": "shared-…", "bar": 3, "track"?: "gtr", "text": "…", "createdAt": "…" }` pins a note to written bar 3 for everyone, marked as Claude's; `{ …, "resolve": "<note id>" }` instead resolves a note. Ignored unless that shared song is open and online.
- Unlike `open`, every `playback` and `mixer` command is applied, in order, after the newest `open` has finished loading its song. They act on whatever song is open; with none open the app shows a notice.
- Age comes from the ULID file name, so no clock parsing is needed.
- How the app drains the queue: the Rust shell polls `runtime/commands/` every 250 ms and emits `runtime:commands`; the UI then calls `runtime_take_commands`, which returns the valid `open`, `audio`, `playback`, `mixer`, `sharedEdit` and `sharedNote` commands and deletes every file it read. The UI also takes once at startup, after the last song has opened, so a queued open wins. When several arrive together only the newest is applied.
- `open` semantics: with `section`, seek to bar `bar` (default 1) of the section's first pass and, with `loop`, select that pass as the loop range. Without `section`, seek to song bar `bar` and, with `loop`, select the whole song. Looping itself only starts when the user turns Loop on. `speed` sets the playback speed.

The heartbeat's `openSongId` is null for the built-in demo songs, and `position.section` is the section id for Song JSON (the section name for imports), with `bar` 1-based within the section pass.

## Settings (`settings.json`)

```jsonc
{
  "version": 1,
  "theme": "system",
  "audio": { "soundFont": "default", "latencyOffsetMs": 0, "masterVolume": 0.9 },
  "practice": {
    "countIn": true,
    "loopCountIn": "everyPass",
    "grading": true,
    "trainer": {
      "startPercent": 60,
      "targetPercent": 100,
      "step": 5,
      "advance": "afterNGood",
      "n": 2,
      "onBad": "hold",
      "onTarget": "keep",
    },
  },
  "display": { "zoom": 1.0, "defaultView": "page", "stringColorsInTab": false, "reducedMotion": false },
  "library": { "sort": "newest", "showExamples": true },
  "tunings": [{ "name": "Drop C#", "strings": ["D#4", "A#3", "F#3", "C#3", "G#2", "C#2"] }],
  "shortcuts": { "play": "Space", "loop": "KeyL" },
  "claude": { "defaultTuning": "Drop C#", "reviewSharedEdits": true },
  "updates": { "checkAtStartup": true, "skipVersion": null },
  "profile": { "id": "k3v9x0q2m8r1t5ab", "name": "Ville", "color": "#e8a33d" },
}
```

`claude.defaultTuning` is exposed through `get_format_spec`, so Claude uses the user's tuning without being told every time. `claude.reviewSharedEdits` (default `true`) makes Claude's edits to shared songs wait as a draft for review ([34](34-review-claude-edits.md)). `updates` controls the startup update check ([12](12-dev-setup.md#updates)); `skipVersion` is the version the user chose to skip. `profile` is who you are in shared projects ([22](22-shared-projects.md#identity)): the id is made on first run (16 random base-36 characters, no account), name and colour are set in Settings → Sharing.

## Song summaries

`state/songSummaries.json` (in the browser `fretline.songSummaries` in localStorage) holds the shape of every song, so that a list can show it without opening the files:

```jsonc
{
  "v": 1,
  "songs": {
    "01JE8Q…": [
      "7:48211:1798116844807", // stamp of the file it was made from
      {
        "parts": [
          { "name": "Intro", "share": 0.08, "repeats": 1 },
          { "name": "Verse", "share": 0.31, "repeats": 2 },
        ], // in playing order; shares of the played time; times in a row
        "key": "Em",
        "tempo": 118,
        "meter": [4, 4],
        "bars": 48,
        "lengthMs": 97627,
      },
    ],
    "01JE8R…": ["2:96:1798116850000", null], // a file that can't be summed up: not tried again until it changes
  },
}
```

- **Made by** `summaryOf` in song-core (`summary.ts`) for Song JSON, and from the bars alphaTab plays for other files (`apps/desktop/src/library/summary.ts`). Parts and shares are those of the section map of the open song. Bars before the first section, and a file without sections, are a part with an empty name.
- **Key:** the song's own `key`, or the one all its sections name. Without one, what the key finder ([21](21-harmony-writing.md)) finds, but only when it is sure: its confidence is at least 0.9, at least 8 bars are played, the lowest note at the start, at the end and in half of the bars is the key's tonic, and all seven notes of the scale are heard with next to nothing else (`sureKey`). That is seldom so: most songs without a `key` of their own have `null`. A found key is only ever major or minor.
- **Stamp:** a summary counts only while the stamp is that of the song's file. Desktop: revision, size and date, since another program can change a file without a new revision. Browser: revision and size (nothing else can write there). Bundled demos: a number made from their text. Shared songs: `copy` in the `shared` record, a new random value for each version of the offline copy. A shared song without an offline copy has no summary.
- **When:** on import, after a save, when a song opens, and when a shared song changes. Songs without a current one are filled in after startup, one at a time while the app is idle: not while music plays, a take is recorded or an input is calibrated, and not within 0.3 s of a scroll, a key or a click. A song just saved is summed up from the editor's copy between two frames, and keeps its old shape until then.
- **It can always be made again**, so it is in no backup and not synced. When the browser's storage is full it goes first, before settings, view states, offline copies, practice logs or the sign-in token are given up. Only the copy of the theme choice for the first paint and the kept error lines don't ask for that room: they are left out. A damaged entry (a share outside 0 to 1, say), or a file of another `v`, is ignored and made again.

## Migrations

- `song.json`: `migrate.ts` upgrades on read. The pre-migration file is saved to `history/<rev>.json` before the upgraded version is written.
- `settings.json`: same pattern, with a `settings.v<N>.bak` backup.

The tab editor (ADR-0009) autosaves 1.5 s after the last edit, on leaving Edit mode and before another song opens. Each save is a new revision, but only the first save of an edit session writes `history/<rev>.json` (the song as it was before the session), so one session costs one of the 20 kept history entries. A save based on an old revision is refused (`E_CONFLICT`); the app then saves the user's edits on top, and the other version stays in `history/`. Before writing, the app runs song-core `compact()`: equal neighbouring beats that edits split apart merge back into `times` (a beat with a chord symbol starts a run but never joins one, since the chord prints on the first copy only), so a heavily edited song stays as small as Claude wrote it. The played timeline is unchanged.

- `stats/*.jsonl`: events are versioned by shape. Readers ignore unknown event types, so stats never need migration.

## Song bundles

A song is shared as one `.fretline` file (the **⋮** menu of a song in the library → Share as .fretline…). It is a zip:

| Entry                                      | Content                                                                                                                                                                     |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bundle.json`                              | `{ "format": "fretline.bundle", "version": 1, "exportedAt", "song": { "file", "title", "artist?", "tags?" }, "takes": <count>, "backing": <clip count> }`                   |
| `song.json` or `source.<ext>`              | The song file exactly as stored in the library (GP, MusicXML and alphaTex keep their original bytes).                                                                       |
| `recordings/takes.json`                    | Optional: the takes index (offsets, active take per track, docs/16) of the takes ticked in the Share dialog. A track whose active take is left out falls back to the synth. |
| `recordings/<take>.wav`                    | The audio of every take `takes.json` names.                                                                                                                                 |
| `backing/clips.json`                       | Optional: the song's backing clips (offsets, trim, levels; docs/26).                                                                                                        |
| `backing/<id>.<ext>`, `backing/<id>.peaks` | The original audio file of every clip, and its waveform peaks (optional: redrawn on import when missing).                                                                   |

The app writes it to the export folder (Settings → General → Exports, default `Downloads/Fretline`) as `<title>.fretline`, adding ` (2)` rather than replacing a file; the browser build downloads it. Entries are stored, not deflated: WAV barely compresses and the song file is small.

**Which takes.** The Share dialog lists the song's takes by track with their sizes. By default only the active take of each track is ticked (Active only); All and None are one click, and each take can be ticked on its own. The total shows before you save. Backing audio (docs/26) is included by default, as the imported files byte for byte; the dialog shows its size with a checkbox to leave it out. Every take is a full-length 48 kHz 24-bit WAV (about 17 MB per minute), so "all takes" of a song with many tracks reaches gigabytes.

**Built in Rust, not in the webview.** In the desktop app the `share_bundle` command writes the zip (`src-tauri/src/share.rs`): the webview sends only the manifest, the takes index and the names of the WAV files; Rust reads the files from the song's `recordings/` folder in 1 MiB chunks (a CRC pass, then a copy pass) into a `.part` file that becomes `<title>.fretline` when complete. Memory use does not depend on the number or size of takes, errors come back as a message, and nothing large crosses the IPC boundary. Limit: 4 GB (no zip64); beyond it the share fails with a message to leave takes out. Before 0.6.2 the whole bundle was built in the webview, which crashed it (black screen) with many takes. The browser build still builds the zip in memory with `buildBundle`.

Importing a `.fretline` (Import, Ctrl+O, drop, or double-clicking the file: the installers register the extension) creates a new library song with a new id and restores its takes. Take keys still match because the song file is byte-identical. Checks on import (`apps/desktop/src/library/bundle.ts`):

- Any entry path with `..`, `.`, a leading `/`, a drive letter or a backslash rejects the whole bundle. Nothing is unpacked by path anyway: only the names above are read, and takes are written through the recordings commands, which accept only `takes.json` and `<id>.wav`.
- Limits: bundle ≤ 2 GB, ≤ 1000 entries, song file ≤ 32 MB, each take ≤ 512 MB, ≤ 200 takes, all entries ≤ 2 GB unpacked. Deflated entries (a bundle re-zipped by another tool) are inflated with a running cap, so a zip bomb stops at the limit.
- Every entry's size and CRC-32 are checked, `bundle.json` must name the format and a version this app knows, there must be exactly one song file, and it goes through the same import check as a plain file (docs/04). Each take must be a WAV.
- Limits for backing: ≤ 100 clips, each audio file ≤ 200 MB, peaks ≤ 16 MB. Only files `clips.json` names are read; a clip whose audio is missing is dropped.
- Import streams: the zip is read in pieces (`File.slice` for pickers and drops, `open_file_size`/`open_file_read(path, start, end)` for files the OS opened), only the end record, the central directory and the song are read up front. Each take and backing file is then streamed in chunks (`ZipEntry.stream`: inflated with a running cap, CRC checked at the end) to the Rust side (`upload_begin`/`upload_chunk`/`upload_finish`, `src-tauri/src/upload.rs`), which writes a temp file and renames it into `recordings/` or `backing/` only when the CRC matched. Memory use is one chunk, not a take or the bundle. A bundle that fails on a later take (not a WAV, damaged) is rolled back as below.
- If writing the takes fails, the new song is moved to the trash again so no half-imported song is left.

Opening from the OS: Windows and Linux pass the path as a launch argument; a second launch while Fretline runs hands it to the running app (single-instance plugin) and exits, so Fretline now runs once. macOS sends `RunEvent::Opened`. The paths wait in `open_files.rs` until the UI takes them (`open_files_take`) and are the only paths `open_file_read` will read. On Linux the `.deb` registers the MIME type in the desktop entry, but whether a double-click picks Fretline depends on the desktop environment knowing `application/x-fretline`; "Open with" always works.

## Backup & sync

- v1: none built in. Docs recommend putting the data dir in a synced folder via `FRETLINE_HOME`. The atomic-write design tolerates OneDrive/Dropbox reasonably well, but simultaneous edits on two machines are not supported.
- Later: optional git-backed library (each write = commit), which gives history and sync for free.
