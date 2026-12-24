# 05 — MCP server (`fretline-mcp`)

The bridge between Claude and the app. A local **stdio** MCP server built with the official TypeScript SDK v2 (`@modelcontextprotocol/server`), compiled to a single executable.

## Responsibilities

- Teach Claude the format (resources + prompts).
- Validate everything before it touches disk.
- Read and write the library, and nothing else.
- Ask the running app to open songs.
- Expose practice stats so Claude can personalise exercises.

## Server skeleton

```ts
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';
import { songSchema, validate } from '@fretline/song-core';

serveStdio(() => {
  const server = new McpServer({ name: 'fretline', version: '0.1.0' });

  server.registerTool(
    'validate_song',
    {
      title: 'Validate a Fretline song',
      description:
        'Checks a Fretline Song JSON v1 document without saving it. ' +
        'Returns all errors and warnings with JSON-pointer paths and fix hints.',
      inputSchema: { song: songSchema },
      annotations: { readOnlyHint: true },
    },
    async ({ song }) => {
      const diagnostics = validate(song);
      return toolResult({ ok: !diagnostics.some((d) => d.severity === 'error'), diagnostics });
    },
  );

  // ... remaining tools
  return server;
});
```

> **Decided (Q5):** tools take a **loose** `song` input (any object, or a JSON string) and rely on `validate()`. The full Song schema is ~9.5 KB of JSON Schema; repeated across `validate_song`, `create_song` and `update_song` it would cost ~30 KB of context on every turn, and SDK-side schema rejection would replace our diagnostics with a generic error. The tool list (22 tools now) stays small for the same reason. Pinned SDK: `@modelcontextprotocol/server` 2.6.0. `validate_song`, `create_song` and the edit tools run the full stage 1–8 check (`validateFull`, including the alphaTab round-trip).

## Tools

All tools return `structuredContent` (JSON) plus a short text summary in `content` for clients that don't render structured output. Errors that Claude should fix return `isError: true` with diagnostics in `structuredContent`.

### Reading

| Tool                 | Input                                                                     | Output                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Annotations |
| -------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `get_format_spec`    | `{ section?: "all" \| "beats" \| "techniques" \| "drums" \| "examples" }` | Condensed spec text (authoring guide + tables)                                                                                                                                                                                                                                                                                                                                                                                                                                                            | read-only   |
| `list_songs`         | `{ query?, tag?, author?, limit? = 50 }`                                  | `[{id, title, tags, difficulty, author, updatedAt, kind: "json" \| "import"}]`                                                                                                                                                                                                                                                                                                                                                                                                                            | read-only   |
| `get_song`           | `{ id, live?, section?, full? }`                                          | `{ id, revision, song }` (JSON songs) or `{ id, meta }` (imports). A song over 60,000 characters of JSON returns an outline instead, and `section` returns one section ([large songs](#large-songs)). A shared song with Claude's draft waiting for review returns the draft as `song` with `draft: { pending, bars, removedBars, other, edits }`; `live: true` returns the band's song. After a draft is gone, `lastDraft: { outcome: "accepted" \| "discarded", at }` ([34](34-review-claude-edits.md)) | read-only   |
| `validate_song`      | `{ song }`                                                                | `{ ok, diagnostics[] }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | read-only   |
| `review_song`        | `{ song? , id? }` (a draft or a saved song)                               | Text: a rhythm grid per bar and track, the guitar's top line and bass notes by name, facts per section and flags (`kick-lock`, `bass-chords`, `static-top`, `repetition`, `chorus-lift`, `transitions`, `subdivision`, `ending`); structured `{ flags[], diagnostics[] }`. The flags come from the song-quality eval's judge findings (`packages/mcp-server/eval`)                                                                                                                                        | read-only   |
| `critique_song`      | `{ id, request?, track? }`                                                | A producer's brief: the song as text tab and rhythm grids, with instructions to name the three changes that would most improve it as music and apply them. `create_song` points to it. With `track` (a part Claude added to an existing song, `add_part`), the critique is about how that part fits the band and only that track changes. Saves nothing                                                                                                                                                   | read-only   |
| `get_practice_stats` | `{ id?, since?: ISO date, limit? }`                                       | Aggregates per song and section ([08](08-practice-features.md#stats-model)); no songs and a plain note that stats need Pro when the app locks Pro features (no sales wording: the directory policy rejects promotion in tool output) ([31](31-pro.md))                                                                                                                                                                                                                                                    | read-only   |
| `get_selection`      | `{}`                                                                      | `{ songId, revision, dirty, selection: { trackId, trackName, bars: [{ bar, section, sectionBar, path, firstBeat, lastBeat, beats, tab }] } \| null }`: the tab editor's selection from the heartbeat, resolved against the saved song (`path` is the bar's JSON pointer for `patch_song`)                                                                                                                                                                                                                 | read-only   |
| `analyze_harmony`    | `{ id, fromBar?, toBar? }` (1-based written bars)                         | Key and scale per section (the song's own, else inferred, with a confidence), chords per bar (labels first, else inferred; `?` marks unsure ones) and the melody-track guess: `{ song, sections, chords, melodyTrack }`. Saves nothing. [21](21-harmony-writing.md)                                                                                                                                                                                                                                       | read-only   |
| `get_app_status`     | `{}`                                                                      | `{ running, lastSeen?, version, openSongId?, position?, audio: { reverb, soundFont, installed[], betterSoundsInstalled } }` from the heartbeat, `settings.json` and `soundfonts/`                                                                                                                                                                                                                                                                                                                         | read-only   |

### Writing

| Tool               | Input                                                                                                                                                             | Behaviour                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Annotations                    |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ |
| `create_song`      | `{ song, open? = true }`                                                                                                                                          | Validate → assign id → write → optionally queue `open`. Returns `{ id, revision, appRunning, diagnostics }`                                                                                                                                                                                                                                                                                                                                                                          | not read-only, not destructive |
| `upsert_section`   | `{ id, baseRevision, section, arrangement? }`                                                                                                                     | Adds or replaces one section in an existing song, for **chunked authoring** of long songs. Validates the whole song after the change                                                                                                                                                                                                                                                                                                                                                 | idempotent, destructive        |
| `update_song`      | `{ id, baseRevision, song }`                                                                                                                                      | Full replace. Rejects on revision mismatch (`E_CONFLICT`)                                                                                                                                                                                                                                                                                                                                                                                                                            | destructive                    |
| `patch_song`       | `{ id, baseRevision, ops: JsonPatch[] }`                                                                                                                          | RFC 6902 ops for small edits (tempo, a technique, a fret)                                                                                                                                                                                                                                                                                                                                                                                                                            | destructive                    |
| `harmonize`        | `{ id, baseRevision, source?, fromBar?, toBar?, interval? = 3, semitones?, direction? = "above", target? = "new", name?, overwrite? = false, key?, chordAware? }` | Writes a harmony line (`harmonizeLine`, [21](21-harmony-writing.md)) for a melody track into a new track or an existing guitar/bass track, fingered for the target's tuning. `source` defaults to the editor selection's track, else the melody guess; the range to the selection, else the whole song. An existing target with notes in the range is refused with `E_EXISTS` unless `overwrite` is true. Returns the track, keys used, dropped notes and clash warnings (W114/W115) | destructive                    |
| `delete_song`      | `{ id }`                                                                                                                                                          | Moves to `trash/`. Recoverable for 30 days                                                                                                                                                                                                                                                                                                                                                                                                                                           | destructive                    |
| `open_song`        | `{ id, section?, bar?, loop? = false, speed?: 0.25–2 }`                                                                                                           | Queues an `open` command for the app                                                                                                                                                                                                                                                                                                                                                                                                                                                 |                                |
| `set_sound`        | `{ reverbPercent?: 0–100, soundFont?: "builtin" \| "better" \| file name }`                                                                                       | Queues an `audio` command; the app applies it to its settings (it stays the only writer of `settings.json`). Rejects a SoundFont that isn't installed. A track's own sound is its `instrument` in the song, edited with `patch_song`                                                                                                                                                                                                                                                 | idempotent                     |
| `control_playback` | `{ playing?, seek?: { section?, bar? }, speed?: 0.25–2, loop?: { enabled?, section?, fromBar?, toBar? }, metronome?, countIn?, trainer? }`                        | Queues a `playback` command: play/pause, seek, speed, loop range and on/off, metronome, count-in, speed trainer. Rejects an unknown section of the open song. `get_app_status` shows the result (`practice`)                                                                                                                                                                                                                                                                         | idempotent                     |
| `set_mixer`        | `{ tracks?: [{ track: name or index, mute?, solo?, volumePercent?, pan? −100–100, reverbPercent? }], songReverbPercent? }`                                        | Queues a `mixer` command for tracks of the open song, resolved against the heartbeat's `tracks`, and/or the song's reverb. A per-song view setting, not saved in the song file                                                                                                                                                                                                                                                                                                       | idempotent                     |
| `list_takes`       | `{ id? }` (default: the open song)                                                                                                                                | Reads `recordings/takes.json`: per track the active take and each take's name, date, length, offset, device, punch range. Metadata only, no audio                                                                                                                                                                                                                                                                                                                                    | read-only                      |
| `add_note`         | `{ id, bar?, track?, text?, resolve? }`                                                                                                                           | Shared songs only: pins a note to a written bar of the open shared song for everyone (marked as Claude's), or resolves a note by id. Notes come with `get_song` of a shared song                                                                                                                                                                                                                                                                                                     | not read-only, not destructive |

### Chunked authoring flow (long songs)

```
create_song(skeleton: meta + tracks + patterns + first section, open: false)
upsert_section(id, rev, section "verse")
upsert_section(id, rev, section "chorus", arrangement: [...])
open_song(id)
```

This keeps every tool call small enough to generate reliably, and errors stay local to the section being written.

### Large songs

Claude Code cuts a tool result at about 25,000 tokens by default, and a long song converted from Guitar Pro can be several times that. So `get_song` of a song whose compact JSON is over 60,000 characters (about 15,000 tokens; `LARGE_SONG_CHARS` in `src/outline.ts`) returns no `song`. It returns `large: true`, `chars` and an `outline`: the song without its bars, `patterns` as a list of ids, and `sections: [{ index, id, name, bars, chars }]`. The text says to read one section at a time:

- `get_song { id, section }` returns `{ sectionIndex, section, patterns }`. `patterns` holds only the patterns that section's bars use, and patch paths start at `/sections/<sectionIndex>/`.
- `upsert_section` replaces that section whole.
- `full: true` returns the whole song anyway.

The partial results have no `song` key on purpose, so a part can't be sent back to `update_song` as if it were the whole song.

### Concurrency

Every JSON song has an integer `revision` (starts at 1, +1 per write) stored in `library/<id>/song.json` → `meta.revision`. For a shared song the revision is `seq + 1` for the band's song and `1 000 000 × draftRev + seq + 1` for Claude's pending draft ([34](34-review-claude-edits.md)), so an edit always knows which one it was made from.

With review on (Settings → Claude, the default), `update_song`, `patch_song`, `upsert_section` and `harmonize` on a shared song return `status: "drafted"`, the draft's revision and `draft: { bars, … }`, and their text starts with "Drafted, waiting for review": the edit is in a draft the user accepts or discards in Fretline, not with the band. Without review they return `status: "applied"` (`harmonize` too; it no longer says "Saved revision" for a shared song). Apps that report what they did with each edit (`claudeEdits`) get 6 s to report it. If no report comes, the result is `status: "unconfirmed"` with the `editId`, and the text asks Claude to check with `get_song` before re-applying, so the edit is not sent twice.

What Claude is told about drafts, so it never says the band has a change it doesn't:

| Where               | What it says                                                                                                                                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Server instructions | A `shared-…` id is the band's song open in Fretline; a result with `status "drafted"` means a draft the user reviews first, so never say the band has the change                                                                                 |
| A drafted edit      | The band doesn't have it yet; tell the user it's ready to review in the strip above the score (Review shows Draft and Current, Accept sends it to the band, Discard drops it); more edits join the same draft; the revision to keep working from |
| `get_song`          | "This is your draft (bars 2–3 changed)…", or with `live: true` that the draft still waits. After a review: "The user accepted your last draft: the band has it", or "discarded …: don't send the same change again unless they ask"              |
| `list_songs`        | When shared songs are listed, what `editable: false` and `draft: true` mean                                                                                                                                                                      |
| `get_app_status`    | When the open song is shared: whether it can be edited now and whether Claude's draft of it waits for review                                                                                                                                     |
| `add_note`          | Notes go to everyone at once; they are never drafted                                                                                                                                                                                             |

Writes need `baseRevision`; a mismatch returns:

```json
{
  "code": "E_CONFLICT",
  "message": "Song changed since revision 3 (now 4, saved by the user at 2026-12-22T10:00:00.000Z). Nothing was saved.",
  "revision": 4,
  "updatedBy": "user",
  "updatedAt": "2026-12-22T10:00:00.000Z",
  "hint": "Call get_song for the current song and re-apply only your change to it, keeping what changed meanwhile. Don't resend your old copy with the new revision: that would undo those changes."
}
```

`updatedBy` is `user` (saved in the app) or `claude` (an earlier MCP call). A `baseRevision` above the current one gets a hint that it never existed. For a shared song, a revision this server never handed out (after a restart, or more than 20 reads ago) is `E_CONFLICT` with the current `revision`.

## Resources

| URI                          | Content                                                                      |
| ---------------------------- | ---------------------------------------------------------------------------- |
| `fretline://spec/song-v1`    | The full format spec (generated from [03](03-song-format.md) at build time)  |
| `fretline://guide/authoring` | [13 — Authoring guide](13-authoring-guide.md)                                |
| `fretline://examples/{name}` | Example songs: `minimal`, `riff-drop-c-sharp`, `exercise-speed`, `full-song` |
| `fretline://library`         | Same as `list_songs` with no filters                                         |
| `fretline://song/{id}`       | Song JSON (resource template)                                                |

Resources matter because some clients let the user attach them as context. The tools are what Claude actually relies on: `get_format_spec` makes sure it can pull the spec on demand even if the client never surfaces resources.

## Prompts

| Name                   | Arguments                                                                                            | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `write_song`           | `style`, `tuning?`, `tempo?`, `bars?`, `tracks?`                                                     | Original song/riff with backing tracks                                                                                                                                                                                                                                                                                                                                                                                                          |
| `make_exercise`        | `focus` (e.g. `alternate-picking`, `tapping`, `palm-mute`, `legato`), `tuning?`, `level?`            | Technique exercise with a speed-trainer range                                                                                                                                                                                                                                                                                                                                                                                                   |
| `from_practice_stats`  | `id?`                                                                                                | "Exercise from my weakest bars": reads `get_practice_stats`, picks the worst bad-bar hotspot (else the weakest section), reads those bars with `get_song`, works out what makes them hard and writes an A (isolated) → B (as written) → C (with the bar before) exercise at 85 % of `maxCleanBpm`. Says so and stops when stats are Pro-locked (`pro: false`) or empty; copies the bars only from the user's own or original songs              |
| `write_like`           | `id?` (default: the open song), `changes?`, `bars?`                                                  | A new original song in the style of a library song: reads it with `get_song`, `analyze_harmony` and `review_song`, writes its style down (tempo, tuning, key, groove, techniques, line-up, form), then writes new riffs and progressions in it without copying or transposing its bars                                                                                                                                                          |
| `arrange_for_bandmate` | `instrument`, `bandmate?`, `level?` (default intermediate), `id?` (default: the open song)           | A part for a bandmate's instrument and level, usually in a shared song: arranges a new version next to an existing track of that instrument, or writes one from the chords and groove, adds it as one track named after them with `patch_song`, and on a shared song pins a note for them with `add_note` (what the part does, the hardest bar, a practice tempo). Re-reads on `E_CONFLICT` / `E_EDITING`, and tells the user to accept a draft |
| `backing_track`        | `progression` (e.g. `"C#m A E B"`), `style`, `tempo`, `bars`                                         | Bass + drums + keys only; the user improvises over it                                                                                                                                                                                                                                                                                                                                                                                           |
| `add_part`             | `part` (e.g. `bass`, `keys pad`, `rhythm guitar`), `id?` (default: the open song), `style?`, `bars?` | A new backing track for an existing song: reads it with `get_song`, `analyze_harmony` and `review_song`, adds one track with `patch_song` without touching the others, then `critique_song` with `track` (docs/21, H5)                                                                                                                                                                                                                          |

Arguments named `id` complete from the library (an id prefix or any part of a title) for clients that offer prompt completion.

Each prompt that writes a new song tells Claude to call `get_format_spec` first if it hasn't this session, to call `validate_song` before `create_song` for anything over ~32 bars, and to set `meta.author = "claude"` and `meta.license = "original"`.

## Tool descriptions (exact wording matters)

Tool descriptions are the model's manual. Rules:

- First sentence says what it does. Second says when to use it.
- Mention the most common mistake explicitly. For `create_song`: _"Every beat needs its own `d`. Bars must add up exactly to the time signature. Tuning is listed from string 1 (highest) to the lowest string."_
- Keep each description under 600 characters. Long guidance belongs in `get_format_spec`; examples of a call's shape belong in the error hint of the mistake they fix (`E_PATCH`, `upsert_section` without an id), so they cost nothing until Claude needs them.
- Annotate every tool (the Claude directory requires it): `readOnlyHint`, and for every write `destructiveHint`. Writes that can remove or overwrite what is there are destructive even though the previous revision stays in `history/` (`update_song`, `upsert_section`, `patch_song`, `harmonize`, `delete_song`); `create_song`, `add_note` and the app commands are not.

## Installing

The server is **not** in the installer: compiled with Bun it carries a ~115 MB runtime, which took the MSI from 4.8 MB to 57 MB. Each GitHub release `vX.Y.Z` instead carries the server in two forms ([12](12-dev-setup.md#releases)), and **Settings → Claude** downloads the one matching the app's own version:

| Asset                               | For                                                                                                                                                                      | Size      |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| `fretline.mcpb`                     | Claude Desktop: an MCP Bundle with the server as plain JS (`server/index.mjs`), run by Claude Desktop's built-in Node.js                                                 | ~0.5 MB   |
| `fretline-mcp-<os>-<arch>[.exe].gz` | Claude Code and other clients: the `bun build --compile` binary, gzipped; `<os>-<arch>` are Rust's `std::env::consts` names. Only `windows-x86_64` is built after 0.13.0 | ~40–55 MB |
| `SHA256SUMS`                        | the app checks every download against it before using it                                                                                                                 |           |

x64 binaries use Bun's `baseline` builds so CPUs without AVX2 can run them.

Settings → Claude also holds the default tuning used by `get_format_spec` (`settings.json` → `claude.defaultTuning`).

### Claude Desktop

**Install in Claude Desktop** saves `fretline.mcpb` to the Downloads folder (app cache if there is none) and opens it; Claude Desktop shows its install dialog. Opening can fail silently (a never-started Claude Desktop, or one still on its sign-in screen), so the app also checks for Claude Desktop (install folders and its config folder, including the Microsoft Store package) as a hint, always tries to open the file, then shows what it found with **Show in folder**, **Copy path** and the manual Install Extension steps. The extension uses the default data directory: with `FRETLINE_HOME` set, use the standalone server and the manual config below.

Manual config (Settings → Claude → **Advanced**, after downloading the server), in `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "fretline": {
      "command": "C:\\Users\\<you>\\AppData\\Local\\fi.villejokinen.fretline\\mcp\\fretline-mcp.exe",
      "args": []
    }
  }
}
```

### Claude Code

**Download server** unpacks the binary to `<local app data>/fi.villejokinen.fretline/mcp/fretline-mcp(.exe)` (with a `version` file next to it), then Settings shows:

```bash
claude mcp add fretline -- "C:\Users\<you>\AppData\Local\fi.villejokinen.fretline\mcp\fretline-mcp.exe"
```

The path stays the same across updates. After the app updates itself ([12](12-dev-setup.md#updates)), it replaces an installed server from another version with its own version's at startup, in the background; if that fails, Settings offers **Update server**. A copy Claude still has running is renamed to `fretline-mcp.exe.old` and replaced, and Claude picks up the new one when it next starts the server. The Claude Desktop extension is not updated this way: install it again from Settings. The binaries are unsigned, so Windows SmartScreen or antivirus may flag them until they are signed. On macOS and Linux the file is made executable (`0755`) after unpacking; downloads by the app are not quarantined, so Gatekeeper does not block them.

### Claude directory plugin

The Claude directory lists local servers only inside a plugin, installed from a public GitHub repository. [`plugin/`](../plugin/README.md) holds that plugin as a template with placeholder product names; `bun run plugin:build` turns it into the repository's contents, with the server as one unminified Node file (`node ${CLAUDE_PLUGIN_ROOT}/server/index.mjs`). The build checks what the directory checks. A plugin's local server runs in Claude Code and in Cowork on the user's computer, not in Claude Desktop's chat, so the `.mcpb` above stays the way in for Claude Desktop. What could block approval: [`plugin/SUBMISSION.md`](../plugin/SUBMISSION.md).

### Development

```bash
bun run dev:mcp                                  # runs from source (stdio; set FRETLINE_HOME to use a scratch library)
bun run build:mcp                                # packages/mcp-server/dist/fretline-mcp(.exe), ~120 MB (Bun runtime included)
bun run release:mcp                              # all release assets (.mcpb, binaries, SHA256SUMS) → packages/mcp-server/dist/release
npx @modelcontextprotocol/inspector bun packages/mcp-server/src/index.ts
```

From source in Claude Code: `claude mcp add fretline -- bun <repo>/packages/mcp-server/src/index.ts`.

Implementation notes:

- `meta.revision`, `meta.id`, `meta.createdAt` and `meta.updatedAt` are stamped by the server on every write; values sent by Claude are overwritten.
- `delete_song` writes `trash/<id>/deleted.json`; the server purges trash folders whose marker is older than 30 days at startup. Folders without a marker are never purged.
- `get_format_spec` reads the default tuning from `settings.json` → `claude.defaultTuning` (a tuning name from `tunings[]` or the built-in list, or an array of pitches). Without it: Standard E.

## Data directory resolution

Both the app and the server MUST resolve the same directory:

1. `FRETLINE_HOME` env var, if set and non-empty.
2. Otherwise the OS app-data dir for identifier `fi.villejokinen.fretline`:
   - Windows: `%APPDATA%\fi.villejokinen.fretline`
   - macOS: `~/Library/Application Support/fi.villejokinen.fretline`
   - Linux: `$XDG_DATA_HOME/fi.villejokinen.fretline` (default `~/.local/share/…`)
3. Microsoft Store (MSIX) build on Windows: the app uses `%LOCALAPPDATA%\Packages\<family>\LocalCache\Roaming\fi.villejokinen.fretline`, since Windows hides a packaged app's new AppData files from other processes. Without `FRETLINE_HOME`, the server checks those folders too and uses whichever install was used most recently ([33](33-microsoft-store.md), [ADR-0012](adr/0012-msix-for-the-microsoft-store.md)).

`song-core` exports `resolveDataDir()` so the logic exists exactly once. Tauri's `app_data_dir()` must be checked to return the same path in an integration test.

## Security

The server runs with the user's permissions and receives model-generated input, so:

- **No network.** No fetches, no telemetry.
- **Path confinement.** Ids must match the ULID regex `^[0-9A-HJKMNP-TV-Z]{26}$` before being joined into paths. All paths are resolved, then checked to be inside the data dir.
- **No shell, no eval, no dynamic import** of user content.
- **Size limits** (E003) are enforced before parsing where possible (raw string length).
- **Rate limit:** at most 30 writes per minute, to protect against a runaway loop filling the disk.
- **Logs** go to `logs/mcp.log` (rotated, 5 × 1 MB), never to stdout. On stdio, stdout is the protocol channel.

## Error handling

| Situation                                                                           | Response                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Validation errors                                                                   | `isError: true`, `structuredContent.diagnostics`                                                                                                                                                                                                                                                                                                                                                                |
| Unknown id                                                                          | `isError: true`, `E_NOT_FOUND` with a hint to call `list_songs`                                                                                                                                                                                                                                                                                                                                                 |
| Revision conflict                                                                   | `E_CONFLICT` with the current `revision`, who saved it and when, and a hint to re-apply only Claude's change ([concurrency](#concurrency))                                                                                                                                                                                                                                                                      |
| Bad JSON Patch path or op                                                           | `E_PATCH` naming the op and the bad step, with a hint on how song paths are built and an example op                                                                                                                                                                                                                                                                                                             |
| `fromBar` / `toBar` past the end of the song                                        | `E_INVALID` with the song's number of written bars                                                                                                                                                                                                                                                                                                                                                              |
| Editing an imported file (Guitar Pro, MusicXML, alphaTex)                           | `E_NOT_JSON`, with a hint: the user picks Edit in Fretline to make an editable copy, or Claude writes a new song                                                                                                                                                                                                                                                                                                |
| `harmonize` onto an existing track that has notes in the range, without `overwrite` | `E_EXISTS`; retry with `overwrite: true`, or `target: "new"`                                                                                                                                                                                                                                                                                                                                                    |
| User has unsaved edits to the song in the tab editor (heartbeat `editor.dirty`)     | `E_EDITING` on `update_song`, `upsert_section`, `patch_song`, `delete_song`; retry after `get_song` once the autosave (1.5 s) lands                                                                                                                                                                                                                                                                             |
| App not running on `open_song`                                                      | Success, `appRunning: false`, text: "Saved. Open Fretline to play it."                                                                                                                                                                                                                                                                                                                                          |
| App not running, `get_app_status`                                                   | `running: false`. The text says what still works without the app (library tools; `open_song`, `control_playback` and `set_sound` wait 10 minutes) and what needs it (shared songs, `set_mixer`, `get_selection`), and asks Claude to have the user start it. A clean exit removes the heartbeat, so a stale one means the app crashed or froze: `lastSeen` and the text ("stopped responding 5 min ago") say so |
| Shared song after the app crashed (stale heartbeat, `runtime/shared/` left behind)  | Not listed; `get_song`, the edit tools and `add_note` return `E_NOT_FOUND` saying Fretline stopped responding, with a hint to restart it. No command is queued                                                                                                                                                                                                                                                  |
| Disk / IO failure                                                                   | `isError: true`, `E_IO` with the OS message; logged                                                                                                                                                                                                                                                                                                                                                             |
| Unexpected exception                                                                | `isError: true`, `E_INTERNAL`, stack to log only                                                                                                                                                                                                                                                                                                                                                                |
