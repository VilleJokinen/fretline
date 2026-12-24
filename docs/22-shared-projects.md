# 22 — Shared projects (plan)

Status: **being built.** L0 (profile, stable bar ids, [ADR-0011](adr/0011-live-editing-and-bar-ids.md)), L1 (the live model in `song-core/src/live`) and L2 (the sync server in [`apps/sync`](../apps/sync/README.md), tested locally, not deployed) are done. L3 (the app) is in progress: the Shared songs group, Make shared, invite links, Join, Make a copy, Leave, live editing, undo of your own changes and the online-only rule work against a local server (`apps/desktop/e2e/shared.e2e.ts`); bandmates' carets show in their colour. L4 (shared takes) is built: takes upload to R2 as FLAC ([ADR-0015](adr/0015-flac-for-shared-takes.md); takes shared as WAV by older versions still play), bandmates' takes appear in the take list and download when chosen, only whoever recorded a take (or the owner) renames, moves or deletes it, and Make shared brings a song's takes along. L5: history by editing session with restore, the people list with removal, the privacy note and the server security review below are built; Claude can read and edit the shared song that is open in Fretline (MCP `get_song`/`update_song`/`patch_song`/`upsert_section` with its `shared-…` id): the app sends only what Claude changed since the version it read, labelled as Claude's, so bandmates' edits meanwhile are kept. Notes on bars are built (below). Presence (as built): a bandmate's caret and, when they have one, their selection (`Presence.to`, the other end of it) show on the tab in their colour; the avatars in the top bar open a list of who is here and where (section and bar), who is away, and recent activity merged from the editing sessions (history), takes and notes. Claude's edits wait as a draft the user reviews before the band gets them, on by default ([34](34-review-claude-edits.md)).

**Changed by Ville on 2026-12-12 (evening):** shared songs live in a new **Shared songs** group in the library, separate from personal songs. _Make shared_ moves a song there. A shared song is editable **only while online**; anyone with its link can open and edit it there (online). A copy of a shared song is an ordinary personal song, editable offline, and never merges back. This replaces the offline-queue parts below. Ville chose **one song per link** (not a band space). Revised 2026-12-12 after Ville's answers: about **5 bandmates**; it should work **like Google Docs** ("everyone can edit anytime and everyone has the latest stuff automatically"); a backend is acceptable. Ville's decisions are at the end.

**As built (2026-12-22), the band:** one link per song turned out to mean one invite per song for a band that shares its whole set. _Make shared_ now offers to add the song to a room this device is already in as owner or editor (`POST /api/rooms/:room/songs`, which the server already had), so a band is a room: one invite link, every song in it reaches every member. _A new band_ still makes a room of its own. The client learns the room's songs from `welcome` (`songs`) and live `song` messages, and fetches a new song's title from its newest keys. The library groups Shared songs by room ("Mikko’s band", "Your band"), marks a song nobody opened here yet as _new_, and marks one changed since this device last showed it, with who changed it and when (checked at start, on focus and every 5 minutes). The check is one call per band, `POST /api/rooms/:room/songs/list`, which returns each song's newest `seq`, its author and time. (A POST with the device key in the body, like the room's other lists.) A server from before that call refuses it, and the app then asks for each song's editing sessions, one `/history/:song` call per song, as it did before.

## In one paragraph

A band of about five shares a project. Everyone can edit any song at any time, and everyone always sees the latest version: when Mikko types a fret, it appears on everyone else's screen a fraction of a second later, with his coloured caret where he is working. There are no "keep mine / keep theirs" prompts. If two people change the very same note at the same moment, the later one wins, as in Google Docs, and version history can bring back anything. Takes recorded by anyone show up for everyone shortly after (audio is big). A shared song is edited online only; offline it opens read-only, and _Make a copy_ gives an ordinary song to edit offline. Bandmates can join from the desktop app or the browser build with an invite link, no accounts. Claude can edit too, as one more live participant. This needs a **small server** run by Ville on Cloudflare, which should cost nothing at one band's size.

## What "like Google Docs" means for tab

| Docs behaviour                         | Fretline equivalent                                                                                                                                                                                                    |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Everyone types anywhere, any time      | Everyone edits any track, bar or section of a shared song, any time. No locks.                                                                                                                                         |
| You see others' text appear live       | Others' notes, rests, techniques and bar changes appear within ~0.1–0.5 s. Changed notes flash briefly in the author's colour.                                                                                         |
| Coloured carets with names             | Each member's caret (and selection) shows on the tab in their colour, with their name on hover. The avatar row shows who is in the song and in which section.                                                          |
| No merge dialogs                       | Every change is merged automatically, also two people in the same bar.                                                                                                                                                 |
| Same word edited by two people at once | The same _note slot_ (one string at one time position in one bar of one track) changed by two people at once: the change the server received last wins. Everything else both people did is kept.                       |
| Undo undoes only your own changes      | Ctrl+Z undoes your last change, not Mikko's, even if he edited since. If he has since changed the same note, your undo skips it (as Docs and Figma do).                                                                |
| Version history                        | History shows sessions by author ("Mikko, 14:02–14:20, 37 changes"); preview and restore any point. Restore is itself a change everyone sees.                                                                          |
| Works offline, syncs later             | **Not in Fretline (Ville, 2026-12-12):** shared songs are edited online only. Offline they open read-only from the last copy seen; _Make a copy_ makes a personal song that is editable offline and never merges back. |

What is _not_ Docs-like on purpose: playback. If remote edits re-rendered the score every few hundred ms while you play along, audio would stutter (every re-render reloads alphaTab's MIDI; see PR 89). While you play, remote changes are collected and applied at the next bar boundary of _your_ playback, or at most every 2 s. In Edit mode while playing, at most every 2 s too.

<a id="remote-edits"></a>**Drawing bandmates' edits while stopped (as built).** Four bandmates typing send about eight edits a second, and drawing a long song takes longer than the gap between two of them. So every edit goes into the song at once (the user's next edit always starts from the latest version), but the drawing is paced (`RemoteDraw`, `apps/desktop/src/shared/remote-draw.ts`): one drawing for bandmates at a time, then a pause as long as it took, and the next one shows everything that arrived meanwhile. The user's own edits are drawn at once and take the waiting ones with them; when a drawing is already under way (fast typing on a slow computer), they share the next one, which follows without a pause. The song's MIDI is made again 1.5 s after the last edit was drawn, or as soon as something needs it (Play).

## Design decision: how edits are merged

Three ways to merge. All need the server for "latest automatically".

|                                 | A. Server-ordered operations on a keyed song model (recommended)                                                                                                                                                                     | B. CRDT library (Automerge, Yjs, Loro)                                                                           | C. Revision files + three-way merge (previous draft of this doc)                                            |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| How                             | The song is seen as many small keyed values (a note slot, a beat's duration, a bar's tempo…). Each edit becomes "set key K to V". The server puts all edits in one order; last write per key wins. Same idea as Figma's multiplayer. | The song lives in a CRDT document; the library merges concurrent edits without a central order.                  | Each save is a whole-song revision; the app merges diverging revisions and asks when the same cell differs. |
| Same bar, same moment           | Merged per note slot; same slot = last wins                                                                                                                                                                                          | Merged by the library, but beat lists interleave, so bars can overflow and still need Fretline's own repair step | Conflict prompt (not Docs-like)                                                                             |
| Latency                         | ~0.1–0.5 s                                                                                                                                                                                                                           | ~0.1–0.5 s                                                                                                       | ~1.5–3 s (autosave + upload)                                                                                |
| Song JSON stays the file format | Yes: the keyed model is a view of Song JSON, built and flattened in song-core                                                                                                                                                        | No: the CRDT document becomes the truth, Song JSON an export                                                     | Yes                                                                                                         |
| Undo                            | Own-changes-only undo from inverse key sets                                                                                                                                                                                          | Library undo managers (Yjs has one; Automerge needs our own)                                                     | As today                                                                                                    |
| New dependencies                | None                                                                                                                                                                                                                                 | A ~1 MB wasm library in the app, the server and the MCP server                                                   | None                                                                                                        |
| Works without a server          | No (the server orders edits)                                                                                                                                                                                                         | In principle (peer-to-peer), but a band still needs a relay to be "always latest"                                | Yes, slowly                                                                                                 |
| Effort to the full feature      | ~8–9 weeks                                                                                                                                                                                                                           | ~11–13 weeks                                                                                                     | ~6 weeks, but not what Ville asked for                                                                      |

**Recommendation: A.** It gives the Docs behaviour Ville described, keeps Song JSON, validation, the editor and the MCP server as they are, and adds no dependency. Its one requirement, a server that orders edits, is needed for "everyone has the latest automatically" anyway. B's main advantage, merging without a server, doesn't matter once there is one, and it would still need a Fretline-specific repair step for bars. C is dropped.

## The keyed song model (song-core)

The editor already works on Song JSON through pure ops (`song-core/src/edit`) and keeps whole-song snapshots for undo. The live layer sits beside it, not inside it:

1. **Project the song into keys.** A pure function turns Song JSON into a flat map of keyed values:

   | Key                                       | Value                                                                      |
   | ----------------------------------------- | -------------------------------------------------------------------------- |
   | `song.tempo`, `song.key`, `meta.title`, … | scalar                                                                     |
   | `track/<trackId>`                         | track props (name, tuning, instrument, …)                                  |
   | `section/<sectionId>`                     | name, repeat, position (fractional index)                                  |
   | `bar/<barId>`                             | section, position (fractional index), tempo, time signature, marker        |
   | `beat/<barId>/<trackId>/<tick>`           | duration, rest flag, beat-level techniques (stroke, tuplet, chord symbol…) |
   | `note/<barId>/<trackId>/<tick>/<string>`  | fret (pitch for keys, piece for drums) and note techniques                 |
   | `pattern/<patternId>/…`                   | as bars                                                                    |
   | `arrangement`                             | the whole list (rarely edited; last wins)                                  |

   `<tick>` is the beat's start inside the bar. Notes are keyed by _where they are in time_, not by their index in a beat list. That is what makes two people typing in the same bar merge: different strings or different beats are different keys.

2. **Stable bar ids.** Bars are array entries today, so inserting a bar renumbers every later one. The live model needs a stable id per bar: an optional `id` on Bar in Song JSON (short random string, kept by every edit op, ignored by Claude's authoring). Format change → ADR. Bars and sections are ordered by fractional indices, so concurrent inserts never renumber anything.

3. **Edits become key sets by diffing, not by rewriting the editor.** After every editor op (and every Claude write), song-core diffs the key map before and after (only the changed bars, using the editor's existing `firstChangedMasterBar` hint) and emits `set`/`delete` ops. The editor op files stay unchanged.

4. **Apply and repair.** Incoming ops update the key map; song-core flattens it back to Song JSON and runs a deterministic **repair**: a bar's beats are laid out by tick, a beat that now overlaps the next is shortened, gaps are filled with rests, so every bar stays full and the song validates. Every client and the server run the same repair on the same ordered ops, so all converge to the same song. `compact()` runs when writing to disk, as now.

5. **Structure.** Deleting a bar or section deletes its keys; an edit that arrives for a bar deleted earlier in the server order is dropped (delete wins, as in Figma). Insert mode (shifting later beats right) becomes moves of several note keys; a bandmate's concurrent note in the shifted range keeps its tick. That is the one place where simultaneous edits can look odd; it is rare and visible in history.

6. **Patterns and `times`.** Editing a shared pattern edits `pattern/…` keys, which every bar using it follows; making a pattern bar local is the editor's existing copy-on-write, which becomes ordinary bar keys.

As built (L1): the server only orders and stores ops and checks each one's shape (`validOp`); it never needs to repair, since every client flattens the same keys with the same song-core. `LiveDoc` keeps confirmed keys plus its own pending batches; a local edit that only changed bar contents is diffed bar by bar (by object identity) and the song is patched bar by bar with a validator check of just those bars and their neighbours, so on a 1000-bar, 8-track song an edit or a bandmate's change costs about 2 ms. Structural changes (bars, sections, meters, patterns, tracks) flatten the whole song again: about 140 ms on that song on a laptop, worth improving if it shows in L3.

Gate for this milestone, a fuzz test: random editor ops by three simulated users, delivered in random interleavings, must converge to byte-identical Song JSON that validates.

## Sync, history, undo, autosave

- **Sync.** The client sends ops in batches every ~50–100 ms over one WebSocket per open project. The server gives each op a sequence number, stores it and broadcasts it. A client applies its own ops at once (optimistic); if the server ordered someone else's op on the same key after it, the client just takes the server's value.
- **Snapshots.** The server stores a Song JSON snapshot every ~200 ops or 5 minutes; a joining client loads the latest snapshot plus the ops after it.
- **Autosave changes meaning.** No 1.5 s debounce for shared songs: every op is sent at once. Locally the app keeps the last song seen as a read-only cache for offline viewing. `E_CONFLICT` and the `dirty` guard (`E_EDITING`) are not used for shared songs: Claude's writes merge like a bandmate's.
- **Undo.** The editor's snapshot history stays, but for a shared song an undo step is turned into a diff (the keys the step changed and their old values). Undo sets those keys back **only where they still hold the value your step wrote**, so it never reverts a later edit by a bandmate or by your own other device. A key a step had to leave stays left for that step, so redo can't write over it either. A change still on its way is caught by the server: an undo says what it had seen (`since`), and batch ids start with a random id of the app run (`<run>.<doc>:<n>`), which tells one member's devices apart. A change that a later edit of yours already wrote over is gone before the undo, which then takes back your own values only. Today `replaceSong` clears undo after an outside change; in a shared song outside changes no longer clear it.
- **History.** The server's op log is the history, grouped into sessions per author (10 minutes of quiet ends a session) and shown in the History dialog with preview and _Restore_, which is a set of ops. Plain library songs keep `history/` as now. Ops older than 30 days are squashed into snapshots; session boundaries are kept.
- **Offline.** Editing locks as soon as the connection drops (banner: "Offline: reconnect to edit, or make a copy"). Edits the server hadn't confirmed yet stay pending in memory and are sent when the connection comes back in the same session, so nothing typed is lost; nothing is queued across restarts.
- **Too fast.** The server takes 400 messages at once from a connection, then 40 a second, and drops the rest with an `error` of code `rate`. The app waits a second and sends its unconfirmed edits again, oldest first, 30 at a time; new edits wait behind them. Each `ops` message names the edit before it (`after`) while that one is unconfirmed, and the server drops an edit whose predecessor it doesn't have, so a member's edits are ordered as they were made. A batch id the server already has is skipped.

## Data model around the song

### Identity

A **local profile**, created when you first share or join:

```jsonc
// settings.json
"profile": { "id": "01JG…", "name": "Ville", "color": "#e8a33d" }
```

- `id` is a ULID made on this machine. No accounts, no email, no password. Joining a project gives the device a key from the server, mapped to this `id`; the server stamps every op with it, so nobody can edit as someone else.
- Claude edits as `{ "user": "01JG…", "agent": "claude" }`, i.e. "Claude (Ville's)", with its own caret colour while it works.

### Project

A project is a set of songs plus members, held by the server. Locally each shared song is a normal library folder with a `shared.json` (project id, server, last seen sequence number) and the op journal, so playback, practice stats, views and the MCP server work on it like any other song.

### Takes

Takes are files with one writer (whoever recorded them), so they don't need the op machinery:

- Uploaded to R2 as **FLAC** (the app already encodes FLAC in Rust, `flac.rs`; roughly half of WAV's ~17 MB/min). The take list is a small keyed record per take, synced like song ops, so "Mikko recorded a bass take (3:12)" appears at once and the audio follows.
  - _As built (L4):_ takes are kept on each device as the WAV the app records (mono 24-bit, about 8.6 MB a minute) and travel as FLAC ([ADR-0015](adr/0015-flac-for-shared-takes.md)): the desktop app encodes with its own small encoder and decodes with symphonia in Rust (`src-tauri/src/flac.rs`), the browser build with a TypeScript codec (`src/recording/flac.ts`) whose encoder writes the same bytes. A downloaded FLAC is stored as WAV again; takes uploaded as WAV by older versions are told apart by their first bytes and stored as they are. The server keeps the bytes as they come. The take list is a table in the room, sent as a `takes` message after catch-up and on every change, not song keys: takes never conflict (one recorder each), so they don't need the merge model.
- Everyone sees everyone's takes, grouped by person. Which take you _hear_ per track is your own choice (view state), not shared.
- Only the recorder can rename, delete or move the offset of a take. Takes stay keyed by track id, which is stable across edits.

### Notes

Comments pinned to a bar (and track): `{ at: { barId, trackId? }, text, author, resolved }`, synced as keys like everything else. Shown as markers on the tab and in the activity list. Claude can write them.

_As built:_ notes are a small table per song in the room (`apps/sync/src/notes.ts`), not song keys: they don't change the song, so they don't need the merge model or the song's undo and history. A client sends `note` / `noteDelete` over the live connection and everyone following the song gets the whole `notes` list back, as with takes. A note is `{ id, bar (bar id), track?, text, by, agent?, at, edited?, resolved? }`. Anyone in the song, viewers too, writes notes and resolves or reopens any note; only the writer edits its text; the writer or the owner deletes it. At most 500 notes per song, 2000 characters each. A note stays on its bar through bandmates' edits (bar ids), shows at every written repeat of the bar, and is listed as on a deleted bar when its bar is deleted. In the app: a marker above the bar (on the note's track, or the first one shown), the Notes dialog (Edit toolbar → Notes, or Notes in the band's panel, from the avatars in the top bar) to add, go to, edit, resolve and delete. Claude reads notes with `get_song` and writes or resolves them with `add_note`. Finding them (2026-12-22): Notes in the band's panel in the top bar (Play and Edit), whose button says how many are open, _Note on this bar…_ in the Edit-mode right-click menus and the palette (shared songs only; opens the dialog on the caret's bar, ready to type), and a toast when a bandmate's new note arrives on the open song (not for the list sent on connecting).

## Where the data lives (the backend question, explained)

"Everyone has the latest automatically" means each app has to hear about the others' changes without asking, and with design A someone has to put edits in one order. So something always online is needed.

| Option                                                               | How it works                                                                                                                           | Docs-style?                                                         | Cost to Ville                                                    | Verdict                                                                                        |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| **Fretline's own small server** (recommended)                        | A program on Cloudflare's network. Each open app keeps one connection; the server orders and stores edits and takes and forwards them. | Yes                                                                 | €0 at one band's size; ~$5/month only if it grows well past that | Best fit; works in the browser build; Fretline controls the data                               |
| **Shared cloud folder** (Dropbox, OneDrive)                          | Files copied between computers by the sync tool                                                                                        | No: seconds-to-minutes delay, no carets, two people's files collide | €0; each bandmate needs space (Dropbox free is 2 GB)             | Can't do Docs-style. Dropped.                                                                  |
| **Someone else's realtime service** (Liveblocks, Firebase, Supabase) | Their server, their SDK                                                                                                                | Yes                                                                 | Free tiers, then their pricing; their terms and data location    | Saves about a week of server code but puts a vendor under the most central part of the feature |
| **Peer-to-peer** (apps talk directly)                                | WebRTC between open apps                                                                                                               | Only while two people are online at once                            | Still needs a small server to introduce peers and relay          | Bad fit for a band that is rarely online together                                              |

### What the server involves, in plain terms

- **What it is.** A Cloudflare Worker with one **Durable Object per project**: a tiny always-reachable room that holds the project's edit log in its own SQLite database, keeps the live connections of the people who have it open, and forwards edits. Takes go to **R2** (Cloudflare's file storage). Same stack the roadmap names for the M6 remote MCP, so the two would share it. The code lives in this repo (`apps/sync`).
- **What it costs.** Cloudflare's free plan includes SQLite Durable Objects with 100,000 requests a day and 5 GB stored ([pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)). A WebSocket message counts as 1/20 of a request and idle connections cost nothing with hibernation, so even a long band session (5 people, a few thousand batched edits) is far under the daily limit. R2 is free up to 10 GB-month with free downloads, then about $0.0185 per GB-month ([pricing](https://developers.cloudflare.com/r2/pricing/)). Songs are kilobytes; takes dominate: 100 takes of 4 minutes as FLAC ≈ 3 GB. So **€0** for one band. The paid plan starts at $5/month if it grows. Ville pays; a per-project storage quota (say 10 GB) and invite-only access keep that bounded.
- **Who can get in.** No accounts in v1. The owner creates an **invite link**; opening it joins the project and gives that device its own key. Links expire after 7 days or first use; the owner can remove a member, which revokes their keys. Roles: owner, editor (default), viewer (listen and practise only). The server enforces them on every op. Accounts (sign in with Google/GitHub) only if this ever opens beyond bands Ville knows.
- **Privacy.** The server stores member names, songs and recordings: personal data under GDPR (Ville is in the EU). Needed: a short privacy note in the app, EU jurisdiction for the Durable Objects and the R2 bucket, and "delete my data" when someone leaves. Not end-to-end encrypted in v1 (the server must read ops to repair and snapshot); Ville as operator could technically read songs.
- **Fretline's principles.** Docs/01 says "local first, no accounts, no network needed". That stays true for everyone who doesn't share: the server is contacted only for shared songs and nothing else is sent. Shared songs are the one online-only part: offline they can be played, practised and copied, not edited.
- **GPL-3.0.** Running a server is not distributing it, so GPL-3.0 does not force the server code to be published; it is in the repo anyway, and Settings → Sharing → Server lets anyone point Fretline at their own copy. AGPL would oblige other people's hosted forks to share their changes; not needed now.
- **Ops.** Cloudflare runs the machines. Ville's chores: the bill (likely €0), quotas, and deploying the server when the song format changes. The server runs song-core's repair, so ops carry the song-core version and a client that is too old is asked to update before it may edit.
- **Server down.** Same as offline: shared songs are read-only until it is back; personal songs are unaffected.

## UI (sketch)

- Library: a **Shared songs** group in the left bar, separate from your own songs, with member avatars and an unread dot. _Make shared_ on a song moves it there (with its takes); _Make a copy_ on a shared song puts a personal copy in your library; _Leave_ removes it from your Shared songs (the owner can delete it for everyone).
- Song header: avatars of who is in the song now (click = jump to their caret); share button with the invite link.
- Tab: others' carets and selections in their colour; changed notes flash in the author's colour; note markers.
- Edit mode is per person: you can be editing while others only listen, and you see their carets either way.
- History dialog: sessions by author, preview, restore. Activity list: takes added, notes, offline merges.
- Tracks popover: takes grouped by person; pick which one you hear.
- Settings → Sharing: your name and colour, server address, projects and members.

## Claude as a collaborator (MCP)

- Claude's `create_song`/`update_song`/`patch_song`/`upsert_section` on a shared song go through the same diff → ops path, stamped "Claude (Ville's)", so bandmates see its changes arrive live like anyone else's. A whole-song `update_song` can no longer clobber a bandmate's concurrent edit: only the keys Claude changed relative to what it read are sent (three-way: what Claude read, what it wrote, what is current).
- `baseRevision` keeps working: for a shared song it means "the snapshot I read"; it only fails if the song was deleted.
- New tools: `list_projects`; `get_activity { songId, since? }` ("what did Mikko change since yesterday?" as readable tab, reusing `review_song`'s text form); `add_note { songId, at, text }`; presence in `get_app_status` (who is in the song and where).
- The MCP server talks to the local app's copy, not to the cloud server, so it needs no network access or keys of its own. Web build has no MCP, so Claude edits only from a desktop member's machine.

## Milestones

Effort is in focused working days (Claude threads, as before), excluding Ville's tests with real bandmates.

| #   | What                                                                                                                                                                                                             | Effort | Depends on | Verify                                                                                                            |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ---------- | ----------------------------------------------------------------------------------------------------------------- |
| L0  | Local profile (name, colour); author stamp on writes (app + MCP); ADR for live editing and stable bar ids; optional `bar.id` in the format, kept by every edit op                                                | 2–3 d  | –          | Old songs load unchanged; ids survive every editor op                                                             |
| L1  | `song-core` live model: Song JSON → keys, diff → ops, apply, repair, flatten; convergence fuzz test                                                                                                              | 8–10 d | L0         | 3 simulated users, random ops, random delivery order → identical valid songs                                      |
| L2  | Sync server (`apps/sync`): Durable Object per project, op ordering and broadcast, snapshots, invite links, device keys, roles, quotas, version check                                                             | 8–10 d | L1         | Two desktop apps and one browser tab converge; connections killed and restored mid-edit                           |
| L3  | App integration: Shared songs group, make shared/join/copy/leave, editor emits ops, remote ops applied with incremental render, carets and presence, playback-safe batching, own-changes undo, read-only offline | 8–10 d | L2         | Two people typing in the same bar see each other within 0.5 s; playback doesn't stutter; undo skips others' edits |
| L4  | Takes via R2 as FLAC: upload/download with resume, take list sync, per-person take choice                                                                                                                        | 4–5 d  | L2         | A 3-minute take reaches a bandmate on home broadband in < 1 min                                                   |
| L5  | Version history by session, restore, activity list, notes; MCP tools; privacy note, delete-my-data, member removal; security review of the server                                                                | 6–8 d  | L3         | Restore an old session while others edit; Claude summarises a bandmate's change                                   |

**L0–L5 is about 8–9 weeks.** The first usable version, live tab editing for the band without takes or history, is L0–L3, about **6 weeks**. Compared with the previous draft (a prompt on same-bar conflicts, ~2 s updates, about 6 weeks in total), Docs-style costs roughly 2–3 more weeks, mostly in the live model (L1) and the editor integration (L3).

## Security review of the server (L5, 2026-12-12)

What the sync server (`apps/sync`) accepts from the internet, and how it is bounded:

- **Who gets in.** A room is entered only with a device key (32 random bytes, stored as SHA-256) or an invite token (32 random bytes, hashed, expiring, limited uses). Removing a member deletes their device keys and closes their connections. Invite links carry everything in the URL fragment, which browsers don't send to web servers.
- **What they can send.** Every op is checked against the key grammar and value schemas (`validOp`); batches, songs, logs, takes and rooms have size caps (README limits); presence is cut down to its known fields; names are trimmed to 40 characters and colours must be `#rrggbb`. Messages over 5 MB and more than about 40 a second per connection are refused. Take uploads must state their length, which R2 enforces; take and song ids are checked before they become storage keys.
- **Who can change what.** Viewers can't edit, add takes or invite; only a take's recorder or the owner changes it; only the owner removes others or deletes the room.
- **Browsers.** CORS allows only the web build's and the desktop app's origins.
- **Open points.** Without accounts, anyone who finds the server's address can create rooms unless `CREATE_TOKEN` is set: set it when deploying. With accounts, making a room needs Bands and joining needs a signed-in account ([docs/29](29-band-rooms.md)). There is no per-IP limit on room creation (Cloudflare's own rate limiting rules can add one). Logs are never pruned, so a room's storage grows with editing up to the caps.

## Risks

- **Repair rules decide how merges feel.** Overlapping beats and Insert-mode shifts are where concurrent edits can produce odd bars. Mitigation: fuzz test in L1, flashes in the author's colour so it's visible, history to restore.
- **Re-render cost.** Drawing a long song costs far more than receiving an edit to it. Five people editing a long song at once is measured with `bench/coop.ts` on 300 and 1000 bars: on 300 bars a bandmate's edit is on screen in about 0.1 s, on 1000 bars in about 0.4 s on a desktop PC ([perf-baseline.md](perf-baseline.md#five-people-editing-one-song)); drawing every edit one by one fell further and further behind, which is why it is [paced](#remote-edits).
- **The server is a new kind of code** for this repo: it accepts input from the internet. Validate every op (size, key shape, role), use the bundle-import limits for takes, rate-limit per device, security review before anyone outside the band uses it.
- **Version skew.** Server and clients must run the same repair rules; old clients are view-only until updated.
- **Storage growth** from takes, since every take is shared: FLAC, the per-project cap, and a takes list showing each person's usage so the band can delete old ones.
- **Cost creep** if it ever opens to the public. Stays invite-only until Ville decides otherwise.

## Decisions

All decided by Ville 2026-12-12 (the online-only change is at the top of this doc):

- About 5 bandmates; Google Docs behaviour (everyone edits anytime, everyone has the latest automatically); a backend is acceptable.
- **Fretline's own small server on Cloudflare** (invite links, no accounts).
- **Same note at the same moment: last change wins**, with version history to get the other back.
- **Bandmates can join from the browser build** as well as the desktop app.
- **Every bandmate's Claude can edit shared songs**, labelled with whose it is.
- **All recorded takes are shared** automatically (your own playing recorded over the song, docs/16), within a per-project size cap (10 GB to start).
- **A project holds many songs** (the band's set); every song in it is shared with every member. _Reopened by the online-only change: one song per link may replace this._

No open questions left. Ville said go on 2026-12-12; milestones are built in order, one PR each.
