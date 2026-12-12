# 22 — Shared projects (plan)

Status: **plan, nothing built.** Revised 2026-12-12 after Ville's answers: about **5 bandmates**, changes should **show up all the time** (live, not "send me your changes later"), backend is **acceptable**. Remaining questions are at the end.

## In one paragraph

A band of about five shares a project in Fretline. When Mikko changes the bass line, everyone else who has the song open sees it within a couple of seconds, with Mikko's name and colour on the bars he touched. Takes recorded by anyone show up in everyone's Tracks popover a little later (audio is big). Everyone can keep working offline; changes go out when they reconnect. Bandmates who don't install the app can join from the browser build. Claude can be a collaborator for whoever runs it. This needs a **small server** run by Ville on Cloudflare, which costs nothing at one band's size (numbers below). Nobody needs an account: joining is an invite link.

## What "shared projects" means here

**Reading chosen:** a band of ~5 works on the same songs. Each person has their own Fretline (desktop or browser). Changes reach the others **live**: within ~2 seconds while both are online, and on reconnect otherwise.

Other readings, and where they land:

| Reading | Where it is in this plan |
|---|---|
| A **shared library** across my own PCs | Falls out of the same server (a project with one member), or the no-server shared folder in [Alternatives](#alternatives-to-running-a-server). |
| **Keystroke-level co-editing** of the same bar (two carets typing in one bar, Google Docs style) | Not planned. See [What "updates all the time" looks like](#what-updates-all-the-time-looks-like): same-bar edits get a soft lock instead, which suits music better. |
| **Send a song to a friend** | Already shipped: `.fretline` bundles (PR 92). Kept as is, plus an "export project" for backups. |
| **Public gallery** | Out of scope. |

## What exists today that this builds on

- **Song JSON** with `meta.revision`, `updatedBy` (`claude` \| `user`), `editedBy`, and `history/` of the last 20 revisions ([03](03-song-format.md), [09](09-storage.md)). Writes are guarded by `baseRevision` and refused with `E_CONFLICT`.
- **Takes** in `library/<id>/recordings/takes.json` + `<take>.wav`, keyed by track id, one writer (the app) ([16](16-recording.md)).
- **Bundles**: zip of `bundle.json` + song file + chosen takes; Rust streams the export, import streams and checks every entry.
- **Library watcher** on `library/` (Rust `notify`), atomic writes with Windows retry, trash with 30-day purge.
- **MCP server** reads and writes the same data dir; the heartbeat says what the editor is doing (`editor.dirty` blocks Claude's writes with `E_EDITING`).
- **Web build** on GitHub Pages: no backend, IndexedDB storage, no MCP.
- Principle 5 in [01](01-vision.md): *local first, no accounts, no network needed, no telemetry.* The server below is used only by shared projects, so this still holds for everything else (see [option A](#what-option-a-involves-in-plain-terms)).

## The core problem: two writers on `song.json`

Everything else is easy. The hard part is that today `song.json` is one file with one linear `revision`. Two people editing it in a synced folder gives either a lost update (last sync wins) or a sync tool's "conflicted copy" file the app ignores. Bundles have the same problem one step later: re-importing a friend's version can only replace yours or make a copy.

**Decision proposed: never have two writers on one file.** Every person (and Claude, per person) writes only their own files. The song's current state is *computed* from everyone's revisions by a three-way merge in `song-core`. This one rule makes the same design work over Dropbox/OneDrive/Google Drive/Syncthing, over git, over bundles sent in a chat, and later over a server, because none of them ever has to resolve a file conflict.

## Data model

### Identity

A **local profile**, created on first use of sharing (not at install):

```jsonc
// settings.json
"profile": { "id": "01JG…", "name": "Ville", "color": "#e8a33d" }
```

- `id` is a ULID made on this machine. No accounts, no email, no password. When the profile joins a server project, the server also issues a per-device key and maps it to this `id`.
- Claude writes as `claude` *on behalf of* the profile that ran the MCP server: author `{ "user": "01JG…", "agent": "claude" }`. So "Claude (Ville's)" and "Claude (Mikko's)" are told apart.
- With the server, the author of a revision is checked against the device key that uploaded it, so nobody can write as someone else. In a shared folder (option B) anyone with write access could; that is the sync tool's trust model.

`meta.updatedBy` / `editedBy` keep their current values for old songs; shared songs add `meta.authors[]` (profile ids that ever wrote) and revisions carry the full author object.

### Project

A **project** is a folder with a manifest and one or more songs. MVP UI treats a one-song project as the common case (a band working on one song), but a setlist of songs fits without a format change.

```
<project root>/                    # in the library (synced via the server), or in a shared folder (S6)
├─ project.json                    # id, name, members (advisory), created
├─ songs/<songId>/
│  ├─ revs/<profileId>/<ulid>.json # one Song JSON revision per file, written once, never changed
│  ├─ takes/<profileId>/takes.json # that person's takes index (same shape as docs/16)
│  ├─ takes/<profileId>/<take>.wav
│  └─ notes/<profileId>.jsonl      # comments, append-only, one writer
└─ members/<profileId>.json        # name, colour, last seen; written by that person only
```

`project.json` is the one file with a shared writer (the owner); it changes rarely, and a stale copy is harmless.

### Revisions as a graph

Each revision file:

```jsonc
{ "id": "01JG7…", "parents": ["01JG5…", "01JG6…"],   // 1 parent normally, 2 after a merge
  "author": { "user": "01JG…", "agent": "claude" },    // agent omitted for a person
  "createdAt": "…", "summary": "Bass: new verse line", // summary optional, Claude fills it
  "song": { …Song JSON… } }
```

- Revisions are immutable and named by ULID, so files from different people never collide and a sync tool only ever *adds* files.
- **Head** = the revisions nobody has used as a parent. One head: that is the song. Several heads: the app merges them (below) and writes the merge as a new revision of its own with both as parents. Two people merging the same heads at once produce two equivalent merges; the next merge of those is trivial (identical content), so it converges.
- `meta.revision` stays as a per-song counter for the existing MCP `baseRevision` contract: the MCP server maps it to "the head I last read". `E_CONFLICT` keeps working.
- Size: a Song JSON is typically 5–60 KB, so even 500 revisions are a few MB. Compaction (squash old revisions into a snapshot, keep the last N per author) is a later chore, not MVP.
- Plain library songs stay exactly as today. A song only moves to the `revs/` layout when it joins a project. Leaving a project writes the head back as a normal `song.json`.

### Takes and ownership

Takes are already the easy part: a take is a file only its recorder writes. Per-person `takes/<profileId>/` folders mean:

- Everyone sees everyone's takes, grouped by person in the Tracks popover; **who is active** is a per-person view choice (my mix can use Mikko's bass take and my own guitar take), stored in my view state, not in the shared files.
- Only the owner can rename, delete or nudge the offset of a take. Others can *copy* a take's offset into their own view if their latency differs (it shouldn't: the offset is about the recorder's interface).
- Takes are keyed by track id. Since tracks are merged by id (below), takes survive structural edits as they do today.
- Size is the real cost: a take is ~17 MB/min of 48 kHz 24-bit WAV. A band song with 30 takes of 4 minutes is ~2 GB. Proposal: shared takes are stored as **FLAC** (the app already encodes FLAC in Rust for export, `flac.rs`), roughly half the size, lossless. Local takes stay WAV.

### Notes

`notes/<profileId>.jsonl`, one line per note: `{ id, at: { section, bar, trackId? }, text, createdAt, resolves? }`. Shown as small markers on the tab and in an activity list. Append-only with one writer, like stats. Claude can write notes too (S4).

## Merging (song-core, pure, testable)

Three-way merge of Song JSON given `base` (common ancestor in the graph), `ours`, `theirs`. The unit of merge follows the format's own structure, so the common band case (guitarist edits the guitar, bassist edits the bass) never conflicts:

| Part | Keyed by | Rule |
|---|---|---|
| `meta` fields, `tempo`, `timeSignature`, `key` | field | Take the side that changed; both changed differently → conflict |
| `tracks[]` | track `id` | Add/remove/props per track; both changed the same prop → conflict |
| `patterns` | pattern id | Whole pattern is the unit |
| `sections[]` | section `id` | Add/remove/rename/repeat per section |
| bars inside a section | aligned by diff3 against base (LCS on bar content, as `editor/removed.ts` already does for flashes) | Insert/delete merge if they don't overlap; overlapping structure edits → conflict on that bar range |
| one bar's track cell `bars[i].tracks[trackId]` | (section, aligned bar, track) | The real unit of work. Different cells: merge. Same cell changed both ways → conflict |
| bar-level `tempo`/`timeSignature`/`marker` | field per aligned bar | As meta |
| `arrangement` | list diff3 | Both changed → conflict (rare, cheap to resolve by picking) |

After merging, the result runs through `validate` and `compact()`. A merge that validates with no conflicts is applied silently and shows in the activity list ("Merged Mikko's bass changes"). A merge with conflicts opens a **conflict view**: per conflicting cell or range, *Mine / Theirs / Both versions as a copy of the section*, with both played back on request. Until resolved, the song shows the last clean head and a banner.

Why not a CRDT (Automerge, Yjs)? A CRDT gives automatic merges but the merge result of two musical edits to the same bar is noise either way, and it would mean rewriting the editor's pure ops (`song-core/src/edit`) on a CRDT document, replacing Song JSON on disk as the source of truth, and losing the "files you can read and back up" property. Three-way merge on the format we already validate is smaller and keeps everything else unchanged. Revisit only if live co-editing (S6) becomes a goal; [Automerge 3](https://automerge.org/blog/automerge-3/) is the candidate then.

## What "updates all the time" looks like

Fretline already autosaves the tab editor 1.5 s after your last edit. In a shared project each save becomes a revision that the server forwards to everyone who has the project open, and their app merges it in. Concretely, with Ville and Mikko both in the Chorus:

| Situation | What happens |
|---|---|
| Ville edits the guitar in bar 3, Mikko edits the bass in bar 3 | Both see the other's notes appear about 1–2 s after they stop typing. No prompt, no conflict: different tracks merge cleanly. Changed bars get a brief highlight in the other person's colour (the editor already flashes removed notes, PR 145). |
| Ville is listening (not editing) while Mikko edits | Ville's tab updates in place, playback keeps going (same path as Claude's live edits today). |
| Both want to edit **the guitar in bar 3** | Presence shows Mikko's caret on that bar in his colour ("Mikko is editing"). If Ville starts typing there he gets a one-line warning; that cell is *soft-locked* for as long as Mikko's caret is on it plus a few seconds. |
| Both type in that same cell anyway (or one of them was offline) | The second save to arrive gets a small prompt on that bar only: **Keep mine / Keep Mikko's / Keep both** (both = a copy of the bar range in a new section). Everything else in the song has merged already. |
| Someone deletes or moves a section another person is editing | Same prompt, on the section. Nothing is lost: the old revision stays in history. |
| Someone records a take | Their bandmates see "Mikko recorded a bass take (3:12)" right away; the audio arrives after upload (~25 MB for a 3-minute take as FLAC, so seconds to a minute). Each person chooses which takes they hear. |

Why not merge two people typing in the same bar note by note (a CRDT, as Google Docs does with letters)? Because the merged result of two people's simultaneous guesses at the same riff is not a riff. A soft lock plus a three-way merge on everything else gives "always up to date" without producing musical noise, and keeps the song as plain Song JSON files. A CRDT is noted as a later option ([Automerge 3](https://automerge.org/blog/automerge-3/)) only if same-bar co-typing becomes a real need.

Revision volume: autosave every ~1.5 s while typing would make hundreds of tiny revisions. The server keeps every revision for ~10 minutes, then squashes each person's consecutive revisions into one per edit session, as the editor already does for `history/` locally.

## Where the data lives (the backend question, explained)

"Live for five people" means each app has to hear about the others' changes without being asked, so something always online has to pass them along. There are four ways to do that.

| Option | How it works | Live? | Cost to Ville | Effort | Verdict |
|---|---|---|---|---|---|
| **A. Fretline's own small server** (recommended) | A program running on Cloudflare's network. Each open app keeps one connection to it; the server stores revisions and takes, and forwards changes to everyone in the project. | Yes, ~1–2 s | €0 at one band's size; ~$5/month only if it grows well past that | ~6 weeks (S0–S5) | Best fit: live, works in the browser build, invite links, Fretline controls the data |
| **B. Shared cloud folder** (Dropbox, OneDrive, Google Drive) | Everyone's Fretline writes into one shared folder; the sync tool copies files between computers. No Fretline server. | Mostly: Dropbox/OneDrive usually sync in seconds to a minute, but not guaranteed, and there's no presence or soft lock | €0 for Ville; each bandmate needs space (Dropbox free is 2 GB and a shared folder counts against everyone's quota, so takes fill it fast) | ~3 weeks (S0, S1, S6) | Good stepping stone or "no server" fallback, not live enough for co-editing, desktop only |
| **C. Someone else's sync service** (Supabase, Firebase, Liveblocks…) | Their server instead of ours, through their SDK | Yes | Free tiers, then their pricing; free projects may pause when idle | ~5 weeks | Saves little over A, adds a vendor (lock-in, their terms, their data location) |
| **D. Peer-to-peer** (apps talk directly) | Apps connect to each other directly (WebRTC) | Only while both people are online at once | Still needs a small server to introduce peers, plus relays when networks block direct links | ~7 weeks | Bad fit: in a band people are rarely online together, so changes would wait for someone to be online at the same time |

### What option A involves, in plain terms

- **What it is.** A Cloudflare Worker (a small program on Cloudflare's servers) with one **Durable Object per project**. A Durable Object is a tiny always-reachable room: it holds the project's revision list in its own database, keeps the live connections of the people who have it open, and forwards changes. Takes go to **R2** (Cloudflare's file storage). Same stack the roadmap already names for the M6 remote MCP, so the two would share it.
- **What it costs.** Cloudflare's free plan includes Durable Objects (SQLite) with 100,000 requests/day and 5 GB stored ([pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)); idle connections cost nothing with WebSocket hibernation. R2 is free up to 10 GB-month with free downloads, then about $0.0185 per GB-month ([pricing](https://developers.cloudflare.com/r2/pricing/)). One band: song revisions are kilobytes; takes dominate. 100 takes of 4 minutes as FLAC ≈ 3 GB, so **€0**. If it grows, the paid plan starts at $5/month. Ville pays; to keep that bounded, the server has a per-project storage quota (say 10 GB) and is invite-only.
- **Who can see what.** No accounts in v1. The project owner creates an **invite link**; opening it in Fretline joins the project, and the server gives that device its own key. The owner can remove a member (revokes their keys). Honest limit: anyone who gets an unused invite link can join, so links expire after 7 days or first use. Accounts (sign in with Google/GitHub) are only needed if this ever opens beyond bands Ville knows.
- **Privacy.** The server stores names the members typed, their songs and their recordings. That is personal data under GDPR (Ville is in the EU): it needs a short privacy note in the app, data stored in the EU (Cloudflare jurisdiction setting), and "delete my data" when someone leaves. Songs are not end-to-end encrypted in v1; Ville, as the operator, could technically read them. E2E encryption is possible later (a key in the invite link) but makes server-side squashing and quotas harder.
- **Fretline's principles.** Docs/01 says "local first, no accounts, no network needed". This keeps all of that for anyone who doesn't use sharing: the server is used only by shared projects, the app works offline, and nothing is sent unless a song is in a project.
- **GPL-3.0.** Running a server is not distributing it, so GPL-3.0 doesn't force the server code to be published; it lives in this repo anyway (`apps/sync`), so anyone can run their own server and point Fretline at it (Settings → Sharing → Server). AGPL would oblige other people's hosted forks to publish their changes; not needed now.
- **Ops.** Cloudflare runs the machines; Ville's chores are the bill (likely €0), the quota, and updating the server when the format changes. The app must handle the server being down: everything keeps working locally and syncs later.

### Alternatives to running a server

Option B is kept as an offline/no-server path and as a stepping stone: the same per-person files ([Data model](#data-model)) go into a shared Dropbox/OneDrive folder, and the app's existing library watcher picks up others' revisions. It works today's way (no server, nothing for Ville to run) but gives no presence, no soft locks, no browser build, and speed depends on the sync tool. Bundles (`.fretline` export of a whole project, import merges) stay as a backup and hand-off path.

## Transports, summarised

| | Server (A) | Shared folder (B) | Bundle |
|---|---|---|---|
| Live | ~1–2 s | seconds to minutes | no |
| Browser build | yes | Chromium only, no watcher | yes |
| Presence, soft locks | yes | no | no |
| Permissions enforced | by the server (owner, editor, viewer) | only the sync tool's sharing | n/a |
| Cost to Ville | €0 at band size | €0 | €0 |

All three move the same files: immutable revisions, takes, notes, member cards. None overwrites anything, so none needs file-level conflict handling.

## Permissions

Roles per project: **owner** (invites, removes, deletes the project), **editor** (default for bandmates), **viewer** (listen and practise only, e.g. a session player or a teacher). With the server these are enforced on every upload; in a shared folder they are advisory. In every case nobody can destroy another person's work: deletes are new revisions, and takes and notes are only ever written by their owner.

## Offline behaviour

Every write is local first, exactly as now. Offline, a shared song keeps working; your revisions and takes queue and upload when the connection returns, then merge. The longer two people work apart, the more likely the same-bar prompt appears, but the rest merges silently. A merge never lands under an open Edit session with unsaved changes; it waits for the autosave (as `E_EDITING` does for Claude today).

## UI (sketch)

- Library: projects as a group with member avatars and an unread dot; "Shared" filter.
- Song header: avatars of members, "3 new changes" button → **Activity** list (revisions with author and summary, takes added, notes), each entry jumps to the bar; *Compare* plays or shows before/after (reuses the History dialog and flash-removed diff).
- Tab: coloured margin marks on bars changed since I last looked, note markers.
- Tracks popover: takes grouped by person.
- Share dialog: *Share as project…* (creates the project on the server and copies an invite link). Settings → Sharing: your name and colour, server address, projects and members.
- Conflict view as described above.

## Claude as a collaborator (MCP)

Claude is already a co-author today (`updatedBy: claude`, history, Undo on Claude's change). In a project it becomes one more member:

- Claude's writes go into `revs/<profileId>/` with `agent: "claude"` and a required `summary`, so bandmates see "Claude (Ville's): doubled the chorus riff an octave up".
- New tools: `list_projects`, `get_activity { projectId, since? }` ("what did Mikko change since yesterday?" as a readable diff, using `review_song`'s text form), `add_note { songId, at, text }`, and `merge_help { songId }` that returns the conflict in text-tab form so Claude can propose a resolution the user applies.
- Writes need the current head as base, exactly like `baseRevision` now. Claude never resolves a conflict on its own: it proposes, the user applies.
- Good uses: summarise a bandmate's changes, write a bass line under someone else's guitar riff, transcribe a bandmate's take and compare it with the tab, leave practice notes for a student.
- Web build has no MCP, so Claude collaborates only from a desktop member's machine.

## Milestones

Effort is in focused working days (Claude threads, as before), excluding Ville's checks with real bandmates.

| # | What | Effort | Depends on | Verify |
|---|---|---|---|---|
| S0 | Local profile (name, colour); author object on every write (app + MCP); takes record who recorded them | 1–2 d | – | Old songs unchanged; MCP writes carry the profile |
| S1 | `song-core` revision graph + three-way merge + conflict model, fuzz-tested (random edit ops on two branches, merge, validate) | 5–7 d | S0 | Merges never produce an invalid song; different-track edits never conflict |
| S2 | Sync server MVP (`apps/sync`): Worker + Durable Object per project, invite links, device keys, revision upload/download, live push over WebSocket, squashing, quota. App: Settings → Sharing, "Share as project", join by link, live merge into the open song | 8–10 d | S1 | Two desktop apps and one browser tab see each other's edits within 2 s; offline edits merge on reconnect |
| S3 | Takes over R2 as FLAC: upload/download with resume, per-person takes in the Tracks popover, quota display | 4–5 d | S2 | 3-minute take reaches a bandmate on home broadband in < 1 min |
| S4 | Presence (who's in which bar), soft locks, changed-bar highlights, same-bar prompt, Activity list | 4–5 d | S2 | Two people in the same cell get the warning and, if forced, the prompt |
| S5 | Notes on bars; MCP `list_projects`, `get_activity`, `add_note`, `merge_help`; privacy note, delete-my-data, member removal | 3–4 d | S2 | Claude summarises a bandmate's change correctly |
| S6 | *Optional.* Shared-folder transport (option B) and project bundles | 4–6 d | S1 | Real Dropbox/OneDrive folder on Windows |
| S7 | *Optional, not planned.* Keystroke-level co-editing (CRDT) | 6+ weeks | S4 | – |

**S0–S5 is about 6 weeks** and gives the live band experience. S0–S2 (about 4 weeks in) is the first usable version: live tab edits between bandmates, without takes or presence.

## Risks

- **Merge quality.** Bar alignment is the risky part; a bad alignment makes clean edits look like conflicts. Mitigation: fuzz test in S1; "Keep both" means nothing is lost.
- **Server is a new kind of code** for this repo: security (it accepts uploads from the internet), abuse (free file hosting), uptime. Mitigation: invite-only, quotas, size checks on upload (same limits as bundle import), a security review before S2 ships to anyone outside the band.
- **Storage growth** from takes. FLAC, per-project quota, "share only active takes" default.
- **Two song layouts** (plain `song.json` vs `revs/`): both the app and the MCP server read both. Keep the resolution in `song-core` so it exists once (like `resolveDataDir`).
- **Cost creep** if the server ever opens to the public. Stays invite-only until Ville decides otherwise.

## Open questions for Ville

Answered 2026-12-12: about 5 bandmates; changes should show up all the time; a backend is acceptable.

1. **Go with option A** (Fretline's own small server on Cloudflare, €0 at band size, invite links, no accounts)? Default: yes.
2. **Same bar at the same time:** is the soft lock + "Keep mine / theirs / both" prompt OK, or do you need two people typing in one bar at once? Default: soft lock.
3. **Do all bandmates install the desktop app,** or should some join from the browser? Default: both work.
4. **Takes:** shared automatically when recorded, or only when you tick them? Default: only your active take per track is shared automatically; others on request.
5. **Setlists:** one song per project, or a project holding the band's whole set? Default: a project holds many songs.
6. **Claude:** can every bandmate's Claude edit shared songs, or only yours? Default: every editor's Claude, labelled with whose it is.
