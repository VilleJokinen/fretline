# 07 — Rendering & UI

> How the app looks is in [38 — Design](38-design.md). The layouts on this page change step by step with the [redesign](design/); each step updates its part here.

## Places

The app is always in one of a few places (`app.place`): on a page, **Home**, **All songs**, a **band**'s or **Settings**, or in the open **song**. A page has the navigation on the left and lies on one card; in a song there is no list, and the tab has the full width. [On a phone](#on-a-phone) the navigation is along the bottom, and **Bands**, the list of them, is a page too.

- **Start.** Home is on screen before the player and the sounds are loaded; the last song loads behind it. An invite link, a file dropped on the app or opened with it, and a song opened by a connected program lead straight into the song. The desktop app asks its shell whether such a file or command waits while it reads its settings (`opens_song`), so it starts in the song and the last song isn't loaded first. When nothing comes of it (the file is gone), Home shows after all.
- **The song stays loaded behind a page** (`.app.behind`: hidden, at its full size, so it isn't drawn again). Going back to it is instant, and it is as it was left: place, loop, speed, view and mode. `app.go(page)` leaves it: playback pauses, Focus ends, panels close, and the recording input closes. While a take is being recorded the app asks first, and *Stop and leave* keeps the take.
- **Songs** at the top left of a song, and `Ctrl+B` everywhere, go back and forth between the song and the page last seen. All songs is as it was, scrolled to the same row.
- **Keys.** On a page only `Ctrl+B`, `Ctrl+K`, `Ctrl+O`, `Ctrl+N` and `F1` work (`PAGE_ACTIONS`); the player's and the editor's keys do nothing. `Ctrl+K` in a song switches songs without leaving the player.
- **Focus** goes to the page or to the score, never to a control that is gone.
- Music never plays behind a page: when a connected program presses play, the app goes to the song. What such a program is told is open is the loaded song, also while a page is on screen.
- A bandmate's change to a song that is only loaded behind a page is marked as changed until the song is opened.

### Home

- **The last song**, large (`components/home/Hero.svelte`): name, artist, key, tempo and which instrument you play. Its parts are a map to press: a part goes to the song and plays with the loop on that part. With practice history each part shows its clean speed against its own full speed, the line under the map says what is furthest off (`practice/furthest.ts`), and the main button does that: *Practise the solo* loops the bars that go wrong most (`practiceFocus`) or else the part, and starts the speed trainer at its clean speed. Without history, for a demo, and where the plan has no practice history, the button is *Play*.
- **Nine songs**: the latest (by when they were last played, or added if that was later), those of a band, or those with one of your three most used tags. *Sort* has every order there is and shows or hides the demos.
- **The band's news** (`BandNews.svelte`): the last change to each of the three songs changed latest, in the band whose songs were used last. A press opens the song; the band's name goes to its page. Without a band, or before anything is known, it isn't there.
- **This week** (`Week.svelte`): a bar for each day from Monday, today in ink, and the time of all of them. Days of last week are left out (`practice/week.ts`). With a [daily goal](08-practice-features.md#practice-goals-m4-stretch): how much of it is done today and how many days in a row it was met. The same line sets, changes and removes the goal.
- **A first visit** (`FirstRun.svelte`): as long as there is only what came with the app, no song of your own and no band, Home shows a demo song large with *Play it*, three ways to begin (bring a tab, write a song, join a band with its invite link) and the other demos, which can be hidden. It is the same in the desktop app and the browser. There is no welcome window: the better sounds are offered in a [notice](#notices) after the first song and are in Settings → Sound; connecting Claude is in Settings → Claude.

### All songs

- Filters: Everything, Yours, each band, Demo songs, and Tags (a list to tick; ticked tags show as chips to remove).
- The field at the top narrows the list while you type: fuzzy over title, artist and tags, and `#tag` for a tag. The best match is first until a heading is pressed.
- Song, Key, Tempo, Last played and Level sort with a click, and the other way round with a second one (`settings.library.sort`, `reverse`). What isn't known is last in both directions. Key and tempo come from the [song's shape](09-storage.md#song-summaries), and the order is made anew only when all shapes are there, so rows don't move one by one.
- **⋯** beside the count, and right-click beside the songs: Import, New song, Back up all songs (browser version), Sort by, Show demo songs.

### A band

`BandPage.svelte`, from the band's name in the navigation or on Home. Only what this device knows is on it: the last change to each song, not where people are (that is the [band's panel](#side-panel) in a song).

- **Songs**, the last changed first or by name. The second line says who changed the song and when; for one nobody changed since it was added, that. The app asks the band's server when the page opens, every five minutes, and hears it at once for the open song (`SharedSong.changedBy`, `changedById`, `changedAt`).
- **Members** with their role or the last song they changed, as last heard (`shared.people` in the app's store), so they are there without a connection too.
- **Invite** opens the window with a new link; **Copy invite link** copies one, the same one each time until the app closes or links are revoked. **Members and links** is that window without a new link. It works for any band, not only the open song's.
- **Add a song** moves one of your songs to the band. One that came as Guitar Pro or MusicXML has to be edited once first.
- **Rename the band** gives it a name on this device (`SharedSong.called`). Nobody else sees it: a band has no name on the server, only its owner's.
- **Leave** says what goes from this device. The owner can't leave: they make someone else the owner, or delete the band for everyone.
- Someone who may only listen sees no Add and no Invite. A band that is read-only, out of reach, or that shut this device out says so in a [notice](#notices).

### On a phone

A phone has pages of its own (`components/phone/`, loaded only there), put together from the same parts.

- **Home, Songs, Bands and Settings** are along the bottom, on every page. They are the places of the navigation elsewhere (`components/home/places.ts`). The one you are on, pressed again, goes to the top of its page.
- **Home** has the last song on a card with one large button, then the five latest songs, each with its shape and when it was played, then the band's news and the week. A tap on a name opens the song; holding it opens its menu. *Search* and *+* (import a file, join or start a band) are at the top.
- **Bands** lists every band with how many people and songs it has. Without one it says what a band is for, with *Join with a link* and *Start a band*.
- **Settings** has *Help* beside its heading.
- **Back** goes from the song to the page it was opened from, from a band to the bands (or to Home, when it was opened there), from Settings to the page before, from the others to Home, and then leaves. A window, sheet or menu closes first (`platform/backCloses.ts`).

### An invite link

Opened from a link, the window *Join* says who invited you to what ("Mika invited you to Harbour Lights"), asks for your name, and has *Join*. On a phone it is the whole screen, and nothing of the app is seen before it. Whoever isn't signed in does that after *Join*, in the same window, and is in as soon as the code is right. The names come from the link; without them it says "their band" or "a band". On a slow network the shape of that screen is there first, and after 10 seconds it says what takes the time, or with *Reload* that the app couldn't be fetched (`public/theme-boot.js`).

### A song's row

- Play (goes to the song and plays it once it can), the name and the band or artist, the song's shape, key, tempo, when it was last played, its level (All songs), and **⋯** with the song's [menu](23-context-menus.md). A click anywhere else on the row goes to the song. Rename writes in the name's own place.
- Marks: *new* for a song Claude wrote or a bandmate added that wasn't opened yet, a dot and who changed it for a band's song that changed since, *draft* for one with [Claude's draft](34-review-claude-edits.md) waiting.
- A place whose value isn't known stays empty, and nothing moves when it comes.
- A row is 54 px high, or as high as its two lines need when the text is larger. All rows are the same height.
- The list is a grid (`SongList.svelte`): one stop for `Tab`; `↑` `↓` `PgUp` `PgDn` `Home` `End` go through the rows, `←` `→` through a row's buttons. Only the rows in view are in the page, so 1000 songs scroll like ten.
- Import takes `.gp*`, `.musicxml`/`.xml`/`.mxl`, `.atex`, `.json` (Song JSON) and `.fretline`, by button or dropped anywhere. Files alphaTab or the validator can't read are refused with a message.
- Renaming a Song JSON song writes a new revision of `song.json` (the previous one goes to `history/`), so a pending Claude edit gets `E_CONFLICT`. Remove moves the song to `trash/`, with Undo.

## Notices

What needs the user is one line under the top bar or the page's head (in Tracks too, where the lanes make room for it), with one main button (`components/notices/`, `ui/NoticeLine.svelte`). **One at a time, the most urgent first** (`notices/order.ts`):

| | Notice | Where | Goes when |
|---|---|---|---|
| 1 | A take the browser has no room for; edits that couldn't be saved | everywhere, in Focus too | it is saved, downloaded or discarded |
| 2 | Claude's draft while it is reviewed: its line has the way through and out ([34](34-review-claude-edits.md)) | in the song | the review is closed |
| 3 | Offline, or the band's server can't be reached | in a band's song, on the band's page, and everywhere while edits wait to be sent | the connection is back |
| 4 | This device is shut out of the band | in its songs, on its page | |
| 5 | The band is read-only; the band's recordings are full | the same | |
| 6 | Claude suggests a change | in the song | it is looked at or discarded |
| 7 | Listen-only: why you can't edit | in the band's songs | |
| 8 | An update | everywhere | *Later* (until the next start), or *Skip this version* under *What's new* |
| 9 | Cloud backup is on; songs are only in this browser; a backup is due ([32](32-browser-version.md)) | on the pages | *Got it* or *Later*, or it is backed up |
| 10 | Better sounds | everywhere, once something was played for 5 seconds | *Not now*, or they are downloaded |
| 11 | Listen-only; it stays, so it hides nothing else | on the band's page | |

An update and the better sounds don't push the tab down while it plays, is recorded or has a beginner's tip over it: they come when that is over, and stay. The line is announced to screen readers, its counters aren't. What the player says about its own state (loading or missing sounds, a song that can't be opened) stays where the song is. A message that something is done is a toast.

## The song

```
┌───────────────────────────────────────────────────────────────────────┐
│ ‹ Songs  Harbour Lights Night Ferry ⌄  Guitar, E standard ⌄  ⌕ (V)(M) Share  Play|Edit ⌄|Tracks │  top bar, 56
│ ┌ card ─────────────────────────────────────────────────────────────┐ │
│ │ ┌ Riff ×4 ─────────────────────────────────────────────────────┐  │ │
│ │ │ PM╶╶╶╶╶╶╶╶                                                   │  │ │
│ │ │ e|──────────────────────                                     │  │ │  the tab
│ │ │ ...      tab staff (alphaTab)                                │  │ │
│ │ └──────────────────────────────────────────────────────────────┘  │ │
│ │                                    [ Page ⌄ │ − 100 % + │ Focus ] │ │  view control
│ └───────────────────────────────────────────────────────────────────┘ │
│ [Intro][[ Verse 1  85 % ]][ Chorus 1  90 % ][ Verse 2 ][ Bridge ][ Solo ] │  section map, 58
│ ▶ ⏮ 0:07 / 0:53   [⟲ Verse 1][− 70 % +][Trainer]   Count-in Click Mute me  Mix Progress ● │  dock, 86
└───────────────────────────────────────────────────────────────────────┘
```

- `frame` lies behind everything; the tab, and in Edit and Tracks their tools too, lie on one card with a corner of 14 and 10 px around it.
- **The card can change its width without the tab jumping.** The bars wrap anew, and the first bar in view stays at the same height (`ScoreView.svelte`). It is remembered until someone scrolls, so a window made narrower and wide again ends exactly where it began. The tab is scrolled to the bar being played only if it was in sight before and no longer is.
- **Top bar:** Songs goes back to the page you came from (`Ctrl+B`). The song's name opens the song's menu: the one of its row in the list, with Rename written in the name's own place (`menus/libraryHost.ts` makes both). Settings is in it. Beside the name is the part you play with its tuning ("Guitar, E standard"); its menu makes another track yours and shows it, and has switches to show the bass or the drums too. With several parts of your own (*You play this* in Mix) it says "Guitar +1". So the tab has no tuning line, and names its tracks only when more than one is shown. The tab doesn't draw the title and the artist again; the score still has them, and so does everything exported or shared. Whether the song is saved is said while you edit it, and as long as it isn't. Share opens one window with the ways there are: with your band, as a file, for another app; one that can't be used yet says what to do first. What follows (starting a band, who can edit, what goes in the file) is a step inside it, with a way back. The avatars, in a shared song, open the band.
- **View control**, 16 px from the card's lower right corner: Page, Strip or Highway in a menu, the zoom (a press on the number goes back to 100 %, or in Strip to what fits), and Focus. The menu has switches for the fretboard and the string colours too. The highway has no zoom. It is the only control over the notes.
- **Messages** (toasts) appear 16 px above the section map, centred over the card, beside the view control or, where there is no room, above it. On a phone they come from the top.

- The section map draws the song's parts to scale in played time, each in its colour ([38](38-design.md#the-colours-of-song-parts)): in full what is looped or, without a loop, the part being played, the others quiet. With practice history a part shows its clean speed against its own full speed; that is read when the song opens and after each graded pass, and left out where the plan has no practice history. In a shared song an avatar stands where each bandmate's caret is. A song without parts is one grey block with a number every four bars. Clicking a section goes to it and picks one pass of it as the loop range; dragging across the bar picks that range of bars. The Loop button turns looping on and off (picking keeps it as it is). A frame shows the loop, a dashed one a range whose loop is switched off.
- **What a part is called** is decided in one place (`partLabel` in song-core `sections.ts`, `sectionLabel` in the app): "Bridge", "Verse 2" for the second verse, "Riff ×4" for four times in a row, "Verse 1 (2)" where a number would read as another name. The map, the flags on the tab, the loop button, the Tracks ruler, tooltips, the search, the editor and what screen readers get all use it. **Its colour** comes from `theme/partColor.ts`, from all the names of the song at once (`app.partColors`).
- **Dock** (`Transport.svelte`, its parts in `components/dock/`): play or pause, back to the start (what `Home` does), the time and the bar; then the loop, the speed and the trainer; then Count-in, Click and Mute me, Mix and Progress, and Record. Every button says in words what it is, and the loop and the trainer also what they are doing. A press on the loop, on the trainer or on the middle of the speed opens its [pop-up](#menus-pop-ups-and-search). Their widths are fixed, so nothing moves while the song plays or when another part is picked. The time is read four times a second.
- **After a loop pass**, when grading is on (Settings → Practice), the loop's second line asks "How was pass 4?" and Again (`B`) and Good (`G`) stand in the trainer's place until one is pressed; the next pass asks about itself. A screen reader hears the question once. Focus asks in its own larger way, and on a phone the two stand beside play. How many passes there have been is in Progress.
- **In Tracks** the dock has no map, as the ruler over the lanes is one. Record is the main button there and says what it records (*Record guitar*); beside it are Count-in, Click and **More** (`menus/dock.ts`), with the trainer, Mute me, Mix, Progress, and *Take and input*, the panel of Tracks. A dot on More says that one of the first three is on. When a take can't be recorded, the button's place says why, with one button that does something about it (`tracks/CantRecord.svelte`): *Make a copy* of a demo song, *Try again* for a blocked or busy input or for the sounds, *Change input* when it isn't there, *See the take* when the last one isn't saved yet.
- **While a take is recorded** in Play or Tracks, Record becomes a red Stop with the take's length, with the input's level beside it, the time's second line says what is recorded, and the trainer, Mute me, Mix and Progress (More in Tracks) step aside (their keys still work). A loop that is on waits meanwhile, and says so. It is the only red thing on the screen. However the take ends (Stop, a jump, the end of the song, a lost input), a message says what became of it. On a phone Record is in ⋮, which closes, and Stop stands beside play.
- The dock fits one line down to the desktop window minimum of 1024 × 640 px. Below 1280 px the trainer is a tile, first of the group on the right. See [Screen sizes](#screen-sizes) for narrower screens.
- **Focus** (`F11`, once called practice mode, `practiceMode` in the code) is for playing with the guitar in your hands, a few steps from the screen (`StageView.svelte`). Nothing on it is about anything else.
  - The **band** at the top has the colour of the part that plays: its name in 52 px, the time through when it repeats ("Time 2 of 4."), "Looping, pass 3.", and the part that comes next in its own colour; then a dot for each beat of the bar, the bar, the speed, and under it where the trainer is going. Bars in no part have a grey band with the song's title.
  - The **tab** is as large as the window allows (`views/fit.ts`), and the row being played is always the first one. *Smaller* and *Larger* change that until you leave Focus or press *Fit*. The song's own zoom isn't touched.
  - The count-in is one large number over the tab.
  - Under the tab are the map, thin and with names only, and one row: play, back to the start, the speed, *Leave focus*. "How was that pass?" with Again and Good stands in the middle while a pass waits for its grade, and a red Stop with the time while a take is recorded. Nothing moves when they come and go.
  - What has no button there works by its key and from the search: loop, trainer, Count-in, Click, Mute me, the fretboard, the views. `Esc` still only stops; `F11` or *Leave focus* leaves. The desktop app uses the window's own fullscreen so `Esc` reaches the app; the browser build uses Keyboard Lock where available. Notices that would be lost otherwise and toasts still come.

### Side panel

Mix, Progress, the band and Edit's details share one place to the right of the tab: `SidePanel.svelte`, 344 px wide, 316 in Edit and Tracks. `app.panel` is the only thing that says which one is open, so opening one closes the other. The panels load after the first paint, with the first one that is needed.

- **The tab makes room**, and the same bar stays at its top. You can play, loop and change the speed while a panel is open. Between 600 and 1099 px the panel lies over the card instead, and the view control moves to the left of it.
- A panel closes with its button again, with its key, with × or with `Esc`. Inside the panel `Esc` closes it at once. From anywhere else what goes on comes first, and the panel closes when there is nothing of that: in Play `Esc` stops the song; in Edit it drops the selection and closes the list of problems; in Tracks it closes the import card. While the song plays or a take is recorded, `Esc` never closes the panel from outside it, and it never leaves Edit or Tracks. It never ends a take either ([16](16-recording.md#ending-a-take)). The focus goes to the panel's button after `Esc` and × (in Edit, to the tab after `Esc`), to the tab after its key, and into the new panel when another one takes its place. Focus hides the panel and brings it back afterwards. Going to the songs closes it.
- **Mix** (`X`, `MixPanel.svelte`): each track with its volume (0 to 150, a double-click is 100), Mute and Solo. The part you play is open; a press on another track opens that one instead: *You play this*, sound, pan (a double-click is the centre), reverb and *Show in the tab*. The song's reverb is at the bottom, with a way back to the default from Settings. The player's keys work after a slider was moved, except the arrows, `Home`, `End` and `Page Up`/`Page Down`, which move it. In Edit the editor's keys go on after the mouse was used there, but not from a control reached with the keyboard (below). Track settings are kept per song, and in a band everyone has their own. Mute me silences the parts you play.
- **Progress** (`S`, `ProgressPanel.svelte`): how fast the song is clean, the goal, each part's clean speed, and one advice with a button that loops those bars at the right speed ([08](08-practice-features.md#in-the-app)). A part's line opens to its passes, how many were good, and its weak bars.
- **The band** (`BandPanel.svelte`, only in a shared song): who is here and where, with *Go there*; the open notes in the order of the song; what changed lately. The avatars in the top bar open it. Beside them stands how many notes are open, and a screen reader hears both. A new note goes on the bar you are at, or on the one whose marker you pressed. A half-written note is kept while another panel is open.

- **Details** (`edit/DetailsPanel.svelte`, only in Edit): what the caret is on. With 1100 px or more it is open when Edit opens, until you close it, and that choice is remembered (`display.editDetails`). Under 1100 it lies over the tab, so there it starts closed. Leaving Edit closes it and brings back the panel Play had. Moving the caret changes only the values: no line comes, goes or moves. What can't be used is dim, with the reason beside the heading (*a rest*, *not for drums*, *only at the caret*).
  - What is typed in a field is written when you press `Enter` or leave the field, to the part, bar or beat it was typed for, also when the caret or the song has moved since (`editor/place.ts`). When that place is gone nothing is written, and a toast says so. `Esc` leaves the field as it was and goes back to the tab.
  - *Another* under Time is written with `Enter` or a press outside the pop-up; choosing one of the ready times drops what was typed. Beside *Bar 4* stands where its tempo comes from: *tempo set here*, *tempo from bar 1* or *the song's tempo*.
- **Keys in Edit.** From a control that got the focus with the keyboard, in the toolbar, the dock, the top bar, a side panel or a pop-up, no key that changes the song does anything, with `Ctrl`, `Alt` or `Shift` either (`heldByKeys` in `platform/focus.ts`, `writes` in `editor/keys.ts`). Undo, redo, playing, copying and the keys that only move or open something still work. `Esc` there goes back to the tab first, and the panel stays. After a press with the mouse every key goes to the tab again, also after the window was left and came back. When it isn't sure that the keyboard brought the focus, the key writes. Opening Edit from the top bar puts the focus on the tab. When a control goes away or can't be pressed any more while the keyboard is on it (Undo, *Move the part earlier*, *Try again*), the nearest one beside it gets the focus.

### Menus, pop-ups and search

- **One menu part** (`ui/Menu.svelte`) draws every menu: a drop-down under its button, ⋯, and right-click. The items are plain data (`menus/`), so unit tests read them. They are loaded with the part that draws them, right after the first paint (`menus/all.ts`). A line has an icon, its words, its key, and the reason when it can't be used. A menu is 236 to 320 px wide with rows of 36 px, and stays inside the window. What the menus have, and their rules: [23](23-context-menus.md).
- **Pop-ups** (`components/dock/`, on `ui/Popup.svelte`) hang from the dock's chips. **Loop:** on or off, the first and the last bar with − and +, the whole part, Clear loop, Count in before each pass. **Speed:** 50 to 100 % in steps of ten, and "70 % is 83 BPM", where both numbers can be typed. The speed is kept in whole per cent, so a typed BPM goes to the nearest one. **Trainer:** a sentence to fill in ("Start at 60 %, go up 5 % after 3 good passes, stop at 100 %"), a switch that turns it on, "Ask me how each pass went" (Settings → Practice has it too), and under More what happens after a bad pass and at the target. These are the values of Settings → Practice; a tempo or a step the song brings itself is changed for as long as the song is open.
- `Esc` and a press outside close a menu or a pop-up, and the focus goes back to its button. Opened with the keyboard, a pop-up has the focus on its first control.
- **On a phone or with touch** both lie at the bottom edge, with rows of 44 px, and the lines show no keys.
- **Search** (`Ctrl+K`, `CommandPalette.svelte`, `palette/palette.ts`) also finds every section of [Settings](#settings), by the names of what is in it too, and finds in three groups: "In this song" (its parts, with their colour, and "bar 12"), "Songs" and "Do" (everything the app can do, with its key). What a function was once called still finds it: "metronome" finds Click (`OLD_LABELS` and `OLD_WORDS` in `shortcuts/names.ts`; a test holds them against the table of names in [38](38-design.md#words)).
- **A tooltip** is the name and the key, after 500 ms. It explains nothing.

## Settings

`components/settings/`, loaded when it is opened. The same eleven sections (`sections.ts`) in two places: from Home, All songs or a band Settings is a **page**, and Back goes to the page before; from inside a song it is a **window** over the song (980 x 700). `app.openSettings('sound')` opens a section wherever the user is, also a part of one (`'about/report'`), and the section last seen is there the next time.

| Section | What is in it |
|---|---|
| Look | The theme, as three pictures; how songs open, string colours, the fretboard; less motion, the demo songs, tips |
| Sound | The instruments' sounds, the volumes, the reverb for songs without one, the compressor, muted guitar notes |
| Practice | The count-in when looping, asking after each pass, Stop, the daily goal, the speed trainer |
| Recording | The input and its test, Test timing, lining up sound and picture, where exports go and as what |
| Shortcuts | The list behind `F1`, with its keys to change |
| Account and plan | Signing in, Pro and Bands, the devices, the account's data |
| Bands | Your name and colour, the shared songs on this device, open invite links |
| Backup | Cloud backup and the songs in it; in the browser version also a backup file |
| Claude | Connecting it, the tuning for new songs, reviewing its edits |
| About and updates | The version and newer ones, Report a problem, Send feedback, licences |
| Advanced | The tab editor's extras, what is being tried out, the sync server, test songs |

- **A row** is a title, one plain line under it only when that is needed, and the control at the right (`Row.svelte`). A switch is pressed by its whole row. Everything counts at once; there is no Save.
- **No second window.** What needs room of its own (a list, a form, the input, deleting the account) is a *part*: it takes the section's place, with a way back at the top. `Esc` goes back a step, then closes the window.
- Every section fits the window at 1440 x 900 and at 1024 x 640 without scrolling, except Shortcuts and Licences. On a phone the sections are a strip to scroll, over the chosen one.
- **What is wrong is said at the top** of Account and plan, Bands and Backup: offline, signed out, or a plan that ended, and what to do.
- The recording input is only open while its part is shown.
- **Old names** (General, Audio, Sharing, Updates, Help) still lead to where their settings went (`placeOf`), and the search knows them.

**Help** in the navigation is a menu: the guide (the [help pages](help/README.md)), the keyboard shortcuts, Report a problem, Send feedback.

## Screen sizes

The browser build is opened on tablets and phones. Nothing may be clipped or off screen at any width from 320 px (`e2e/responsive.e2e.ts`).

| Screen | Layout |
|---|---|
| 1180 px and wider | As drawn above. |
| Below 1180 px | The top bar and the rows at the bottom are lower (52, 50 and 74; a touch screen keeps its sizes). Songs and Share are icons, the map shows names without numbers, and the total time goes. |
| Below 1280 px, on a page | Home and a band's page have one column: what is beside the songs elsewhere is under them. A narrow list leaves out the level, then key, tempo and last played (sort them in the ⋯ menu). |
| Below 1100 px (tablets, small windows) | A side panel lies over the card. Below 1024 px the loop says only "Bars 3–6". |
| Below 900 px (a touch screen: below 1024 px) | The dock has two rows: play, loop and speed, then the tiles. |
| Phone (below 600 px wide, or at most 500 px high and below 1024 px wide) | A player of its own (`components/phone/`, loaded only there): the score, the section map as a row to swipe, loop and speed, then the time, play and back to the start. The part you play is under the song's name. Everything else is in the sheet behind ⋮: Count-in, Click, Mute me, Trainer, Mix, Progress, Focus and Record as tiles, then the part you play, *Tab view* (Page, Strip or Highway, the zoom, the fretboard), the band's notes, takes, Share, Search and Settings. Menus, pop-ups and side panels are sheets at the bottom edge too ([38](38-design.md#parts-to-build-with)). Editing is not available, and ⋮ says why. Lying down the map and the controls share one row of 56 px. The pages are [a phone's own](#on-a-phone) too. |

With text twice as large everything on a phone can be read: the blocks of the map grow, the loop and the speed go under each other, names take a second line, and the navigation is two and two. Only in the list of songs, where each has one row, are names and details cut short. Windows and pages keep clear of a notch and the home bar.

On touch screens (`pointer: coarse`) controls are at least 44 px; the blocks of the section map are 48 px high but only as wide as their share of the song, except on a phone, where none is narrower than 65 px and the map scrolls.

## Views

| View | Engine | v1? | Purpose |
|---|---|---|---|
| **Tab (page)** | alphaTab | ✔ | Default. Reading ahead, page layout, wraps lines |
| **Strip** | alphaTab `LayoutMode.Horizontal` | ✔ | A single scrolling line, cursor at 30 % from the left. Best for play-along |
| **Fretboard** | Custom Canvas 2D | ✔ | Shows current and next beat's finger positions |
| **Highway** | Custom WebGL2 | ✔ | Rocksmith-style: notes travel toward a strike line |
| Standard notation | alphaTab `\staff {score}` | toggle | Off by default (user reads tab) |

The tab view must look good and be fast before any other view gets work.

**Strip.** The line is drawn so large that the staff with its beams takes about a third of the card's height, and it lies in the middle (`stripFit` in `views/fit.ts`). With several tracks shown it is as large as leaves all their staves in the card, with what is above and below them. When the card changes, because the window did or the fretboard opened, it fits again. A zoom changed by hand stays: it is the strip's own, kept per song beside the page's (`stripZoom`), until a press on the number goes back to what fits. The washes fill the card's height. A part's flag is at the upper edge, and the one of the part going by stays at the left; the browser does that (`position: sticky`), so it costs nothing per frame. With the fretboard open both are on one card.

## Visual rules (clarity)

1. **Size.** Default tab font ≥ 14 px at 100 % zoom on 1080p. `Ctrl+=`/`Ctrl+-` zoom 50–250 %, remembered per song. Strip and Focus fit by themselves until the zoom is changed.
2. **Contrast.** Dark and light themes. A new user follows the system's light or dark setting (and its changes) until they choose Dark or Light in Settings; saved settings keep their theme. `public/theme-boot.js` sets the background before the first paint. Fret numbers need ≥ 7:1 contrast against the background (WCAG AAA for text).
3. **Current position.**
   - A box frames the notes to play now, with their stems and beams, over every staff shown: up to 43 px above the staff and 38 px below it at 100 % zoom, and always inside the bar's wash. A rest or a note without a stem gets the same height, a note on ledger lines in standard notation as much more as it needs. It moves when the beat changes and stays on a rest; during a count-in it waits on the first beat. It is as late as the sound (`PlaybackClock.heard`), but never before the place where the music started or the loop began again.
   - The bar being played is washed in its part's colour, the bars in the loop more faintly, each in its own part's colour. The washes are solid and mixed as in [38](38-design.md#the-colours-of-song-parts): fret numbers keep 7:1 and bar numbers 4.5:1 on all of them (`theme.test.ts`).
   - With no loop, the **next bar** gets the fainter wash too, because guitarists read ahead.
4. **Techniques always visible.** PM brackets, let-ring brackets, bends, slides, vibrato, harmonics, hammer/pull arcs. Never hidden to save space.
5. **Section markers** are flags in the part's colour at the top of their bar, in place of the text alphaTab draws there, which is invisible and keeps the space (`views/flags.ts`). They grow with the zoom, 22 px high at 112 % (in Strip never under 26 px or over 34), so that they cover neither the tempo above nor the chords below. A flag that would run into the next one, another text (a bend's "full") or out of its row moves a little to the left, and is then cut with an ellipsis. Where a repeat goes over several parts, it names the time through that is playing. Repeat counts are shown as `×4` with the current repeat shown during playback (`2/4`). "Pass" is kept for loop passes only, so the two never share a word.
6. **Chord symbols** above the staff when present.
7. **Tuning badge** at the start of every line in horizontal mode: `Drop C#`, or the note letters when there's no name.
8. **String colours** (fretboard/highway, and optionally fret numbers in tab). Use a colour-blind-safe palette (Okabe–Ito based), one colour per string, consistent across all views:

   | String | Colour |
   |---|---|
   | 1 (high) | `#E69F00` orange |
   | 2 | `#56B4E9` sky blue |
   | 3 | `#F0E442` yellow |
   | 4 | `#009E73` green |
   | 5 | `#CC79A7` purple-pink |
   | 6 | `#D55E00` vermillion |
   | 7 | `#0072B2` blue |

   In the tab the colours apply to fret numbers (Settings → Look). The yellow, and the blue on the dark theme, would fail as text, so `tabStringColor` moves each colour toward the text colour only as far as needed to reach 4.5:1 against the page and every wash of a part's colour. This is the one place rule 2's 7:1 is relaxed (AA, not AAA), because the colour carries the string; turn the option off for 7:1 black or white numbers. The highway draws the colours as fills and always, the fretboard only with the option on; both use them unchanged for fills.

9. **No motion that isn't information.** No decorative animations. Only the cursor, the scroll and the highway move.
10. **Reduced motion** (Settings → Look, or the system's "reduce motion" preference, which counts too) switches the Strip view from continuous scroll to page-flip: the score stays still until the cursor passes 90 % of the width, then the next page starts with it at 10 %. The page view's smooth scrolling stops as well. The highway moves by design (the notes are the information), so it is unaffected; use Page view for a still score.
11. **Keyboard.** Space and Enter press a button the keyboard has moved to; after a mouse click Space plays, and on a section chip Space always plays (Enter picks the section). Escape closes a pop-up panel, leaving the focus on its button.
12. **Accessibility checks.** `e2e/a11y.e2e.ts` runs axe-core (WCAG 2.1 A/AA) over Home, All songs, the song, the fretboard and highway, and Settings in both themes, and checks the Tab order (a Skip to score link first, then top bar, score, transport; on a page Skip to the page, the navigation, the page), dialog focus and Esc, and the reduced-motion preference. The alphaTab score drawing is excluded: it is notation, not text.

For screen readers the alphaTab drawing is hidden and the score region is described in words instead (track, tuning, bar, section, the bar's notes). One quiet status line (`Announcer.svelte`) says when playback, the loop, the speed, recording or saving changes.

alphaTab styling goes through its display resources (colours, fonts) in `settings.display.resources`. The theme file maps app tokens to alphaTab resources so both themes stay in sync. Every text of the score is in the app's own typeface ([ADR-0016](adr/0016-bundled-font-and-icons.md)); the first drawing waits for it (`fontReady`, at most 3 seconds: then the system's typeface is used), because alphaTab measures the texts before it draws them. Components write no colours of their own and no text under 12 px (`tokens.test.ts`), and `theme.test.ts` checks the contrast of each pair in [38](38-design.md#colours).

## Fretboard view

- A neck of 120 px on a card of its own under the tab, or under the strip on the same card; in Focus the neck alone. String 1 at the top as in the tab. *Lowest string at the top* (once called player's view) turns it over; it is on the fretboard and in the search.
- Frets get closer together as on a guitar, as long as a note has room in the narrowest one; otherwise they are equally wide. An open string's note is left of the nut. Numbers stand at the frets with dots, and in Edit at every fret. `neck()` in `views/fretboardGeometry.ts` has these places for the drawing and for clicks alike.
- The notes being played are filled, with the fret number in them. The next beat's are outlines. Both have the colour of their part; with String colours on, the notes and the strings have the strings' colours.
- Fret window follows the section being played: the fret range its notes use ±2 frets (at least 6 frets wide; fret 0 stays in view near the nut). It changes when the section changes and snaps, with no animation (rule 9).
- Opens with `F` (action `fretboard`) or Settings → Look, under the score. Shows the first shown guitar or bass track; hidden for drums and keys. Note extraction (`views/noteTrack.ts`) expands repeats into played order, so the fretboard and the highway read the same model.
- In Edit mode on a guitar or bass track the panel is an input: it shows the caret's beat over the whole neck (0 to the track's last fret), and a click puts that fret on that string at the caret with the pen length; clicking the same fret again removes it. `F` toggles the panel while editing.
- The canvas is exposed to screen readers as an image whose label lists the current and next notes (`string 3 fret 5`).
- Drawn on a single `<canvas>` with `devicePixelRatio` scaling. Redraws **only when the beat changes**, not every frame.

## Highway view

- WebGL2 (raw or a thin helper; PixiJS only if it proves necessary). Instanced quads for notes, one draw call per frame for notes and one for the board.
- Note geometry built once per song from the expanded timeline (song-core gives `{timeMs, durMs, string, fret, techniques}`), uploaded as a static buffer. Per frame, only a uniform (`currentTimeMs`) changes. CPU cost per frame is essentially zero.
- Look-ahead window: 3 s at 100 % speed, scaled with speed so note spacing stays readable (0.75–6 s).
- Pick it in the view control's menu, with `V` (cycles Page, Strip, Highway) or Settings → Look. It is drawn over a horizontal score that keeps rendering underneath, so the clock, loops and the cursor stay as they are. Edit mode shows the strip score instead.
- Lanes run lowest string on the left (the player's view), in the string colours; the strike line is at the bottom, with the name of the part that plays under it at the left, on its colour. A head has a bright edge while it sounds. Heads are rounded boxes with the fret number (× for dead notes) from a glyph atlas drawn once. Sustains are a thin bar behind the head, ties continue as a sustain only. Bar lines are bright, beat lines faint. Played notes fade out within 250 ms.
- The perspective sets `w` per vertex so the number texture is interpolated correctly. Draw calls per frame: board, lines, notes (heads and sustains in one instanced draw).
- It uses the same latency-compensated clock as the score cursor. If WebGL 2 or the graphics context is lost, a message offers Page view.

## Tab editor (preview)

On by default since 0.6.1; Settings → Advanced turns it off (ADR-0009). The **Edit** tab (or **E**) goes to the last edited track. The arrow beside the word (*Choose the track to edit*) opens a menu of the song's tracks, with the last edited marked, and *Add or change tracks*; picking a track switches to Edit mode on that track of a Song JSON song (docs/27: Edit shows only that track; Ctrl+PageUp/PageDown switch track, each keeps its own caret; *Solo track* in the dock mutes the rest) (on an example song it first adds an editable copy, "<title> (copy)", to the library and edits that; the menu says how each track is tuned, and the button for the part you play is only in Play): a caret on the tab staff, digits type frets, letters toggle techniques, Alt+1..7 set durations, a fret typed on a rest gets the pen's length (set by the length keys, picked up from a note you type on, a quarter to start; a longer rest is split, a shorter one grows over following rests but never over a note), → on the song's last beat adds a bar, Ctrl+Z/Y undo and redo. In Edit mode F1 or ? shows the editor's keys (with a switch to the player's), and Ctrl+K lists every editor command, including those with no key (duplicate bar, add or duplicate a section, Tracks and tuning, Song info); both, and the toolbar's words and tooltips, come from one table in `editor/help.ts` that a test checks against the keymap. Edit keeps its own zoom and Page/Strip, separate from Play's (from the highway it starts on the page). Space plays from the caret's beat. While stopped, typing a fret, dead note, drum hit or keys note, transposing or moving a note to another string plays the beat under the caret, and Alt+←/→ steps a beat and plays it, as in Guitar Pro (Settings → Advanced → Hear notes as you type them, on by default; alphaTab's synth only, not the experimental SpessaSynth engine). On a song with no notes yet, the card says how to begin, with the keys drawn (*Type a number to write a fret. Arrows move. Space plays.*), until the first note, under the last line of the tab or, without room there, in a strip that the tab ends above; *Don't show this again* turns it off (Settings → Advanced → Key hints on a new song), and such a song doesn't show W106. **Toolbar** (`EditToolbar.svelte`, `editor/tools.ts`): one row, 66 px high at any width, of tiles with the sign as the tab has it and a word: lengths 1 to 1/32, Dot, Triplet, Rest, then Tie, Bend and the techniques, and Undo and Redo at the end. The length that is on is the one a note typed now gets: the pen's on a rest or while typing inserts, else the beat's own. A technique is on when the note at the caret has it. What there is no room for goes under **More**, from the right: Accent, Harmonic, Ghost, Let ring, Vibrato and so on; lengths, Rest, Undo and Redo never do. More also has 1/64, Harmonize (when its setting is on), *Tracks and tuning*, *Song info* and, in a band's song, *Notes for the band*. A drum track has its kit by name instead of techniques (the seldom used pieces under More) and Accent; a press moves the caret to that lane and puts the hit there or takes it away. A keys track has Note (the format has no ties or accents for keys). **Dock** (`edit/EditDock.svelte`): beside play, time, loop and speed it says where the caret is and what typing does (*D string, fret 5*, *typing replaces notes*), or how much is selected; then Count-in, Click, Solo track, Fretboard, History and Details. Mix, Progress, Mute me, Record and the trainer are found with Ctrl+K while editing. Under 1024 px the dock has two rows. **Saved state** in the top bar (`edit/SaveState.svelte`): *Saving*, *Saved* (left out under 768 px), *2 things to fix*, or *Not saved* in red with *Try again*; a band's song says *Live* or *Offline*. While stopped, the caret's bar is shaded. Typing overwrites by default; Shift+Insert (or a click on the caret's text in the dock) switches to insert mode for the session, where a note typed on a beat that already sounds goes on a new beat of the pen length before it and the rest of the bar moves along (more notes typed on that beat, on any string, make a chord there; a rest is filled as usual). B steps through the common bends; Shift+B or the Bend button opens a picker with every bend the format has (bend, bend and release, pre-bend, each from a quarter tone to two steps, or none; arrows and Enter, Esc closes). When an edit drops notes to make room (a longer beat, an inserted rest or note, a paste, a meter change), each dropped note flashes red and crossed out where it was for 0.6 s, besides the toast. With the mouse, a dashed box shows the beat and string a click would land on, a press places the caret, and dragging across beats selects them. The warnings (validator W-codes, re-checked 250 ms after the last edit) are the *things to fix*: a press opens them as a list; clicking one moves the caret to its bar. **Enter** (or Details in the dock) opens and closes the **details** ([Side panel](#side-panel)): the part, the note, the beat and the bar at the caret. The note has its bend, pick direction and tremolo picking; the beat its chord symbol, loudness and text; the bar its tempo and time signature, *Bar before* and *Bar after*, and under ⋯ its marker text, *Duplicate* and *Delete* (Ctrl+Insert inserts before, Ctrl+Shift+Insert after, Ctrl+Delete deletes). When the bar is one of several written once (a pattern), the panel says that edits change this bar only. Bars belong to their part, so a part written more than once changes everywhere. A meter change applies until the next bar with its own time signature; bars that get shorter are cut at the new barline and longer ones are padded with rests (the toast counts the notes cut, Ctrl+Z brings them back). A deleted bar's tempo or meter change moves to the next bar. The part's card has its name (*Rename*; the id stays), how many times it plays in a row (*Repeat*, written as repeat signs), and arrows that move it earlier or later in the song. Under its ⋯ are: add a new 4-bar part after it, play it again (the same bars), duplicate it as a new part, make this place unique (a copy replaces just this arrangement entry, so edits here no longer change the other times it plays), and remove it (a part that plays elsewhere stays there; one that played only here is deleted; the toast has *Undo*). A section keeps its meter wherever it plays: when a move would make its first bar inherit another meter, that bar gets its time signature explicitly. An arrangement equal to the sections in order is stored as none. A change that would still leave the song invalid is refused with the validator's reason. **Tracks and tuning** (under More, in the track menu and in the song's menu) has a card for each of the song's tracks: rename, 4 or 5 strings on a bass, change tuning (presets, or *Another tuning* string by string; keep the pitches, so frets move and notes with no place on their string go to the closest free one, or keep the frets, so the tab stays and the sound changes) and capo, remove a track (not the one being edited, and the card says so; patterns only it used go too), or add an empty guitar, bass, drum or keys track, which the caret moves to. Mixer settings follow their track by id when tracks come and go. **Selection**: Shift+←/→ extends a selection beat by beat (Shift+Home/End to the bar's ends, Ctrl+Shift+←/→ by bar), Shift+click selects from the caret to the clicked beat, and Ctrl+A selects the caret's bar, then (pressed again) every bar of the section where the caret is. Tuplet groups are always selected whole. The dock counts the selected beats. Ctrl+C copies, Ctrl+X cuts (the beats become rests of the same lengths), Delete clears, Ctrl+V pastes over what's at the caret (or at the selection's start), and Ctrl+D duplicates the selection (or the caret's bar) right after itself. A paste keeps rhythm inside barlines: each copied bar goes into one target bar, beats that don't fit the bar are cut, notes on strings the track doesn't have are dropped, and the toast counts what was cut; Ctrl+Z restores it. Copies paste into other songs too, as long as the track kind is the same. A plain move, a click or Esc drops the selection. **Pitch**: Ctrl+↑/↓ transposes the selection (or the note under the caret) a semitone, Ctrl+Shift+↑/↓ an octave; repeated presses are one undo step. A note stays on its string while the fret fits (0 to the track's last fret) and otherwise moves to the nearest free string that can play it, losing a bend; if any note has nowhere to go, nothing changes. Dead notes stay. Alt+↑/↓ moves notes to the next string up or down at the same pitch, refused when that string is taken or can't reach the pitch. Chord symbols are not renamed. Ctrl+L loops the selection's bars (or the caret's bar) on their first pass. **Ask Claude** (Ctrl+Shift+C, desktop app) saves and copies a prompt that names the selected bars and tells Claude to read them with `get_selection`; the user pastes it into Claude and finishes the sentence. **Harmonize** (experimental, Settings → Advanced; under More and in the palette) writes a harmony line for the selected bars of a guitar or bass track (docs/21): interval presets (3rd by default, 4th, 5th, 6th, octave, or semitones; above or below), a target track or a new track (asking before it overwrites notes), the key per section and the chords, both editable and, when changed, saved in the song only if the user says yes, and **Refine with Claude**, which writes the harmony and copies a prompt asking Claude to improve it. It is one undo step, with *Undo* in the toast. **Drums**: on a drum track the caret's rows are drum pieces (lanes), drawn where the piece sits on the percussion staff; pieces on the same line (closed and open hi-hat, ride and ride bell) are neighbouring lanes, and the dock names the lane. X or any digit toggles a hit of that piece on the beat (the last hit removed makes a rest), Delete removes it, A toggles the beat's accent, and a click picks the lane nearest the click (the more common piece where two share a line). Durations, rests, selection, copy and paste work as on guitar; ties, bends, techniques and transpose don't apply. Tracks can add an empty drum track. **Keys**: on a keys track the rows are the keys of the keyboard, C8 at the top to A0, drawn at the note's place on the treble staff (sharps on their natural's line, as alphaTab spells them without a key signature); ↑/↓ moves a semitone and the dock names the note. X or any digit toggles that note in the beat (pitches are kept low to high; a flat counts as its key), Delete removes it, and Ctrl+↑/↓ transposes the note under the caret (the caret follows) or every note in the selection, refused past A0–C8; notes landing on one key merge. A click picks the natural note at that staff position. Ties, techniques and string moves don't apply. Tracks can add an empty keys track. **Right-click menus** (docs/23 CM4): right-click, long press or the Menu key / Shift+F10 on the score in Edit mode opens a menu built from the same table as the palette (`menus/edit.ts`, so keys shown can't drift). A beat outside the selection gets the caret first; inside the selection the selection stays. Items that don't fit the track kind (techniques on drums, string moves on keys) are left out, Paste is disabled until something is copied, and the Bar submenu holds insert, duplicate, delete, select, tempo/meter/marker (opens the details), loop and Harmonize. Shift+right-click keeps the native menu. **Takes and tracks** (docs/23 CM2): right-click, long press or Menu / Shift+F10 on a take in Tracks opens Make active, Rename, Nudge ±1 ms, Line up with the tab, Use offset for new takes, Write it as tab (experimental), Export as WAV, Show export folder (desktop) and Delete take; the Synth row offers Use the synth part. A row in the Mix popover opens Solo, Mute, My part, Show in score, Sound ▸, Centre pan and (editor on) Tracks and tuning; items that can't run now stay in the menu with the reason. Esc closes the warnings or the details; it never leaves Edit (the Play tab or Ctrl+1 does, docs/27). Edits autosave (see [09](09-storage.md#migrations)). **New song** (Ctrl+N, or New song on a page) creates a blank Song JSON song (name, guitar or bass, strings, tuning, speed, meter, bars) and opens it in Edit mode. The window draws a line of that empty tab as the choices are made (`EmptyTab.svelte`). When the song changes on disk while editing, the editor loads the new version if it has no unsaved edits; otherwise the user's edits are saved on top. After Claude changes the open song, the toast offers **Undo**, which restores the revision before Claude's. **History** (Ctrl+Shift+H, or the dock) lists the song's revisions (current file plus `history/`) with what each changed from the one before it (`library/changes.ts` compares the two files as the rows come into view: tracks and bars, speed, meter, tuning, title and the like; nothing extra is stored), who wrote it and when. A band's song has the editing sessions of its people instead. **Restore** saves the chosen one as a new revision, and the line that says so has *Undo*.

## Keyboard shortcuts (defaults)

| Key | Action |
|---|---|
| `Space` | Play / pause |
| `Esc` | Stop and return to start point. A take being recorded goes on |
| `Home` | Back to the start of the loop, or of the song; while recording, save the take and go back to where it began |
| `L` | Toggle loop |
| `[` / `]` | Loop start / end at current bar |
| `←` / `→` | Previous / next bar |
| `Shift+←` / `Shift+→` | Previous / next section |
| `↑` / `↓` | Speed ±5 % |
| `T` | Toggle speed trainer |
| `C` / `M` | Count-in / Click (a tick on every beat) |
| `P` | Mute me: the band plays without my part |
| `1`–`8` / `Shift+1`–`8` | Solo / mute track |
| `V` | Next view: Page, Strip or Highway |
| `F` | Fretboard under the tab |
| `G` / `B` | Mark a loop pass Good / Again |
| `S` | Progress |
| `X` | Mix |
| `Ctrl+K` | Search: parts, songs and everything the app can do |
| `F1` | Keyboard shortcuts |
| `E` | Edit mode (tab editor, if enabled) |
| `Ctrl+N` | New song (opens in the editor) |
| `Ctrl+Shift+H` | Song history |
| `Ctrl+O` | Import file |
| `Ctrl+Shift+E` | Export song |
| `Ctrl+B` | Songs: from the song to the pages, and back |
| `F11` | Focus: only the tab and the controls |

All shortcuts are remappable (Settings → Shortcuts) and stored in `settings.json`. One list (`components/ShortcutList.svelte`), grouped as the app's screens are and with a search over names and keys, is behind `F1` and in Settings, where its keys can be changed. Edit mode has its own keys, listed in the [tab editor](#tab-editor-preview) section. Design rule: every practice action is one key, reachable with the left hand while the right hand holds a pick. A MIDI/USB foot controller mapping is planned (M6) and reuses the same action ids.

## Performance budgets

Measured on the reference PC (i5-13400F, RTX 4070, 32 GB, Windows 11, 1440p 144 Hz). CI runs a reduced version ([11](11-testing.md#performance-tests)).

| Metric | Budget |
|---|---|
| Cold start → Home visible | < 1.0 s |
| Cold start → SoundFont ready | < 2.5 s (background, non-blocking) |
| Song JSON → alphaTex conversion (200 bars, 4 tracks) | < 20 ms |
| Song load → first page rendered (200 bars, 4 tracks) | < 300 ms |
| Full render of the same song (background) | < 1.5 s |
| Frame time during playback, main thread | p99 < 8 ms (fits 120 Hz with margin) |
| Cursor jitter vs. audio | < 1 frame |
| Audio underruns in 30 min looping session | 0 |
| Memory (app total) with a 200-bar song loaded | < 400 MB |
| All songs with 1000 songs | scroll at display refresh rate; search < 16 ms |

Implementation rules that keep the budgets:

- alphaTab renders in workers, lazy (only visible partials). Verify `display.renderingResources`/`lazy` options in the pinned version.
- No Svelte reactive state updates during playback for anything per-frame. Per-frame code reads the clock and draws directly.
- No layout thrash: the beat box, the washes and the playheads move with transforms only, and only when the beat or the bar changes.
- Large derived data (expanded timeline, note buffers) is computed once per song load and cached by `songId + revision`.
