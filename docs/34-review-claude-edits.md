# 34 — Review Claude's edits to shared songs (plan)

Status: **built** (2026-12-21) with the recommended choices below, which Ville approved. Item D6 of the selling plan: "review Claude's edits first" before co-op is sold.

As built: `song-core/src/live/draft.ts` (`draftEdit`, `draftChanges`, `draftOverlap`, `barRanges`), `apps/desktop/src/shared/drafts.svelte.ts` (the store), `DraftStrip.svelte` and the outline layer in `ScoreView.svelte`, the draft path in `applySharedEdit`, and `packages/mcp-server` (`get_song` with `live`, drafted outcomes). One difference from the plan: changed bars are outlined in a fixed Claude purple, not a member colour, and on the _Current_ view the same bars are found by bar id (bars Claude added aren't there).

## Why

Today Claude's `update_song`, `patch_song` and `upsert_section` on the open shared song go straight to the band ([22](22-shared-projects.md#claude-as-a-collaborator-mcp)): the app turns the edit into ops and sends them, and everyone's score changes at once. In a band that is a trust problem: one prompt can rewrite the drummer's part before anyone has looked. The closest competitor lands AI edits in a draft that the user merges. Fretline should do the same for shared songs.

## In one paragraph

With **Review Claude's edits** on, an edit Claude makes to a shared song does not go to the band. It becomes a **draft**, kept in your own app. A bar strip above the score says "Claude drafted changes to bars 5–8, 13 — Review". Review shows the draft song with the changed bars outlined in Claude's colour, lets you flip between _Draft_ and _Current_, and play either. **Accept** sends the draft to everyone, as one change labelled Claude's, merged with whatever bandmates did meanwhile. **Discard** throws it away. Claude is told its edit was drafted, not applied, and on its next `get_song` it sees the draft so it can keep building on it.

## How a draft is represented

**Local, in the app. Nothing goes to the sync server until Accept.** No change to `apps/sync`.

One draft per shared song (not one per edit): Claude often makes several edits in a row (chunked authoring, one `upsert_section` per section), and reviewing them one by one would be tedious and order-dependent.

```ts
interface ClaudeDraft {
  songId: string; // shared-…
  base: Song; // the live song as it was when the first drafted edit arrived (bar ids assigned)
  song: Song; // the draft: base + every drafted edit, validated
  rev: number; // +1 per drafted edit; Claude's base for the next one (below)
  edits: number; // how many of Claude's tool calls are in it
  createdAt: string;
  updatedAt: string;
}
```

- **The first edit** (`sharedEdit` command with `base` = what Claude read, `song` = its version): the app computes `changeOps(base, next, liveKeys)` exactly as today, but applies them to a copy of the live keys instead of sending them. `draft.base` = the live song, `draft.song` = the result.
- **Later edits** are measured against the draft: `changeOps(cmd.base, cmd.song, draftKeys)` applied to the draft's keys. Claude reads the draft (below), so its `base` is normally the draft itself.
- **Stored** in the app's key-value store (`sharedDrafts`, by song id; files under the data dir in Tauri, as `lastSong` and the profile are), so a draft survives a restart. A draft of a song you have left or that was deleted is dropped.
- **Only your app has it.** Bandmates don't see a pending draft; they see the change when you accept it. That is the price of keeping the server untouched (see _Choices_ 1).

## How the diff is shown

The changed bars are derived from the keys: every op on `bar/<id>`, `beat/<id>/…` or `note/<id>/…` names a bar id; `writtenIndexesOf` turns ids into written bar numbers. Track, section, tempo and title changes are listed by name ("new track: Keys pad", "tempo 120 → 132", "section Bridge added").

- **Draft strip** above the score while a draft exists: "Claude drafted changes to 6 bars (5–8, 13, 14) · Review · Accept · Discard". The Library shows a small _draft_ badge on the song.
- **Review mode** (like the editor's read-only preview): the score shows the draft song, read-only, with each changed bar outlined and tinted in Claude's caret colour (the overlay layer that already draws edit flashes and note markers). Arrows / `[` `]` jump to the previous or next changed bar. A **Draft | Current** toggle swaps the score between the two; playback, loop and speed work on whichever is shown, so you can hear the change before accepting. A _What changed_ list beside it names the non-bar changes and the bars per track.
- Editing is off while reviewing; leaving Review returns to the live song.

Bars are the unit on purpose: per-note diffs in the score are hard to read in tab, and "these bars changed" with A/B playback is how a band listens to a change.

## Accept, discard, and the song changing underneath

- **Accept** recomputes the ops against the song as it is **now**: `changeOps(draft.base, draft.song, liveKeys)`, sends them as one batch labelled Claude's ("Claude (for Ville)") through the existing path, and clears the draft. This is the same three-way merge as today's direct edits: bandmates' edits since the draft started are kept, except where they touched the same note slot Claude changed, where Claude's value wins (last change wins, as in [22](22-shared-projects.md)). History shows it as Claude's change, and Restore can undo it.
- **Overlap warning:** before accepting, the app compares, for each key the draft changes, the live value with `draft.base`'s. If bandmates changed any of those keys since, Accept says "Mikko changed 3 of these notes since Claude's draft (bar 6). Accepting replaces his." with _Accept anyway_ / _Review_. In Review those bars get a second, warning outline.
- **Bars deleted underneath:** ops for a bar deleted since are dropped (delete wins, as for any late edit); the summary says "2 bars Claude changed were deleted meanwhile".
- **Discard** clears the draft. Nothing is sent. Undo of Discard: no (it's one click to ask Claude again); a confirm only if the draft has more than one edit.
- **Offline / viewer:** a draft can be reviewed offline; Accept waits until the song is editable again (button disabled with the reason).
- **Turning the setting off** with a draft pending keeps the draft; it must still be accepted or discarded.
- **Accept partially** (only some bars): not in v1 (see _Choices_ 4).

## Setting and default

A **personal setting**: Settings → Claude → "Review Claude's edits to shared songs before the band gets them", stored in `settings.json` → `claude.reviewSharedEdits`. **Default: on.**

- Personal, because the draft lives in your own app and it's your Claude: each bandmate decides for their own Claude. A per-song or per-band rule ("in this song, every Claude edit needs review") would have to be stored and enforced by the sync server, which this change can't touch.
- On by default, because the risk is asymmetric: an unreviewed edit reaches four other people; a review costs one click.

## What Claude is told

The MCP server keeps one code path: it queues `sharedEdit` and waits for the outcome, as now. The app's outcome gets a `drafted` flag:

```jsonc
// runtime/shared/<id>.json → claudeEdits[]
{
  "id": "<editId>",
  "ok": true,
  "drafted": true,
  "message": "Drafted for review: bars 5–8 changed. Nothing was sent to the band yet; Ville accepts or discards it in Fretline.",
  "at": "…",
}
```

- `update_song`, `patch_song` and `upsert_section` return `structuredContent.status: "drafted"` (vs `"applied"`), `draft: { rev, bars: [5,6,7,8], edits: 2 }`, and the revision Claude should use next. The text summary starts with **"Drafted, waiting for review"** so Claude doesn't tell the user the band already has it. The tool descriptions get one sentence: "On a shared song with review on, edits become a draft the user accepts in Fretline."
- **`get_song`** of a shared song with a pending draft returns the **draft** as `song`, plus `draft: { pending: true, rev, bars, edits }`, so Claude's next edit builds on its own work instead of undoing it. The live song is available as `get_song { id, live: true }` (needed rarely; e.g. "what does the band have now?").
- The shared-song file gains `draft: { rev, song, bars, edits, updatedAt }` while one exists, and `lastDraft: { outcome: "accepted" | "discarded", at }` afterwards, so `get_song` can tell Claude "your last draft was discarded" rather than leaving it guessing.
- **Revisions:** today revision = `seq + 1`. With a draft, Claude's revision for the draft is `seq + 1` plus a draft marker, so a bandmate's edit (seq changes) and a new draft (rev changes) are both detected: the MCP server keys the songs it has handed out by `"<seq>.<draftRev>"` internally and still returns a plain integer to Claude (a counter of what it has handed out). `E_CONFLICT` keeps its meaning.
- `add_note` is unchanged: notes are comments, not changes to the song, and go to the band directly.
- Older apps (no `drafted` in outcomes) behave as today; the MCP server needs no version check.

## Personal songs

**Unchanged.** Claude's edits to your own songs land in `song.json` as now; you see them at once, the editor's undo and `history/` take them back, and nobody else is affected. (A "review every Claude edit" for personal songs could reuse the same Review mode later; not asked for.)

## Choices (approved by Ville, 2026-12-21)

1. **Who reviews.** _(recommended)_ **You**, the person whose Claude made the edit; your bandmates see the change only when you accept. The alternative, **any bandmate** sees the pending draft and can accept it, needs a new kind of message on the sync server: not possible in this change (another session owns `apps/sync`), possible later on top of this design.
2. **Setting scope and default.** _(recommended)_ **Personal setting, on by default.** Alternatives: off by default (opt-in), or per song (needs the server).
3. **Drafts stacking.** _(recommended)_ **One draft per song that grows** with each of Claude's edits, reviewed together. Alternative: one draft per tool call, each accepted on its own (more clicks, order matters).
4. **Partial accept.** _(recommended)_ **Not in v1**: accept all or discard all; ask Claude to redo the parts you don't want. Alternative: tick bars to keep (≈ +2 days; mixed bars across tracks make it fiddly).
5. **Personal songs.** _(recommended)_ **Unchanged.**

## Build plan (after OK)

| Step | Where                 | What                                                                                                                                               |
| ---- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `song-core/src/live`  | `draftEdit(draftOrLive, cmdBase, cmdSong)`, `changedBars(ops, song)`, `overlap(base, draft, live)`; unit tests                                     |
| 2    | `apps/desktop`        | `ClaudeDrafts` (store, apply, accept, discard), setting, `applySharedEdit` branches on it, shared file gets `draft`/`lastDraft`, outcome `drafted` |
| 3    | `apps/desktop` UI     | Draft strip, Review mode with outlined bars, Draft/Current toggle, overlap confirm, Library badge, Settings → Claude toggle                        |
| 4    | `packages/mcp-server` | `get_song` returns the draft (+`live`), revisions keyed by seq and draft rev, `status: "drafted"` in the three edit tools, descriptions; tests     |
| 5    | docs                  | 05, 09, 22 updated; CHANGELOG                                                                                                                      |

No Rust changes: the store and the runtime files already exist.
