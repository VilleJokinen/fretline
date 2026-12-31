# 23 — Menus

Status: built. The first part says what there is; from [the original proposal](#the-original-proposal-2026-12-13) on it is the plan of 2026-12-13, kept for its reasons. Normative words follow RFC 2119.

## What there is

Every menu is a list of plain items (`menus/menu.ts`): an action, a tick or switch, a submenu, a heading or a line between groups. An item has an icon (its name; `menus/icons.ts` has the pictures), its key, a small note at the right, or the reason it can't be used. In a group either every line has an icon or none has. `ui/Menu.svelte` draws them all, and `menus/*Host.ts` connects them to the app.

| Menu | Opens from | Items |
|---|---|---|
| A song (`library.ts`) | its name in the top bar; **⋯** and right-click on its row | Song info, Rename, Tags, Tracks and tuning, History; Share, Export, Make a copy, Show in folder; Settings, Shortcuts; Remove from library |
| … of a band | the same | has Copy invite link and Leave shared song (a second step says what leaving does), and nothing a member can't do |
| … that is a demo | the same | Make a copy, Export, Share; Settings, Shortcuts; Hide demo songs |
| All songs (`library.ts`) | **⋯** of the page, right-click beside the songs | Import, New song, Back up all songs, Sort by, Show demo songs |
| The part you play (`player.ts`) | its button in the top bar | a row for each track with its tuning; Show bass too, Show drums too |
| Edit (`player.ts`) | the arrow beside Edit | the tracks, with the last edited marked; Add or change tracks |
| View (`player.ts`) | the view control | Page, Strip, Highway; Fretboard, String colours |
| A bar in Play (`player.ts`) | right-click, long press or the Menu key on the tab | Play from here, Loop this bar, Loop the part, Start and End the loop here, Edit from here, Add a note for the band |
| A note or beat in Edit (`edit.ts`) | the same, in Edit | clipboard, pitch, length, techniques, bar, loop |
| Takes, tracks, clips (`takes.ts` and others) | right-click on them | see [07](07-rendering-and-ui.md) |

- Right-click is never the only way: everything in these menus is also a button, a key, in a window or in the search.
- `↑` `↓` `Home` `End` and typing a letter move; `→` or `Enter` opens a submenu, `←` or `Esc` closes it; `Esc` closes the menu and gives the focus back.
- `Shift`+right-click, and right-click in a text field, keep the system's menu.
- On a phone or with touch the menu lies at the bottom edge.

## The original proposal (2026-12-13)

### Summary

Right-click does nothing in Fretline today. There is no `contextmenu` handler anywhere in `apps/desktop/src` or `src-tauri`, so the webview shows its own default menu (Back / Reload / Inspect on WebView2 and WebKitGTK; not verified on the running app). That menu is useless in a music app and hides a real opportunity: most actions that matter per song, bar, take or track are either hover-only buttons, dialog-only, palette-only or keyboard-only.

Recommendation: build one shared `ContextMenu` component plus a small per-area item registry that points at **existing** commands (`app.run(id)`, `EDIT_HELP` rows, `app.svelte.ts` methods). Do not write new behaviour in the first slices, only new entry points.

#### Top 5 (skim this)

1. **Library song rows.** Rename, Delete, Share, Make shared, Song info, History, Duplicate, Reveal in folder in one menu. Today rename is a dblclick or hover pencil, demos have no way to get a copy, and Info/History are not row actions at all.
2. **Tab/staff in Edit mode.** Right-click a note or selection: Cut/Copy/Paste, Duplicate, Transpose, Bend…, Techniques, Loop selection, Details, Ask Claude. Most of these are keyboard-only today.
3. **Tab/staff bars (all modes).** Play from here, Loop this bar, Set loop start/end; in Edit mode also Insert/Duplicate/Delete bar, Tempo, Meter, Marker. Bar duplicate has no key and everything else lives in the details panel.
4. **Takes.** Rename (dblclick only, not keyboard reachable), Play this take, Auto-align, Nudge, Transcribe, Delete, Export WAV, Share only this take. Everything is buried inside an expanded row.
5. **Section chips and track rows.** Section: Loop, Rename, Repeat count, Duplicate, Move, Remove (also in Edit's details). Track: Mute, Solo, Star as my part, Sound, Tuning/Capo, Show in score, Remove.

### Principles

- A context menu is a shortcut to existing commands, never the only route to one. Every item MUST also exist in the palette, a shortcut or a dialog.
- Menus show the live shortcut next to each item, from `shortcuts/shortcuts.ts` (`bindingOf`) and `editor/help.ts`, so customised keys stay correct.
- Items that do not apply are hidden when the whole group is irrelevant (editor items outside Edit mode) and disabled with a reason when only the current state is wrong (Paste with an empty clipboard).
- Destructive items (Delete, Remove) reuse the existing Undo toast instead of confirm dialogs.
- Holding Shift while right-clicking MUST give the native menu (Inspect in dev, spell-check in inputs).
- Right-click on a text input, textarea or contentEditable MUST keep the native menu (cut/copy/paste).

### Per-area proposals

Rank: **A** build first, **B** good value, **C** later or only if cheap. "Maps to" names what exists today.

#### 1. Library song rows (A) — `components/Library.svelte`

| Item | Maps to | Gap |
|---|---|---|
| Open | `app.open(e)` | none |
| Rename | `startRename` → `app.renameSong` | hover/dblclick only; hidden for demos |
| Duplicate | `copyExampleToEdit` (demos), `newSong` copy logic | no "duplicate" for imported/Claude songs; **missing, small** |
| Song info… | `app.songInfoOpen` | only reachable in edit mode today |
| History… | `app.openHistory` | only global action |
| Share (every song) | `app.openShare`: one window with the band, a file and other apps | none |
| Copy invite link (a band's song) | `shared.copyInvite` | none |
| Export (every song: own, shared, demos) | `app.openExport`: the same window at *For another app* | none |
| Reveal in folder | `backend.reveal` (used for exports) | **missing for songs**, Tauri only; hide on web |
| Copy tags / Edit tags… | `app.toggleTag` is filter only | **missing**: no per-song tag editing UI at all |
| Remove | `app.removeSong` (+ Undo toast) | × button |

Demo songs: Open, Make a copy to edit, Hide example songs (`settings.library.showExamples`).
Right-click on the list background: Import…, New song, Sort by ▸, Show example songs.
Right-click on a tag chip: Remove filter, Only this tag.

#### 2. Shared songs and projects (B) — `Library.svelte`, `shared/shared.svelte.ts`

Rows: Open, Notes (`shared.showNotes`), Copy invite link (`shared.copyInvite`), Copy to my library (`shared.copy`), History / Restore (`HistoryDialog`), Leave (`shared.leave`, keep the inline Yes/No since it is irreversible). The shared group header: Join…, Refresh. Members under *Who can edit* in the Share window: Remove member (owner only). Gap: none beyond entry points. Docs/22 plans more (merge, projects); add items there as they land.

#### 3. Tab/staff view, bars and notes (A) — `ScoreView.svelte`, `editor/`, `song-core/src/edit`

Click-to-seek in view mode is alphaTab's; edit-mode pointer handling is in `ScoreView.onPointerDown` and calls `preventDefault`. Right-click MUST NOT move the playback cursor or extend the selection unexpectedly: it selects the target under the pointer only if it is outside the current selection, and keeps the selection otherwise (standard text-editor behaviour).

**View mode, on a bar (A):** Play from here, Loop this bar, Set loop start here (`setLoopStart`), Set loop end here (`setLoopEnd`), Clear loop (**missing**: no UI to clear a loop, noted in ui-redesign), Add note to bar (shared songs, `BandPanel`), Edit this bar (enters Edit mode with caret there, **small**).

**Edit mode, on a note/beat (A):**
- Clipboard: Cut, Copy, Paste, Duplicate selection (`Ctrl+X/C/V/D`, palette).
- Transpose ▸ semitone up/down, octave up/down (`Ctrl+↑/↓`, `+Shift`).
- Move to string above/below (`Alt+↑/↓`).
- Length ▸ whole … 32nd, Triplet, Tie (`Alt+digits`, `T`, `L`).
- Techniques ▸ hammer, pull, slide, vibrato, palm mute, … (`H/P/S/V/…`, toolbar); Bend… (`Shift+B`, `BendPicker`); Dead note, Rest.
- Delete note, Delete beat (`Del`, `Shift+Del`); Details (`Enter`; chord, pick, loudness, text).
- Loop selection (`Ctrl+L`), Play from here, Ask Claude about selection (`Ctrl+Shift+C`).
Gap: technique keys are not in `editCommandFor`'s shift branch (toolbar only), so the menu is the first discoverable path with keyboard users via Menu key. Menu items run the same `EditCommand`s, no new logic.

**Edit mode, on a bar (A):** Insert bar before/after (`Ctrl+Ins`, `Ctrl+Shift+Ins`), Duplicate bar (no key today, add one when adding the menu), Delete bar (`Ctrl+Del`), Tempo…, Time signature…, Marker/section start…, Select bar (`Ctrl+A`), Harmonize this bar/selection… (only if `display.harmonize`; maps to `HarmonizeDialog` with the selection preset).

**Range selection with multiple beats (B):** same as note menu but with count in the header ("12 beats") and Harmonize.

#### 4. Section chips (A) — `SectionBar.svelte`, `DetailsPanel.svelte`

Today click loops the section, drag sets a range, and there is no rename or repeat here. Menu: Loop this section (`app.loopSection`), Play section again (`playSectionAgain`), Rename… (`renameSection`), Repeat ▸ 1×–8× (`sectionRepeat`), Duplicate after / as unique (`duplicateSection`), Move left/right (`moveSection`), Remove (`removeSection`, Undo). Edit-only items hidden in view mode. Speed trainer ▸ start on this section (`app.toggleTrainer` with this range, **small gap**).

#### 5. Tracks and mixer (A) — `MixPanel.svelte`, `TrackSetupDialog.svelte`

Rows in Mix and track names in the score gutter: Solo, Mute, You play this (Mute me silences it), Show in the tab, Sound ▸ (tones list), Volume… (no pan exists anywhere; **missing**, not proposed here), Tuning/Capo…, Rename…, Edit this track (when editor is on), Remove track. Solo/mute are digit shortcuts but invisible; the menu shows them.

#### 6. Takes (A) — `tracks/Lanes.svelte`, `recording/session.svelte.ts`

Built (`menus/recording.ts`). The words since the redesign: *Line up with the tab* for Auto-align, *Write it as tab* for Transcribe. What follows is the plan as it was. **More** in the dock of Tracks is a menu too (`menus/dock.ts`): Trainer, Mute me, Mix, Progress, Take and input, with their keys and what is on.

Per take: Make active (`rec.choose`), Rename (`rec.rename`, today dblclick on a `role="presentation"` span, not keyboard reachable), Nudge −1/+1 ms (`rec.nudge`), Auto-align (`rec.autoAlign`) / Undo align, Use offset for new takes, Transcribe to tab… (`rec.transcribe`, only if enabled), Export WAV (this take) (`rec.exportWav`, **gap**: export is song-wide with checkboxes, per-take is small), Share without this take (ShareDialog toggle), Show in folder (`rec.showExport`, Tauri only), Delete (`rec.remove`, Undo). Missing and not proposed: per-take play button, per-take mute, compare/best marker (note for the recording roadmap).

#### 7. Fretboard panel and highway/stage (B/C) — `Fretboard.svelte`, `Highway.svelte`, `StageView.svelte`

These have almost no interaction, so the menu is mostly a **view-options** menu: Lowest string at the top (`display.fretboardFlip`), String colours in tab (`display.tabStringColors`), Hide panel (`F`), Zoom −/+/Fit, Grade now (`G`/`B`) when grading is on, Back to Page view, Reduced motion. In Edit mode on the fretboard canvas: Set fret here / Clear (existing `fretAt`), Open Fretboard settings. Rank B for the fretboard, C for the highway (a pure canvas, and pointer handlers there would cost 16 ms frame budget checks).

#### 8. Transcription and experimental items (C)

Only shown with Settings > Experimental on. Take menu already carries Transcribe. A draft transcription (a generated song/track): Accept as track, Discard draft, Re-run with sensitivity ▸ (maps to `createTranscription` / cancel). No other context-menu use justified until the pipeline stabilises (docs/19).

#### 9. Global and chrome (B)

- Top bar title: Song info…, History…, Copy title, Reveal in folder.
- Dock buttons (loop, Count-in, Click): Loop ▸ Clear loop / Loop count; Count-in ▸ first pass / every pass (`practice.loopCountIn`); Click ▸ volume. Right-click here is a nice discovery path for settings that currently live only in Settings.
- Toast: no menu.
- Empty app area: nothing (native menu suppressed only where we own a menu, see below).

### Native menu policy

The default menu is the webview's, and Tauri 2 has no config switch to turn it off, so suppression is JS: `contextmenu` listener on `window` that calls `preventDefault()` **only** when the target is inside an element with a registered menu, or when the target is non-editable app chrome. Rules:

1. Editable targets and Shift+right-click keep the native menu.
2. Elsewhere in the app chrome with no menu: suppress in the packaged Tauri build (a Reload/Back menu there is confusing in a desktop app), keep it in the web build, where it is the browser's menu and users expect it. Dev builds keep everything (Inspect).
3. Devtools are off in release builds (no `devtools` feature in `Cargo.toml`), so nothing is lost there.
4. Native Tauri menus (`tauri::menu`) are **not** recommended: they are separate per platform, not testable with the existing Playwright setup, cannot be styled to match, cannot show the live keymap, and do not exist on the web build. One Svelte component covers desktop, web and phone.

### Component design

`components/ContextMenu.svelte` plus `menus/` (one file per area exporting `(ctx) => MenuItem[]`).

```
type MenuItem =
  | { kind: 'action'; id: string; label: string; run: () => void; shortcut?: string; disabled?: string }
  | { kind: 'submenu'; label: string; items: MenuItem[] }
  | { kind: 'check'; label: string; checked: boolean; run: () => void }
  | { kind: 'separator' }
```

- Opened through `app.contextMenu.open({ x, y, items, returnFocus })`. A single instance lives in `App.svelte`.
- Position clamps to the viewport and flips at the edges; max height scrolls. On narrow screens (`isPhone` or `pointer: coarse`) render as the existing PhoneMenu bottom-sheet pattern (`<dialog>`, 44 px rows).
- Items declare a command id when one exists (`shortcuts.ts` ACTIONS or `EDIT_HELP`), so label, enabled state and shortcut text come from one place and cannot drift from the palette.
- The `EDIT_PALETTE` rows already carry `run`; the edit menus are filters over that list, which keeps the palette and menus consistent.

### Keyboard, assistive tech, touch

- **Open:** right-click, `ContextMenu` key, `Shift+F10`. Both keys open the menu for the focused or caret element (library row, take, track row, section chip, caret in the score, selected bar). In the score, the anchor is the caret rectangle, not the mouse. Today no Menu/Shift+F10 handling exists (`App.handleKey` only knows the keymap), so this needs a branch before the keymap lookup.
- **Roles:** `role="menu"`, `menuitem`, `menuitemcheckbox`, `separator`; submenus with `aria-haspopup`/`aria-expanded`; items carry `aria-keyshortcuts`. Disabled items use `aria-disabled` and remain focusable so the reason can be read.
- **Keys inside the menu:** ↑/↓ move, Home/End, typeahead, →/Enter open submenu, ←/Esc close submenu, Esc close and **return focus to the opener**, Tab closes. The menu root MUST carry `data-own-keys` or `app.handleKey` would fire playback keys (same as `BendPicker`).
- **Pointer:** outside `pointerdown` closes (capture phase, like BendPicker); scrolling or window blur closes.
- **Screen readers:** announce the menu label ("Bar 12 menu") via `aria-label`; after an action that changes the song, the existing polite live regions (`EditToolbar`, toast `role=status`) already report. No new live region needed.
- **Touch:** iOS does not fire `contextmenu` on long-press for non-links; Android Chrome does. Implement a 500 ms long-press timer on `pointerType === 'touch'` with a 10 px move tolerance, cancelled on scroll/drag (the score and section bar use `touch-action: none` and pointer capture, so the timer MUST be cancelled when a drag begins). Also give phone layouts a visible "⋯" affordance on rows (library, takes), because long-press is undiscoverable.
- **Contrast/forced colours:** the menu uses theme tokens and the global `:focus-visible`; there is no `forced-colors` handling in the app today, so use `outline`-based focus rather than background-only highlights.
- **Reduced motion:** no open animation beyond opacity, none when reduced.

### Web build parity

Same component, same registry. Differences: Reveal in folder, Show in folder and Export-to-folder items are Tauri-only and hidden on web (as in docs on the web build); native-menu suppression is limited to our menu targets; there is no devtools concern. Tests run in the existing Playwright (Chromium) setup, so the web build is the test vehicle for both targets.

### Build plan

| Slice | Content | Effort |
|---|---|---|
| CM0 | `ContextMenu.svelte`, open/close store, positioning, roles, keyboard, data-own-keys, native-menu policy, Menu/Shift+F10 key, long-press helper, unit tests for item model, axe e2e | M (1.5–2 days) |
| CM1 | Library rows + list background + demo rows; add Duplicate, Reveal, per-song tags (tags UI is the only new feature) | S–M (1 day, +0.5 for tags) |
| CM2 | Takes menu (+ keyboard-reachable rename) and Tracks rows | S (1 day) |
| CM3 | Section chips + bars in view mode (loop start/end, clear loop, play from here) | S (1 day) |
| CM4 | Edit-mode note/selection/bar menus from `EDIT_HELP`; duplicate-bar key; selection-aware target logic | M (1.5 days) |
| CM5 | Shared rows, transport/top bar menus, fretboard view menu | S (1 day) |
| CM6 | Phone: "⋯" affordance, bottom-sheet rendering, long-press QA on a real device | S (0.5–1 day, needs a phone) |

CM0 plus CM1 is the smallest slice that is visibly useful. Order after that: CM4 (highest daily-use value for editing), CM2, CM3, CM5, CM6. Total about 8–9 working days of agent time if all slices ship. Each slice is its own PR with an e2e test (right-click → item → effect, Esc returns focus) and an update to `docs/07` and the shortcut cheat sheet.

### Risks

- **Selection semantics in the score** are the main risk: right-click inside vs outside a selection must not destroy a range selection.
- **Hidden-only discovery:** right-click menus are invisible to many users. Keep every action reachable elsewhere (palette, buttons) and mention the menus in the cheat sheet.
- **Key conflicts:** `Shift+F10` and the Menu key are not bound today. `ContextMenu` key handling must run before the playback keymap but after the "editable target" early return.
- **Menu drift:** hand-written item lists would diverge from the palette. Build items from the command registries, with a unit test that every menu command id exists.
- **alphaTab canvas:** bar/note hit-testing in view mode depends on alphaTab's bounds lookup; edit mode has its own overlay (`ScoreView`). View-mode bar targeting needs a small spike (time-box 0.5 day) before CM3.

### Open questions for Ville

1. Suppress the native webview menu everywhere in the desktop app (clean, my recommendation), or only on our own menu targets?
2. Per-song tag editing (CM1) is genuinely new UI. Include it, or skip tags for now?
3. Should "Duplicate song" exist for all songs (it implies a new library entry plus history decision)?
4. OK to add the missing small commands alongside (Duplicate bar key, Clear loop, per-take WAV export), or keep CM slices strictly entry-point only?
5. Is the Experimental transcription menu (section 8) worth building, or wait until that feature leaves Experimental?
6. Do you want the long-press / "⋯" phone work (CM6) now, given phone layout exists but may not be a primary target?
