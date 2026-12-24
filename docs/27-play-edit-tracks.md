# 27 — Play, Edit and Tracks

Status: **M0–M5 built** (modes, Edit track menu, Ctrl+1/2/3; caret per track, Ctrl+PageUp/PageDown, resume Edit with its undo, _Only this track_, _Track setup_ button, removed-track fallback). M2 built: the Tracks view lists every song track with its mixer controls and all its takes, picks synth or take, and has a take inspector with its own undo. M3 built: the Record panel is gone. Shift+R (or the transport's ● button) records the armed track from Play or Tracks; outside Tracks a small strip shows the level and a Stop button. Tracks has ● arm buttons per track, a Record button and an _Input…_ popover (device, meter, tuner, punch-in, latency calibration, WAV export); right-click on a take opens its menu. A lone take that doesn't play stays visible. M4 built: the heartbeat has `mode` (and `get_app_status` returns it); Edit keeps its own zoom and Page/Strip (from the highway it starts on the page); Play's _Tracks_ popover is now **Mix** (it keeps sound, pan and reverb, since the Tracks rows have no room for sound yet); `backingOpen` is gone, `editing` stays as a short alias of `mode === 'edit'`; docs 07, 09, 15, 16, 17 and the setup guide follow. M5 built: a clip's inspector has _Use as take of [track] → Add take_ (the trimmed part with its gain, mono 48 kHz, placed where it plays, offset 0; repeat and fades are left out, and the clip is muted so it doesn't play twice), and a take's inspector has _Copy to clips_ (same place; the track goes back to the synth if the take was playing). All milestones built. Mock: the project's `play-edit-tracks-mock` page.

## The ask (Ville, 2026-12-18)

> Backing tracks and custom takes for guitars and basses should be combined, in the new Backing tab. In the top right corner there should be tabs for **Play**, **Edit** and **Tracks**. Edit mode should be clearly separate from the normal Play tab. There is a bunch of weird behaviour with toggling editing and different tracks: instead of solving it, make them completely separate. Suggestion: clicking Edit drops a dropdown to pick the track to edit.

## Summary

- One **mode switch** in the top right: `Play | Edit ▾ | Tracks`. It replaces the _Work_ cluster (Edit and Backing buttons). `Ctrl+1/2/3` switch modes; `E` still opens Edit.
- **Play** is the score as it is today minus every edit affordance: shown tracks, Page/Strip/Highway, Focus (once practice mode), loop, trainer, and a Record button in the transport.
- **Edit** always shows exactly **one track**, picked from the Edit dropdown. It has its own state (track, caret per track, zoom, scroll) and never touches Play's shown tracks, so there is nothing to restore on leaving.
- **Tracks** is today's Backing view grown into the home of all audio: every song track as a row with its mixer controls and **all** its takes, then the imported audio clips. It replaces the Record panel and the backing view; the mixer's full controls move here.
- **Storage doesn't change** in v1: `recordings/takes.json` and `backing/clips.json` stay as they are. The merge is in the UI and one in-app model over both. No data migration, bundles, sync server, web IndexedDB and MCP keep working. (A real one-file model is possible later; see _Alternative_.)

## What's wrong today (from the code)

These are why patching isn't worth it. All come from Edit being a flag on top of the Play view that borrows and then restores Play's state.

1. **Shown tracks lie while editing.** Entering Edit calls `player.showTracks([editTrack])` but leaves `mixer[].shown` alone, so the Tracks popover still ticks the old tracks. Ticking one calls `showTracks(all shown)` and the editor's single track is replaced by the old set: the caret can sit on a track that isn't drawn, and clicks on other tracks do nothing (`hit.trackIndex !== editTrack`).
2. **Leaving Edit throws away track choices.** `exitEdit(true)` restores `shownBeforeEdit`, so a track shown or switched during editing is lost; switching to Backing calls the same path.
3. **The edited track is guessed.** `toggleEdit` picks "first shown guitar/bass, else any shown, else first guitar/bass, else track 1". Changing it means the Track setup dialog's radio or a caret command that also re-shows tracks.
4. **Shared songs:** a bandmate's track add/remove while you edit remaps `editTrack` and `shownBeforeEdit` separately; a deleted edited track falls back silently.
5. **Mode overlaps:** practice mode can be entered while editing; the Record panel stays open in Edit; Highway silently falls back to the score while editing; Esc both clears popups and leaves Edit.
6. **Three places for audio:** the Tracks popover (synth mixer and active take), the Record panel (takes, offsets, export, transcribe) and the Backing view (clips, plus only the _active_ take as a read-only lane).

Ville: if you've seen behaviour that isn't in this list, tell me and I'll add an e2e test for it in M0.

## Modes

`app.mode: 'play' | 'edit' | 'tracks'` replaces `editing`, `backingOpen` and `shownBeforeEdit`. Each mode owns its state; switching modes never writes another mode's state.

|                      | Play                                          | Edit                                                       | Tracks                                                                         |
| -------------------- | --------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Main area            | Score (Page / Strip / Highway), fretboard     | Score of one track (Page / Strip), edit toolbar, inspector | Timeline: ruler, sections, loop, track rows with takes, audio clips, inspector |
| Tracks shown         | Play's own set (Show in score)                | The edited track only                                      | All, as rows                                                                   |
| Click on score       | Seek, notes                                   | Caret                                                      | (no score)                                                                     |
| Dock                 | Full: loop, speed, trainer, Click, **Record** | Play from caret, Click, speed                              | Full, minus trainer; Record                                                    |
| Focus (F11)          | Yes                                           | Switches to Play first                                     | Switches to Play first                                                         |
| Undo (Ctrl+Z)        | Claude-change toast only                      | Song edits (as today)                                      | Audio edits (offsets, trims, takes)                                            |
| Phone / small screen | Yes                                           | Hidden (as today)                                          | Read-only list (mixer + active take)                                           |

Leaving Edit flushes the save (as today) but keeps the editor session, caret and undo history for the open song, so Edit → Play → Edit comes back to the same place. Opening another song ends the session, as now.

Play re-renders lazily: if the song changed in Edit, Play re-renders once on return. One alphaTab instance serves both; M0 measures the switch (target: under 300 ms for a 200-bar, 4-track song on the reference PC; if it's slower, keep a second hidden alphaTab for Edit).

## Edit

**The dropdown.** Clicking _Edit_ (or `E`) opens a menu under the button: every track with its colour, kind icon, name and tuning or kit (_Lead · Guitar · Drop D_), the last edited one ticked, then _Add track…_ and _Track setup…_. Choosing a track enters Edit on it. While in Edit the tab reads **Edit: Lead ▾**; opening the menu again switches track (caret kept per track for the session). `Ctrl+PageUp/PageDown` cycle tracks in Edit. `E` from Play goes straight into the last edited track; the first time, it opens the menu.

- Example songs and imported files: the menu still lists tracks; choosing one makes the editable copy (as today's toggleEdit does) and opens it on that track.
- Shared song offline or not loaded: _Edit_ is disabled with the reason as its tooltip (today's `editBlocker`).
- A bandmate or Claude deletes the track you're editing: Edit moves to the nearest track and says so in a toast.

**What stays the same:** the editor itself (`EditorSession`, song-core edit ops, keys, inspector, bend picker, selection, clipboard, transpose, history dialog, notes on bars), autosave 1.5 s, E3 heartbeat `editor` field and `E_EDITING` on MCP writes while dirty, shared-song live editing and carets.

**What changes:** Esc no longer leaves Edit (it clears selection, then closes popups); Track setup loses its "editing" radio (the dropdown does that); Edit has its own zoom and Page/Strip choice; playback in Edit plays the mixer as set in Tracks, with an _Only this track_ toggle on the edit toolbar.

**Claude (MCP):** heartbeat gains `mode`. `get_selection` and the `editor` field only exist in Edit, as today. `open_song` from Claude leaves Edit (flushing) and opens in Play, as today.

## Tracks

Today's Backing view, grown:

- **Track rows**, one per song track, in song order. Header: colour, name, kind, M / S, volume, pan, reverb, sound (instrument), ★ _My part_, ● _arm_. Under the header, a **synth lane** with the tab's onsets (as now) and one **take lane per take**, newest first, collapsed to the active one by default (_3 takes ▸_). A radio on each lane picks what plays: synth or one take (today's `active`).
- **Audio clips** below, as in the Backing view now (drag, snap, trim, fades, gain, repeat).
- **Inspector** (bottom) for the selection: a clip (as now) or a take: offset with nudges, _Auto-align_, _Transcribe to tab_ (Experimental), _Export_, rename, delete, punch-in range, recorded by (shared songs).
- **Toolbar:** _Import audio…_, _Record_ (armed track), _Input…_ popover (device, channel, level meter, latency offset and _Calibrate…_, tuner), zoom, snap, export stems/mix.
- Drop audio anywhere in the app: it lands in Tracks as a clip (as now).

**Recording.** You need the score in front of you while you record, so Record stays reachable from **Play**: the dock's Record button (Shift+R) records the armed track while the score plays, with the count-in and punch-in as today. Its place in the dock then has **Stop** with the take's length, and the level beside it. The take then shows up in Tracks. The side Record panel is removed; its setup moves to the Input popover, its take list to Tracks. `R` opens Tracks; Shift+R records from Play or Tracks.

**Mixer.** Full mixer controls live in Tracks. Play keeps a compact **Mix** popover (mute, solo, volume, _Show in score_, ★) for quick changes mid-practice, renamed from _Tracks_ so it doesn't clash with the tab. Pan, reverb, sound and take choice are Tracks only.

## Data

v1 keeps both files and adds an in-app view model:

```ts
type AudioRow =
  | { kind: 'track'; track: MixerTrack; takes: Take[]; active: string | null } // recordings/takes.json
  | { kind: 'clip'; clip: Clip }; // backing/clips.json
```

Nothing on disk, in `.fretline` bundles, in the sync server, in IndexedDB or in MCP `list_takes` changes, so there's **no migration**. Old bundles and old app versions are unaffected.

**Alternative (not recommended now):** one `audio/audio.json` where a take is a clip with a `trackId`. It would let an imported file become a track's take (a DI from a DAW replacing the synth) and a take become a free backing clip. Cost: migration on open and in bundles, a bundle version bump that older apps can't read, a sync-server change for shared takes, web IndexedDB migration. If you want "use this audio file as my guitar take", v1 can do it without the merge: _Use as take of…_ on a clip converts it to the 48 kHz mono WAV a take is (Rust already decodes and resamples) and adds it to that track's takes. Offered as M5.

## Code that goes

- `app.editing`, `app.backingOpen`, `shownBeforeEdit`, the track guess in `toggleEdit`, `exitEdit(restoreTracks)`, `toggleBacking`, the mutual-exclusion and Esc juggling between them.
- TopBar _Work_ cluster (Edit, Backing buttons); BackingView's _Back to score_.
- `RecordPanel.svelte` (683 lines): setup moves to the Input popover, takes to the Tracks inspector; `.rec-open` grid column in App.svelte.
- The Tracks popover's take picker and pan/reverb/sound rows (→ Tracks); the rest becomes the Mix popover.
- TrackSetupDialog's editing radio.

Rough size: −1,200 lines moved or removed, +1,500 added, most of it in Tracks.

## Milestones

| Step           | Scope                                                                                                                                                                                                                      | Exit                                                                                                                                 |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| M0 Modes       | `app.mode`, top-right `Play / Edit ▾ / Tracks`, Edit dropdown, Edit renders one track from its own state, Play state never touched, Ctrl+1/2/3, Backing view shown as Tracks. Practice and Record panel leave Edit/Tracks. | e2e: each bug in _What's wrong today_ has a test that fails on main and passes; mode switch timed on a 200-bar song; 1024×640 layout |
| M1 Edit polish | Caret per track, Esc rules, Ctrl+PgUp/PgDn, _Only this track_, own zoom/view, Track setup radio removed, deleted-track fallback, heartbeat `mode`                                                                          | e2e for track switch, shared song track removal, MCP `E_EDITING` unchanged                                                           |
| M2 Tracks rows | Track rows with mixer controls and all takes, active-take radio, take inspector (offset, auto-align, transcribe, export, delete), undo for take changes                                                                    | Everything the Record panel did with takes is doable in Tracks (checklist in the PR)                                                 |
| M3 Recording   | Record from Play transport and Tracks, record strip, Input popover (device, channel, meter, latency, calibrate, tuner), remove Record panel, R / Shift+R                                                                   | Record → take appears in Tracks; punch-in and count-in as today; e2e with the fake recorder                                          |
| M4 Cleanup     | Mix popover, remove dead code, phone/web, docs (07, 16, 26, setup guide, shortcuts), palette commands                                                                                                                      | No references to `editing`/`backingOpen`; docs updated                                                                               |
| M5 (optional)  | _Use as take of…_ for clips, _Move to clips_ for takes                                                                                                                                                                     | Round-trip keeps timing within 1 ms                                                                                                  |

M0–M4 is about a week of work in PRs of 1–2 days each.

## Risks

- **Re-render on every mode switch.** One alphaTab instance re-renders between Play's tracks and Edit's one track. Measured in M0; fallback is a second alphaTab for Edit (≈ double memory for the score).
- **Recording discoverability.** Moving the Record panel's setup to an Input popover in Tracks hides the tuner and latency a bit; the palette and Settings → Audio link to it.
- **e2e churn.** Many e2e tests click the Edit button or the Record panel; M0 updates them first.
- **Muscle memory.** E and Esc change meaning slightly; shortcut help and a one-time hint cover it.

## Conflicts with earlier decisions (flagged)

- **Drum takes.** Ville's message says takes "for guitars and basses", but the code records any track, drums included (`recordable` in `recording/session.svelte.ts`). Plan keeps drums recordable unless you say otherwise.
- **100 % speed.** Takes and clips both play only at 100 % speed (Dec 9 and Dec 18 decisions); unchanged. Slowing Play below 100 % keeps muting both, now with one notice for both.
- **R key** opened the Record panel; now it opens Tracks, and Shift+R still records.
- **Tracks popover** (UI redesign A, 2026-12-06) is renamed _Mix_ and slimmed, because _Tracks_ becomes the tab name.
- **Third top-level view** (Backing decision, 2026-12-18) becomes the _Tracks_ tab rather than a Backing tab.
- **Esc leaves Edit** (editor E2) no longer holds.

## Decisions (Ville, 2026-12-18)

1. **Storage:** two files stay (`takes.json`, `clips.json`); the merge is in the UI only.
2. **Mix popover** stays in Play, slimmed.
3. **Drum tracks stay recordable.**
4. **Record from the Play transport**, setup in Tracks: yes.
5. **Edit playback:** whole mix, with an _Only this track_ toggle.
6. **M5** (_Use as take of…_): yes.
