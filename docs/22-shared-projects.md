# 22 — Shared projects (plan)

Status: **plan, nothing built.** Open questions for Ville are at the end; the defaults below are what gets built if he accepts them.

## What "shared projects" means here

**Reading chosen:** a few people (a band, a teacher and a student, two friends writing a song) work on the same song over days or weeks. Each person has their own Fretline. They edit the tab, record their own takes, leave notes, and see what the others changed. Claude can be one of the collaborators. Work is **asynchronous**: people are rarely in the app at the same time, and the app must keep working offline.

Other readings, and where they land in this plan:

| Reading | Where it is in this plan |
|---|---|
| A **shared library folder** (my whole library on Dropbox, used from two PCs) | Mostly the same machinery as S3, but for one person. Cheaper version: [09 Backup & sync](09-storage.md#backup--sync) already suggests `FRETLINE_HOME` in a synced folder; S1 makes that safe. |
| **Live co-editing** (two carets in the same tab, Google Docs style) | S6, not recommended now. Needs a server and a CRDT rewrite of the edit layer. Cheap substitute: presence and "Ville is editing Chorus" in S5. |
| **Send a song to a friend** | Already shipped: `.fretline` bundles ([09 Song bundles](09-storage.md#song-bundles), PR 92). Today an import is a *new* song; S2 turns a re-import into a merge. |
| **Public gallery / song sharing site** | Out of scope. Different product (moderation, copyright). |

## What exists today that this builds on

- **Song JSON** with `meta.revision`, `updatedBy` (`claude` \| `user`), `editedBy`, and `history/` of the last 20 revisions ([03](03-song-format.md), [09](09-storage.md)). Writes are guarded by `baseRevision` and refused with `E_CONFLICT`.
- **Takes** in `library/<id>/recordings/takes.json` + `<take>.wav`, keyed by track id, one writer (the app) ([16](16-recording.md)).
- **Bundles**: zip of `bundle.json` + song file + chosen takes; Rust streams the export, import streams and checks every entry.
- **Library watcher** on `library/` (Rust `notify`), atomic writes with Windows retry, trash with 30-day purge.
- **MCP server** reads and writes the same data dir; the heartbeat says what the editor is doing (`editor.dirty` blocks Claude's writes with `E_EDITING`).
- **Web build** on GitHub Pages: no backend, IndexedDB storage, no MCP.
- Principle 5 in [01](01-vision.md): *local first, no accounts, no network needed, no telemetry.* Any backend is a change of principle and is Ville's call (Q4).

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

- `id` is a ULID made on this machine. No accounts, no email, no password.
- Claude writes as `claude` *on behalf of* the profile that ran the MCP server: author `{ "user": "01JG…", "agent": "claude" }`. So "Claude (Ville's)" and "Claude (Mikko's)" are told apart.
- Honest limit: without a server anyone with write access to the folder can write files claiming to be anyone. That is the same trust model as a shared Dropbox folder. Signing revisions (ed25519 key per profile) is possible later and is listed as optional, not planned.

`meta.updatedBy` / `editedBy` keep their current values for old songs; shared songs add `meta.authors[]` (profile ids that ever wrote) and revisions carry the full author object.

### Project

A **project** is a folder with a manifest and one or more songs. MVP UI treats a one-song project as the common case (a band working on one song), but a setlist of songs fits without a format change.

```
<project root>/                    # inside the library, or in a synced folder (S3)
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

## Transports

All transports carry the same thing: revision files, take files, note lines, member files. None needs special conflict handling because nothing is overwritten.

### T1 — Bundles (works everywhere, including the web build)

Bundle format v2 adds `project.json` and the `revs/`, `takes/`, `notes/` folders. Import checks `project.id`:

- Unknown project → new project (like today).
- Known project → **add the files I don't have** and merge heads. "Send me your changes" over WhatsApp/Discord/email works with no setup. Export can be "everything" or "only what's new since <member> last sent me a bundle" (takes are the big part).
- Same safety checks as today's import (paths, sizes, CRC, `checkImport` on every revision).

### T2 — Shared folder (desktop, no backend)

"Add project folder…" points the app at a folder inside Dropbox, OneDrive, Google Drive for desktop, iCloud Drive or Syncthing. The app watches it like `library/` and shows the project in the library with a shared badge.

- Works because every file has one writer and is never modified after it's complete (`project.json` and `members/` aside). Write to `*.tmp-*` and rename, as now; readers already ignore tmp files.
- Partial sync: a revision whose parent hasn't arrived yet waits; a take whose WAV/FLAC isn't complete shows "syncing". Sync tools' "conflicted copy" files are only possible for `project.json`; the app reads the newest and logs the rest.
- Online-only placeholders (OneDrive Files On-Demand, Dropbox online-only) make reads slow or fail; the app asks the tool to keep the folder offline where it can, and otherwise shows "not downloaded".
- **git** is the same layout in a repo (commit = new files only, so merges never conflict). Good for technical users; no UI for it in MVP.
- Not available in the browser build, except Chromium's File System Access API on a locally synced folder (read/write, no watcher; poll on focus). Firefox/Safari: bundles only.

### T3 — Hosted sync (needs a backend; Ville's decision)

A small service that stores the same files: Cloudflare Worker + R2 (blobs: revisions, takes) + D1 (projects, members, invites, file index). It is the same stack the roadmap already names for M6 remote MCP ([10](10-roadmap.md)), so they would share accounts.

| | |
|---|---|
| Gains | Invite links, works on the web build and on phones, real permissions (server enforces viewer/editor), presence, no user setup |
| Accounts | OAuth sign-in (GitHub/Google). Needed to enforce permissions at all |
| Cost | R2 has a free tier (10 GB-month) and no egress fees ([pricing](https://developers.cloudflare.com/r2/pricing/)); takes dominate storage, so per-project quotas are needed before it's opened to anyone |
| Privacy | Personal data (accounts, recordings of people's playing) on a server run by Ville: EU GDPR applies (privacy notice, deletion on request, data location). Breaks the "no accounts, no network" principle unless strictly opt-in |
| Ops | Someone is on call for it; abuse (people using it as free file hosting) |
| GPL-3.0 | Running a server is not "distribution", so GPL-3.0 does not require publishing server code; it can live in this repo anyway. Anyone can self-host it. AGPL would be the choice if forks running the service should have to share changes; not needed for a hobby service |

Recommendation: **build T1 and T2 first; decide T3 after real use.** T1+T2 cover a band with a shared Dropbox folder at zero running cost and no change to the local-first principle.

## Permissions

| Transport | What's enforced |
|---|---|
| Bundles | Nothing to enforce: you choose what to import |
| Shared folder | Only what the sync tool enforces (e.g. a Dropbox view-only share). `project.json` roles (`owner`, `editor`, `viewer`) are **advisory**: the app hides editing for viewers but can't stop a determined user |
| Hosted | Server enforces roles per upload |

In every case nobody can *destroy* another person's work: deletes are new revisions (the old ones stay), and takes/notes are only ever written by their owner.

## Offline behaviour

Unchanged from today: every write is local first. Shared-folder and hosted projects queue nothing special; files sync when the tool or the app gets a connection. Merges happen when new revisions arrive. A long offline session that diverges a lot just produces a bigger merge with possible conflicts. The editor's autosave keeps working; a merge never happens under an open Edit session with unsaved changes (`dirty`), it waits for the autosave, like `E_EDITING` does for Claude today.

## UI (sketch)

- Library: projects as a group with member avatars and an unread dot; "Shared" filter.
- Song header: avatars of members, "3 new changes" button → **Activity** list (revisions with author and summary, takes added, notes), each entry jumps to the bar; *Compare* plays or shows before/after (reuses the History dialog and flash-removed diff).
- Tab: coloured margin marks on bars changed since I last looked, note markers.
- Tracks popover: takes grouped by person.
- Share dialog: *Share as project…* (creates the project, picks bundle or folder).
- Conflict view as described above.

## Claude as a collaborator (MCP)

Claude is already a co-author today (`updatedBy: claude`, history, Undo on Claude's change). In a project it becomes one more member:

- Claude's writes go into `revs/<profileId>/` with `agent: "claude"` and a required `summary`, so bandmates see "Claude (Ville's): doubled the chorus riff an octave up".
- New tools: `list_projects`, `get_activity { projectId, since? }` ("what did Mikko change since yesterday?" as a readable diff, using `review_song`'s text form), `add_note { songId, at, text }`, and `merge_help { songId }` that returns the conflict in text-tab form so Claude can propose a resolution the user applies.
- Writes need the current head as base, exactly like `baseRevision` now. Claude never resolves a conflict on its own: it proposes, the user applies.
- Good uses: summarise a bandmate's changes, write a bass line under someone else's guitar riff, transcribe a bandmate's take and compare it with the tab, leave practice notes for a student.
- Web build has no MCP, so Claude collaborates only from a desktop member's machine.

## Milestones

Effort is in focused working days for one developer (Claude threads, as with earlier milestones), excluding Ville's checks on real sync tools.

| # | What | Effort | Depends on | Verify |
|---|---|---|---|---|
| S0 | Local profile; author object on writes (app + MCP); takes record `by` | 1–2 d | – | Old songs unchanged; MCP writes carry the profile |
| S1 | `song-core` revision graph + three-way merge + conflict model, with a fuzz test (random edit ops on two branches, merge, validate) | 5–7 d | S0 | Merge never produces an invalid song; band cases (different tracks) never conflict |
| S2 | Project layout in the library; bundle v2 export/import with merge; conflict view; activity list | 5–7 d | S1 | Two data dirs swapping bundles converge to the same head |
| S3 | Shared-folder projects (desktop): watcher, partial-sync handling, FLAC takes, members | 4–6 d | S2 | Ville + one other person on a real Dropbox/OneDrive folder, Windows; online-only placeholders |
| S4 | Notes, changed-bar marks, MCP `list_projects` / `get_activity` / `add_note` / `merge_help` | 3–4 d | S2 | Claude summarises a bandmate's change correctly |
| S5 | *Optional, needs Q4.* Hosted sync (Worker + R2 + D1), OAuth, invites, enforced roles, presence, web build support | 3–5 weeks + ongoing ops | S2 | Separate security and privacy review before opening it |
| S6 | *Not recommended now.* Live co-editing (CRDT, websockets) | 6+ weeks | S5 | – |

S0–S4 is about 3–4 weeks of work and needs no server. S2 alone already gives a working "send changes back and forth" loop.

## Risks

- **Merge quality.** The bar-alignment step is the risky part; a bad alignment makes clean edits look like conflicts. Mitigation: fuzz test in S1, and conflicts always offer "keep both as copies", so nothing is lost.
- **Sync tools.** Each behaves differently with many small files, placeholders and renames. Only Ville's own setup can be tested end to end; the docs should say which ones were tested.
- **Storage growth.** Takes. FLAC plus a "only active takes" default when sharing, as the Share dialog already does.
- **Two library layouts** (plain `song.json` vs `revs/`) means the MCP server and the app both read both. Keep the resolution in `song-core` so it exists once (like `resolveDataDir`).

## Open questions for Ville

1. **Who collaborates, and how many?** Bandmates (2–5 people), teacher and students, or you across your own machines? This sets whether permissions matter at all.
2. **Live or async?** This plan assumes async (days, not seconds). Is real-time co-editing a goal, or is "see what changed" enough?
3. **Where should shared data live?** Bundles sent in chat, a shared Dropbox/OneDrive/Drive folder, or a Fretline service?
4. **Is a backend acceptable?** It means accounts, a privacy notice, running costs and someone looking after it, and it changes the "no accounts" principle. Default: no backend; S0–S4 only.
5. **Do collaborators all use the desktop app,** or must the browser build work as a full member? (Browser = bundles only, unless S5.)
6. **Takes:** share them by default, or only when ticked? FLAC for shared takes OK?
7. **Unit:** one song per project, or setlists of songs from day one? (Format supports both; affects UI only.)
8. **Claude:** should a bandmate's Claude be able to write to the shared song, or only the owner's?
