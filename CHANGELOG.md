# Changelog

All notable changes are listed here. Format based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [SemVer](https://semver.org/).

## [Unreleased]

### Added

- On a phone, Home, Songs, Bands and Settings are along the bottom. Home has your last song with one large button that practises the part furthest off, and your latest songs with their shapes. Bands lists all of your bands.
- On a phone or tablet, Back closes the open window, menu or sheet instead of leaving Fretline.
- Export any song as a standard file: Guitar Pro, MIDI, alphaTex or its own file. Open a song’s ⋯ menu and choose Export, or press Ctrl+Shift+E. It works for your own songs, imported files, demos and shared songs, on your own device, with no account, plan or connection. The Share window says what each format can't hold, and Settings → About and updates says what you can count on. A help page has a table of what each format keeps (`docs/help/exporting-songs.md`).
- On a phone you can see the open song’s takes, listen to them and delete them: **Takes** in the ⋮ menu, or **Show takes** right after recording. A take shared with the band is deleted for everyone, so it asks first, here and in Tracks.
- First-run tips in Play mode: how to loop a part and slow it down, one step at a time. They go away for good once you have looped a part at another speed, or with Got it (Settings → Look → Show tips brings them back).
- The library shows Open a demo song and Import a file while you have no songs of your own, and lists the demos under a Demo songs heading of their own, with Hide.
- A new user starts in the light or dark theme their computer or phone is set to, and follows it when it changes. Settings → Look has Dark, Light and Same as system; a chosen theme always wins, and anyone who already used the app keeps the look they had. The window no longer flashes a different colour while the app loads.
- Every song in the library has a **⋮** button with the same menu as right-click (Export, Rename, Share, Remove and the rest), so you find it without right-clicking, with touch or the keyboard. On phones and tablets it replaces the row of small buttons, which leaves more room for the title.
- Browser version: installable as an app, and it works offline after one visit: songs play, and Settings, Tracks and the other windows open. If the sounds aren't there yet, it says so instead of showing the song as playing in silence.
- Browser version: Settings → Backup. Back up all songs (with their takes and backing tracks) to one `.fretline-backup` file and restore it; restoring skips songs the library already has. The browser is asked to keep Fretline's data (persistent storage), and the section shows whether it does and how much space is used.
- Browser version: a warning above the library, until dismissed, that clearing browsing data deletes the songs, a reminder to back up when songs have gone two weeks without a backup (at most every two weeks), and in Safari a note about its 7-day storage rule and Add to Dock.
- Browser version: Settings → Claude explains that connecting Claude needs the desktop app, and the Recording popover says browser recording has more delay and no driver choice.
- Recording: pick any input of the interface (Input 1 … Input N), see each input's level and click one to record from it, a level meter with peak hold, dB readout and a CLIP light that stays lit until cleared, and Test your input: a 7-second check that says whether the signal arrives, which input the guitar is on, and whether it clips, is too quiet or too noisy.
- Recording survives a failing input. A take is written to disk while it records; after a crash, a failed save or a song change mid-take it comes back as a recovered take. Unplugging the interface mid-take stops and saves the take up to there. The Input popover says what happened (unplugged, used exclusively by another app, Windows microphone privacy, no audio arriving, a Bluetooth headset in call mode) and reconnects by itself when the device is back or the default device changes.
- Help pages for users (`docs/help`): audio interfaces tried with Fretline and how to choose the input, and a recording troubleshooting guide that explains every input, level, dropout, calibration and recovery message.
- Start a band: Share, With your band, says what sharing does (live editing, shared takes and notes, nothing to install for bandmates), then takes you through your name, signing in (right there, with the emailed code) and Bands with its price (€36 a year or €4 a month, for the whole band), before anything is sent. The empty Shared songs group offers Share a song and Join with a link.
- Invite your band: the Share window explains what bandmates do with the link, and copies a ready-made message for the group chat, opens an email, or uses the system share sheet. Links carry your name and the song's title (in the part after #, never sent to the server), so a bandmate who opens one sees “Ville invited you to …”, can give their name and signs in inside the Join window, in the browser without installing anything.
- Shared songs by band: Make shared offers to add the song to a band you're already in (same invite link and bandmates, nothing to set up) or start a new one. Songs a bandmate adds show up in Shared songs on their own, marked new, with a short note. A song a bandmate changed since you last opened it has a dot and says who changed it and when. With more than one band, Shared songs are grouped under each band's name.
- Shared songs: a banner over the tab says, in plain words and with the next step, when something stops the band from editing: offline or reconnecting (what still works, edits kept to send, when it tries again, Try now and Make a copy; it reconnects as soon as the network is back), read-only after Bands ended (Renew Bands for the owner; who can renew it and Make a copy for everyone else), listen-only, this device lost its key (Sign in), and the band's recordings are full (new takes stay on this computer; Open Tracks, See usage). A removed bandmate is told what happened and that their last copy is open in Your songs.
- Shared songs: the band’s panel, from the avatars in the top bar, shows who is here now and where each bandmate is working (“editing Verse, bar 5”), who is away, and a light list of what changed lately: edits (by person, with how many changes), takes recorded and notes written or marked as done, with Go there for a bandmate and for each note. The invite link and History are one click from there.
- Shared songs: a bandmate's selection shows on the tab, tinted in their colour, not only their caret. Two bandmates never show in the same colour.
- Notes on bars are easier to find in shared songs: the avatars in the top bar say how many are open, Note on this bar… when you right-click a bar or a note in Edit mode and in the command palette, which opens the band’s panel ready to type, and a message when a bandmate leaves a note (who, which bar, what it says, with Show). An empty list says what notes are for. A bandmate who just joined is told whose band it is and where editing and notes are.
- Sync server quotas: a band's recordings share one quota (10 GB by default) across every song its owner shares, with a clear message when it is full; at most 16 people per shared song and 100 shared songs per account by default, all set in `wrangler.jsonc`. Take uploads and opening old versions are rate limited per song. The Share window shows how much of the band's quota is used.
- Cloud backup with Bands: your own songs (not recordings) are backed up to the server when they change, and come back on a new computer or after the browser's storage was cleared. Settings → Backup shows the last backup, has Back up now and Restore all, and lists every backed-up song with its size and date, each with Restore and Delete, including songs no longer on the device. The list also works after the plan has ended, and deleted copies can be restored for 30 days. A switch there turns backup off on this device and asks whether to keep or delete the copies on the server; it is on by default, and a notice above the library says so once. A song changed on two devices keeps both versions. The backup is in Download my data and is deleted with the account.
- Settings → Account and plan → Plan: Get Pro, Get Bands, Manage subscription and Restore purchase. Checkout opens in your browser, and the plan updates when you come back to the app. The store address is still a placeholder.
- Pro gating, switched off until launch (docs/31): recording, transcription, WAV export of the mix and Progress can ask for Pro, with an upgrade prompt. Existing takes always play and export, and practice keeps being recorded for everyone.
- Sync server: Pro and Bands bought through Polar unlock on the account. A signed Polar webhook sets the entitlements (purchase, renewal, cancellation, past due with a 7-day grace, revocation, refunds), finds the account by the checkout's account id or the email, and a purchase made before signing up is picked up at the first sign-in.
- The account data export lists each shared song you are in, with what you recorded, the notes you wrote and how many edits you made.
- Review Claude's edits to shared songs: with Settings → Claude → *Review Claude's edits to shared songs* (on by default), Claude's changes to a shared song become a draft in your own app instead of going to the band. A strip above the score lists what changed; Review outlines the changed bars and switches between the draft and the current song; Accept sends it to everyone as one change labelled Claude's, merged with what bandmates did meanwhile (with a warning where it would overwrite their changes); Discard throws it away. Claude is told the edit was drafted and says it is ready to review, not that the band has it; it can read the draft, learns whether the last one was accepted or discarded (and doesn't resend a discarded change unasked), and sees which song has a draft waiting. This covers `update_song`, `patch_song`, `upsert_section` and `harmonize`.
- Claude connection: new prompts. "Write a song in the style of one of mine" (`write_like`) reads a library song's tuning, groove, sound and form and writes a new original song in that style. "Arrange a part for a bandmate" (`arrange_for_bandmate`) writes a part for their instrument and level into a shared song and leaves them a note on it. "Exercise from my weakest bars" (`from_practice_stats`) now reads the bars your practice stats flag, works out what makes them hard and builds a three-step exercise from them, and says so when stats are empty or need Pro. Song arguments complete from the library.
- `plugin/`: the Claude directory plugin for the Claude connection, ready to become its own public repository: manifest, README with tools, prompts, privacy policy and troubleshooting, install guide, screenshot list and submission notes. `bun run plugin:build` fills in the product name and URLs, bundles the server, and checks the result against the directory's rules.
- Send feedback: a short form in Settings → About and updates, also in the command palette (Ctrl+K). What you were doing, what you'd like, and an address for a reply if you want one. You see exactly what is sent, and copy it or open a mail with it; nothing is sent on its own.
- Report a problem (Settings → About and updates): builds a short report (app version, system, audio setup, recording inputs, recent errors, last crash) that you read and can edit, then Copy or Email support. Nothing is sent automatically. For the recording input it lists every input device with its formats and buffer sizes, the format and channel in use, the calibration and the input's last problems; owner names in Bluetooth and phone device names are replaced with `<name>`. The support address is set in one file (`support-address.ts`) for the app, the site and the Claude plugin; until it is set, only Copy is offered and the app says support by email isn't set up yet.
- Crash capture: Rust panics go to `logs/crash.log`, and JS errors, unhandled rejections and console warnings to `logs/app.log` (the browser build keeps recent errors in the browser). Emails, tokens and user names in paths are removed before anything is written. After a crash, the next start offers to report it.
- Licences: Settings → About and updates shows the version, copyright and licence, and a searchable list of every third-party component with its licence text and notices. The same texts are in `THIRD_PARTY_NOTICES.txt` (npm packages, Rust crates, the Basic Pitch model and its NOTICE, alphaTab with its source link, the Bravura font, the SONiVOX SoundFont, TinySoundFont and SFZero, and the Bun runtime in the MCP server), generated at build time, installed next to the app, served with the web build, and attached to the MCP server release and the `.mcpb`. `bun test` fails when a shipped dependency is missing from the notices or uses a licence outside the allowlist; `bun run notices:cargo` refreshes the Rust list after a `Cargo.lock` change. The README has a copyright line.
- Sync server: an account can upload 6000 songs or takes an hour and 20 000 a day to the cloud backup. The app waits and carries on by itself when that is reached.
- Sync server: `staging` and `production` environments in `wrangler.jsonc`, each with its own Worker, rooms, D1 database and R2 buckets in the EU, and a cron trigger. The README lists every secret, what it is for and how to make it; `.dev.vars.example` is the template for local secrets. Deploy with `bun run deploy:staging` or `deploy:production`.
- Sync server: D1 schema migrations in `apps/sync/migrations`, applied with `bun run migrate:staging` or `migrate:production`, and a test that they give exactly the schema the code creates.
- Sync server: `bun run setup <staging|production>` checks an environment on Cloudflare: logged in, D1 database and R2 buckets present (`--apply` creates missing ones in the EU), the database id in `wrangler.jsonc`, every secret set, `MAIL_FROM` filled in, migrations applied and, for production, the signing key trusted by release builds. Dry run by default; never deploys or sets secrets.
- Sync server: `bun run smoke <url> <your email>` tests a deployed server end to end: health, sign-in, a room made by a test account with Bands, a second account joining, live edits both ways, a take uploaded and downloaded, then deletes everything it made, also when a step fails.
- Sync server runbook in `apps/sync/README.md`: first deploy step by step, deploying updates, rollback (code and the accounts database), rotating each secret, checking backups, what to watch in the Cloudflare dashboard and the $5, $10 and $20 cost alerts.
- Sync server upkeep: each song's edit history keeps 90 days (and always its latest 2000 edits) and is pruned daily; rooms snapshot themselves to an R2 backup bucket daily when they changed, and the accounts database is dumped there as SQL every night. An operator API (`/admin/`, behind `ADMIN_TOKEN`), `scripts/room-backup.ts` and a restore runbook in the sync README export, restore and check rooms.
- Sync server: `bun scripts/admin.ts <server> counts` shows weekly totals: active bands and rooms, songs edited by two or more people, and takes shared. Worked out on request from what rooms already keep, with no names, emails or titles; the app sends nothing for it. Guide for the first bands and how to read the counts: `docs/35-pilot.md`.
- Sync server: `bun scripts/admin.ts` can sign an account out everywhere (`signout`), sign everyone out of a room (`signout-room`) and take one song out of a room with its takes' audio (`remove-song`). Each says what it will do and needs `--yes` to do it. The incident runbook uses them.
- Incident runbook (`docs/36-incidents.md`): what to do first when the sync server is down, a deploy goes wrong, data is lost, a secret leaks, an account is taken over, personal data leaks, content is reported, the payment webhook fails or a hosting limit is hit, with message templates. The server README gains taking the server offline, taking one song out of a room (`scripts/room-edit.ts`) and signing an account or a whole room out.

### Changed

- Fretline has a new icon: a guitar pick lying on its side, which is also a play button, in the colours of a verse, a chorus and a solo. It is the same in the app, in Windows, in the browser and on a phone’s home screen.
- The player on a phone is made for your thumb. Play is large, with the loop and the speed above it. The parts of the song are a row you swipe: tap one to pick it for the loop. Everything else, from the count-in to Share, is behind ⋮ at the top right.
- On a phone, menus, Mix, Progress, the loop, the speed and the trainer come up from the bottom. Swipe them down to close them.
- An invite link starts with who invited you to what, your name and Join. If you aren't signed in, you do that after Join and are in right away. On a phone nothing comes before it.
- With text twice as large, a phone gives the player, its sheets and the pages the room they need, on more lines where one isn't enough. Only in the list of songs are names and details still cut short. The app also keeps clear of the notch and the home bar.
- On a tablet, switches, the buttons in Details and the bar numbers in Tracks are easier to hit with a finger.
- Share is one window with three ways: with your band, as a file, for another app. Starting a band with a song, who can edit, the takes that go in a file and every export format are steps inside it, and when the band is there the window shows the invite link. Ctrl+Shift+E still goes straight to the formats, and what each one leaves out is said before you save. When something stands in the way (offline, signed out, Bands has ended, listen-only), its card says so and has the button that helps.
- A feature that needs Pro shows what you were about to do, what else comes with Pro, the price and what stays free. You can sign in there too.
- Copy invite link in a band song’s menu copies the link at once.
- New song shows the empty tab you are about to get, with its strings, tuning, speed and meter, while you choose. A tuning you drop, a fifth bass string or 3/4 is seen before the song is made.
- Tracks and tuning (it was Track setup) has a card for each track with its name, strings, tuning and capo, and says why a track can’t be removed. Song info has the same fields as New song.
- History says what each version changed: which tracks and bars, the speed, the tuning, the title. Restore is on every row, and Undo beside the message takes it back. A band’s song has the same list, by who did it.
- Tags has the tags of your other songs as buttons, so that a tag is one press and not spelled two ways.
- Join says whose band it is, and what to do when it can’t let you in: no connection, not signed in, a link that has ended or isn’t one, a band whose plan has ended, a band you are in already.
- Harmonize, the tap window, the stop question of a recording and the band’s windows look and close like the other windows, and Esc goes back one step at a time.
- In a window with steps and in Settings, Esc goes back one step also after a click beside the controls, and the keyboard goes on close by when the control it was on goes away, never on a button that deletes or restores something. A held Enter presses once.
- Deleting a take everyone has says which take, and that it can’t be brought back.
- Settings has eleven sections in plain words: Look, Sound, Practice, Recording, Shortcuts, Account and plan, Bands, Backup, Claude, About and updates, Advanced. From Home, All songs or a band it is a page; over a song it is a window. The theme is chosen from three pictures. Everything you have set stays as it was, and Ctrl+K finds a setting by its old name too. Input, Test timing and the export folder are together under Recording, and cloud backup is under Backup.
- The keyboard shortcuts (F1) are grouped as the app's screens are and can be searched by name or key. Settings → Shortcuts has the same list, where each key can be changed and put back.
- Help in the navigation is a menu: the guide, the keyboard shortcuts, Report a problem and Send feedback.
- Settings → Bands lists the open invite links of the bands you own, each with Revoke.
- Fretline opens on a start page. Your last song is there, large, with how close each part is to full speed and one button that practises the part that is furthest off. Under it are your latest songs, each with its shape, key and tempo, beside them what changed in your band and what you have practised this week. All songs has every one of them, with filters, headings that sort, and a search that narrows the list as you type. In a song the list is gone and the tab has the full width: Songs at the top left, or Ctrl+B, goes back and forth. Leaving a song pauses it and keeps its place, loop and speed.
- Every band has a page: its songs with who changed them last and when, its members, the invite link to copy, a song of yours to add. You can give a band a name, which only you see. The daily goal is set on the start page too.
- Someone new starts with a song to play and three ways to begin (bring a tab, write a song, join a band), in the browser too. This takes the place of the desktop app's welcome window. The better sounds are offered once you have played something.
- What needs you is said in one line at the top, one thing at a time, the most urgent first: an unsaved take or edit, a lost connection, Claude's draft, an update, a backup.
- Discarding Claude’s draft of a band’s song no longer asks first. The message that says so has Undo.
- An invite link you copy from the menus or the band’s page really works for a week and for 10 people: an older one that has been used, closed or is running out is replaced by a new one.
- The window has a new order. The tab lies on one card and starts at its top: the song’s title and artist are in the top bar instead (exported and shared files keep them). The name there opens the song’s menu, and Share has the ways to give a song to someone: with your band, as a file, for another app. How the tab looks is on the tab itself, at its lower right: Page, Strip or Highway, the zoom, and Focus, the new name of practice mode (F11). Search still finds it by the old name. In a shared song the avatars open the band, with its notes. Messages appear above the map of the song’s parts.
- The controls at the bottom say in words what they are and what they are doing: what is looped, how fast it plays, what the trainer does. Metronome is now Click, Play along is Mute me and Practice stats is Progress; the keys are the same, and search finds the old names. The Stop button is now a button back to the start of the loop or the song; Esc still stops and returns to where you pressed play. After a loop pass the loop asks how it went, and Again and Good stand beside it until you answer. While you record, Record turns into a red Stop that shows how long the take is, and only what you need then stays.
- The menus have one form: every line has its icon, its key and, when it can’t be used, the reason. The song’s menu is the same under its name and behind ⋯ in the lists, and has Share, Export, Tracks and tuning, Settings and Shortcuts. The gear is gone from the top bar.
- Mix, Progress and the band have one place, beside the tab. The tab makes room for it and stays where it was, so you can play, loop and change the speed while it is open. Its button, its key, × and Esc close it. From the tab, Esc first stops the song or, in Edit, drops the selection.
- Mix has one line per track with volume, mute and solo, and opens one track at a time for its sound, pan, reverb and whether it is in the tab.
- Progress says how fast you play the song clean, shows each part in its colour, and gives one advice: which bars to loop, and how fast to start. One button does it. In a demo song, Make it my song starts your own copy.
- The band’s panel has it all in one list: who is here and where, the open notes in the order of the song, and what changed lately. The number of open notes is beside the avatars again. A note that is dealt with is marked Done, and can be reopened.
- Beside the song’s name you see what you play and how to tune it (“Guitar, E standard”). Press it to play another part, or to show the bass or the drums too. The tab no longer repeats the tuning.
- The loop, the speed and the trainer open small pop-ups in the dock: move the loop’s first and last bar, pick a speed or type it in per cent or BPM, and set the trainer as one sentence.
- Focus (F11) is new: a band in the colour of the part you play says its name in large letters, which pass you are on, what comes next, the beat, the bar and the speed. The tab is as large as your screen allows, with the row you play always at the top. Below it are only the map and one row of controls. A loop pass asks “How was that pass?” there without moving anything, and a take has its red Stop.
- The Strip view fills its card: the line is as large as there is room for, the bars are coloured from top to bottom, and the name of the part you play stays at the left. Zoom still works, and the strip keeps a zoom of its own; a press on the number makes it fit again.
- The fretboard is a clear neck with frets spaced as on a guitar, in the colour of the part you play, or of the strings when String colours is on. The next notes are outlines. Player’s view is now called Lowest string at the top.
- The Highway view shows the name of the part at the strike line, and its notes no longer glow or leave a tail under the line.
- Edit’s tools are one row with the signs you see in the tab and a word under each: note lengths, rest, tie, bend and techniques. The length that is on is the one your next note gets. In a small window the last ones are under More, with 1/64, Tracks and tuning, Song info and the notes for the band. Drums have the kit by name.
- While you edit, the controls at the bottom say where the caret is and what typing does (“D string, fret 5”, “typing replaces notes”); press it to switch between replacing and inserting. Only this track is now Solo track.
- Edit has a details panel beside the tab: the part you are in, in its colour, and the note, the beat and the bar at the caret. It replaces the rows of fields under the tools and holds everything they had. What you type in it goes to the bar you typed it for, even if you click elsewhere first. In a large window it is open until you close it; Enter or Details opens and closes it.
- Removing a part or a bar in Edit shows a message with Undo.
- The box at the caret is a little larger.
- The top bar says whether the song is saved: Saving, Saved, or Not saved with Try again. If something in the song needs a look it says how many things there are to fix, and takes you to them.
- An empty song shows on the tab itself how to begin.
- Tooltips and lists of keys in Edit come from one table, so they show only keys that work there. On a control you reached with Tab, no key changes the song by mistake; Esc goes back to the tab.
- Right-click a bar in Play to play from it, loop it or its part, start or end the loop there, edit from it or write the band a note.
- Edit goes straight to the track you edited last; the arrow beside it lists the tracks.
- Search (Ctrl+K) finds in three groups: in this song, songs, and what you can do. Old names still find the new ones.
- Tracks has a new order. Its tools are one row over the lanes, the ruler shows the song’s parts in their colours and picks them for the loop, and the take or audio file you click opens in a panel beside the lanes. The input, the tuner, the timing test and the export are in one window. Calibrate is now Test timing, Auto-align is Line up with the tab, and Transcribe to tab is Write it as tab.
- Record is the main button at the bottom in Tracks and says what it records. While you record, it is Stop, the lane fills with what you play, and the count-in stands over the lanes in large numbers. The trainer, Mute me, Mix and Progress are under More, with the same keys.
- When a take can’t be recorded, Record’s place in Tracks says why, with a button that helps: Make a copy, Try again, Change input.
- Esc no longer ends a take, so you can’t lose the end of one to a stray key. It says how to stop instead.
- Back to the start while you record saves the take and goes back to where it began, ready for the next one.
- Tooltips say the name and the key, and nothing more.
- Opening or closing the song list, or making the window wider or narrower, keeps your place in the tab.
- A calmer look: black, white and grey instead of orange, and one typeface, Schibsted Grotesk, in the app and in the tab. Buttons, sliders, fields, menus and windows have one form, with one set of icons. Every button is where it was, with the same name and key. The smallest texts are bigger. In a window the heading and the buttons stay in place while the rest scrolls.
- A song has its colours. Every part (verse, chorus, solo) has one colour, the same on the map at the bottom, on the tab, on the Loop button and along the top of Tracks. The map is taller and shows how close you are to full speed in each part you have practised. On the tab each part starts with a flag, the loop is a soft wash, and a box frames the notes to play now, instead of a line that ran over the fret numbers.
- Parts are numbered in plain words: “Verse 2” instead of “Verse (2)”. A loop over several parts says so: “Verse 1 to Chorus 1”.
- String colours in the tab are a little stronger, so that they can be read on every part’s colour too.
- Settings opens with the keyboard on the section that is open.
- What you type right after Ctrl+K ends up in the search, also when the search window is still loading. A window that couldn't be loaded opens with the same button once the connection is back.
- In a Windows contrast theme the chosen button, the playback position and what is switched on are easier to see.
- Importing a song file over 32 MB is refused with a message, the same limit as for the song inside a `.fretline` file.
- Importing a Guitar Pro or MusicXML file that unpacks to more than 128 MB is refused with a message.
- Browser version: a content security policy now limits what the page may load and run.
- Shared songs: when you leave a band’s song, the invite links you made for it stop working.
- A new user starting in a narrow window (under 1100 px) sees the song list over the demo, instead of no list at all.
- A new library opens the Glass Harbor demo instead of a technique sheet, and lists the playable demos before the technique sheets.
- The desktop welcome dialog starts with opening a demo or importing a file; better sounds and connecting Claude follow, both marked optional.
- On a phone, the first start offers the better sounds (31 MB) in a row above the transport, with **Not now** and **Download 31 MB**. It waits for an answer instead of disappearing after a few seconds, covers nothing, and downloads nothing until you press Download.
- On a first start in the browser version, the better sounds are mentioned after the practice tip is done or dismissed, not at the same time.
- Loop and Trainer pressed with no bars selected now say to click a section at the bottom.
- No stutter on the first press of Play on a slow computer: the song list's "last practiced" tooltip is written when you point at it, not every time practice is recorded.
- Typing in the tab editor is much faster on long songs. On a 300-bar song the delay is about halved; in a song of 1000 bars and 8 tracks a note is on screen in about 0.2 s instead of 0.5 s, and a new bar in 0.3 s instead of 0.65 s, with much shorter freezes (while the song is stopped, playback data is now rebuilt after the edit is on screen). In a shared song, bandmates' edits show up about three times sooner.
- Faster in several places: the first song shows up to 20 % sooner; the browser version starts about half a second sooner on a slow laptop and connection (Settings, Tracks and the other windows load when first opened); going back to a song you opened a moment ago is about a quarter faster on a long song; making a Guitar Pro or MusicXML song editable is faster in the browser (no second 300 KB download of the score engine); and playback with backing tracks and takes is smoother on slower computers.
- Shared songs: checking which songs bandmates changed is one request per band instead of one per song, so it stays quick with a long set list. Sync servers from before this still work.
- The six test songs (All Techniques, Minimal, Tuplets and Dots and the other technique sheets) are no longer listed; Settings → Advanced → Show test songs brings them back.
- Latency calibration plays 10 clicks at uneven gaps (a latency near the click spacing can no longer give a confident wrong answer), finds latencies up to 400 ms, counts the clicks as they play, says why it failed (input silent, no clicks back, too few, inconsistent) and remembers when each input was calibrated. The Input popover has step-by-step instructions.
- Takes in shared songs upload as FLAC instead of WAV, in the desktop app and the browser build: lossless, and about two thirds of the size and upload time or less. They are still kept as WAV on each device, and takes shared as WAV by older versions keep playing ([ADR-0015](docs/adr/0015-flac-for-shared-takes.md)).
- Settings → Account and plan without a server says sign-in isn't available yet, instead of sending you to Sharing. One constant sets the hosted server for launch, and then an empty Sync server address uses it.
- Clearer errors when the sync server doesn't explain one: a wrong address or old server (404) says to check Settings → Sharing, an outage (5xx) says to try again later and that songs and Pro are safe, and too many tries says to wait. They replace "The server said 502." In a browser that can't record, Record says why instead of pointing to the desktop app.
- Settings → Sharing: the Create token field moved under "Own server without accounts" and is hidden once you're signed in, because servers with accounts ignore it (docs/29).
- Delete account warns while Bands is active that deleting doesn't cancel the subscription, and links to Manage subscription.
- Delete account now says, before you confirm, what happens to the shared songs you own and how to hand them over first.
- MCP server reliability: `get_app_status` says what to do when Fretline isn't running, what still works without it, and whether the app crashed or froze (`lastSeen`). A shared song a crashed app left behind is no longer offered to Claude, so edits to it can't vanish. A shared edit Fretline doesn't confirm in time comes back as `unconfirmed` instead of claiming it landed. `E_CONFLICT` says who changed the song and when, with how to re-apply without undoing their change. Songs over 60,000 characters of JSON come back from `get_song` as an outline, then one section at a time (`section`), so results stay under Claude Code's size limit; `full: true` still gives the whole song.
- MCP tools: every tool says whether it is read-only and whether it can overwrite song content (`add_note` was missing this). Error messages tell Claude how to recover: `patch_song` path errors show the path layout and an example, `upsert_section` without an id lists the existing section ids, a bar range past the end of the song names the song's length, and importing a Guitar Pro song says how to make an editable copy. `get_practice_stats` without Pro no longer asks Claude to sell Pro to the user.
- Releases and the sound pack are also copied to a Cloudflare R2 bucket when its secrets are set; **Copy a release to R2** copies an existing one by hand.
- Every download address (updates, MCP server, sound pack) now comes from one file, `downloads.json`. Downloads still come from GitHub Releases; once an own download host is set there, the app tries it first and falls back to GitHub.
- The default sync server now comes from one build-time value, `VITE_SYNC_SERVER`, empty unless set: release and web builds read it from the `SYNC_SERVER_PRODUCTION` repository variable, dev builds from `apps/desktop/.env.development.local` (staging). `apps/desktop/.env.example` shows the line.

### Fixed

- Holding a finger on a bar or a song opens its menu and leaves it open when you lift the finger. On a phone or tablet it closed again at once, or pressed what was under your finger.
- Turning a phone with a menu open keeps it open, and Back closes it instead of leaving the song.
- A held Enter that closes a window over Edit no longer opens and closes Details until you let go.
- The zoom keys do nothing in the Highway, which has no size. They changed the size of the page without showing it.
- Desktop app: a take is no longer lost when the disk is so full that not even its recovery copy fits. The app said that the audio was kept on disk when it wasn’t. Now the take waits with Save again, Export WAV and Discard, and closing the window or updating reminds you of it first.
- Desktop app: a take that didn’t fit on a full disk is no longer lost when you open Tracks and then restart the app. Its recovery copy now stays until the song’s list of takes really is stored with the take in it.
- Browser version: when you leave Tracks while the browser asks for the microphone and answer it later, a take you record meanwhile is no longer cut off and lost.
- The microphone no longer stays on when you leave Tracks before the input is open, or while a take is starting or being saved with Save again. Back in Tracks, the input opens again and its level shows.
- Desktop app: an audio input that is slow to open no longer cuts off a take that you record from another one, and the app always records from the input it shows. If the slow one holds things up, Record says so after 3 seconds.
- Browser version: Save again no longer lists a take twice when the song was loaded again since the first try. Deleting one of the two deleted both.
- Shared songs: a take you rename or move just as the song loads keeps its new name and place for the whole band. It could be sent back to the old one, and a take that was renamed on another device could get its old name back.
- Moving a take just as its song loads again is no longer lost, and Line up with the tab and its Undo leave alone what you change at that moment.
- Desktop app: a recovered take is no longer cut short, or left with only the part you punched in, when the disk was too full for its recovery copy but the take’s own audio was saved. The longer one is kept.
- Pressing Record right after a take during which you picked another input records from the picked one, not once more from the old one.
- Desktop app: an audio driver that hangs no longer keeps every other input from opening until you restart the app. After 15 seconds the next one opens, and the one that hung can’t cut off a take when it is done after all.
- Pressing Record and then going to Home or another song before the browser has its answer about the microphone no longer starts a take there, and the microphone goes off.
- Browser version: Line up with the tab, Test timing and writing a take as tab say in plain words when a part of them can’t be loaded, and the same button works once the connection is back.
- Record no longer hangs on “Starting” when a lost input comes back and the browser asks for the microphone again. Without an answer it stops after 3 seconds and says what it waits for.
- One of your own songs that is loaded twice in quick succession keeps its list of takes, also when a take is added, renamed or recovered just then. The change could undo itself, or take the place of the whole list.
- Browser version: when a take can’t be stored and another take is renamed or chosen at that moment, the list no longer names the new take without its audio. It waits under Save again, as always.
- Browser version: a recording that couldn’t be made into a take, and is kept with its count-in, is placed about where it was heard. It began a count-in too late.
- When the song doesn’t start and is counted in once more, stopping in that second count-in keeps what you played. It said that nothing was recorded, and the recording was gone in the desktop app.
- Play or Space pressed while a take starts no longer leaves the app recording while the song stands still. When the sound does stop, the recording ends by itself, says so, and keeps what was recorded.
- Two changes to a song’s takes at the same moment (a rename while a take is saved, for example) no longer undo each other.
- In Tracks, the notice about a take that isn’t saved is no longer hidden behind the lanes.
- Record pressed while the browser still asks for the microphone says what it waits for.
- A take that is stopped at once, or ended by a jump, another song or a lost input, is always kept, and when nothing of the song was played yet the message says so.
- A take recorded while another song is opening is saved with its own song.
- In Edit, Esc after a pop-up opened with the mouse drops what is selected before it closes the details.
- A failed save shows one Try again, not two. On an empty song the caret no longer covers the part’s flag.
- History, Song info and Tracks and tuning of a band’s song wait for the band’s connection in a window that says so. Close it, or go elsewhere, and nothing opens later on its own.
- Record works when Tracks was opened while the song was still loading, or when the next song has fewer tracks. It had no track to record on and did nothing until you picked one. While a song is still loading, Record says so.
- During a count-in the tab, the map and the time wait where the song starts. They ran ahead and jumped back.
- A damaged or oversized shared take is refused with a message instead of using up the computer’s memory.
- Browser version: a take that can't be saved because storage is full is no longer lost. It is kept while the tab is open, with Save again (after freeing space), Download WAV and Discard, and the browser asks before the tab closes. You are also warned before recording when the browser reports very little room.
- Sign-in mail: part of the day’s codes is kept for people who already have an account, so a rush of new addresses can’t stop everyone else from signing in.
- A damaged audio file that trips up the decoder no longer closes the app: the import of that file fails with a message and everything else keeps working. The setup download is about 1.5 MB larger.
- Your edits are harder to lose. When a song can't be saved (a full disk, or a browser out of space), the app says so and keeps your edits: opening another song asks first instead of dropping them, and they are saved once there is room. In the browser, edits made just before the tab closes are saved the next time you open it, two tabs editing one song keep both versions, and closing a tab while a take records asks first.
- Record no longer gives up at once ("playback stopped too soon") just after the song changed, for example when a bandmate’s change had just arrived.
- A loop cleared right after it was set, for example with Shift+L, no longer comes back.
- Adding or removing bars in a very long song, yours or a bandmate’s, holds up the app for less time.
- Recording take after take on one song no longer keeps every old take in memory until you open another song.
- Browser version: with hundreds of songs, renaming, removing or importing one, and starting the app, no longer freeze the page while the library is read.
- With cloud backup on, the browser version no longer says your songs are kept in this browser only.
- On a phone, the “You’re in the band” message goes when you open the library or lose the connection, instead of covering them.
- Edits that couldn’t be saved when you closed the app (a file held by another program, a slow drive) are saved at the next start. If there is no way to keep them, the window stays open once and says so.
- Desktop app: a settings file or other saved file that was damaged, or re-saved by an editor that adds a byte order mark, no longer gets silently replaced by defaults: the mark is ignored, and a copy named `.damaged` is kept of anything that still can't be read. Practice recorded right after a crash is no longer lost.
- Tags or a sound changed on the open song no longer go back to the old ones with the next edit.
- Changing the speed, loop or mix and opening another song right away no longer forgets the change.
- Library: a click in the middle of one of your songs opens it. The rename and share buttons that appear there took the click.
- Browser version: restoring a backup brings back a song's takes and backing tracks when the library already has the song without them. It used to skip the song as already there.
- When a song's list of takes or backing tracks can't be read, a new take or import no longer replaces the list, which lost the ones already there.
- In the browser with its storage full, songs open and bands connect as before.
- Renaming a song sticks: the next edit in the tab editor no longer undoes it, and in the browser version renaming a Fretline song renames the song itself, as the desktop app does, so exports, backups and shared copies carry the new title. The rename is a revision in the song's history.
- Browser version: a song you renamed with version 0.13.0 or earlier keeps its new name when you share it, export it as its own file, back it up or restore it, and a shared `.fretline` of one imports under the name you gave it. Before, the old name came back.
- First-run tips: they show on phones too, in words that fit a touch screen, and no longer say to press Space while the song is already playing (which paused it). Turning on Trainer or changing speed from the tips no longer makes the app stutter.
- The section bar says what a click does: it picks the part. The button beside Play then reads Loop Chorus (or whichever part) until looping is on. With a part picked but Loop off, Trainer says to turn on Loop.
- On a phone, Open a demo song (or tapping the song that is already open) closes the song list, so the tab is no longer left covered. Buttons in messages no longer spill over the edge.
- Pressing Space before the sounds have loaded says so, instead of showing the song as playing in silence. Longer messages stay up long enough to read.
- When the sounds can't be downloaded, the app says so and has a Try again button. It used to say "Loading sounds…" for good.
- Stop goes back to where you pressed Play again: it landed a few beats later each time, so new takes started at odd places. Pausing inside a repeated part stays in the same time through.
- Changing a track's sound while the song plays no longer stops playback: it keeps playing from the same place with the new sound.
- The Loop button keeps its width when a part is selected, so the speed and Trainer buttons no longer jump sideways.
- The score no longer gains a sideways scrollbar when it grows taller than the view at startup.
- Keyboard: after signing in, joining a band, adding a note, exporting or creating a song, the focus stays on something useful instead of getting lost. Pressing Record on a demo song now offers to make a copy that can hold recordings.
- Keyboard: Space and Enter press the button you have moved to (Space still plays after a mouse click and on the section bar), Escape closes the Mix, Tags and Practice stats panels and the library drawer, and the focus stays somewhere useful when a panel or button goes away.
- Hints inside empty text boxes and the record dots in Tracks are easier to see, in both themes. Radio buttons and tick boxes use the app's colour.
- Accessibility: the light theme's accent (buttons, links, selected items) is darker, so its text reaches 4.5:1 contrast. The score and the Tracks timeline can be reached and scrolled with the keyboard.
- Screen readers: the tab has a text description (track, tuning, bar, section and the notes in the bar) instead of loose numbers; playing, looping, speed, recording and save failures are announced; messages are read reliably; and the mute and solo buttons in Tracks say which track.
- Easier to read and calmer: the chosen interval in Harmonize (dark theme) and text boxes in the editor's properties have enough contrast, and the blinking record dot holds still with reduced motion.
- A damaged Guitar Pro, MusicXML or alphaTex file that asks for millions of repeats or beats is refused at import. It could freeze the app, and freeze it again at every start.
- A damaged MusicXML or alphaTex file with an absurd number of strings, note length, fret, bend or tempo is refused with a message instead of freezing the app.
- Songs with a tuning below C0 are refused (they could never be opened), a whammy point with a tiny fraction now opens, and messages about damaged song files say what is missing in plain words.
- Exporting an imported Guitar Pro file now offers the file itself first. MIDI used to be preselected, which loses the tab.
- Clearer messages when a file can't be imported, the microphone is refused, a demo is recorded over, or a window can't be opened: each says what to do next.
- Import (Guitar Pro, MusicXML): a part played again after a repeat or jump back keeps its own time signature and tempo. Before, it took them from the part played before it, so some files with a repeat over a time signature change would not import, and a part after a tempo change inside a repeat played at the wrong tempo.
- Converting a Guitar Pro file for editing: right-hand taps are no longer lost, piano, string and pad tracks come in as keys instead of guitar tab, and keys tracks keep their chord names.
- A marker on a bar where the first track is silent shows in the tab.
- Song length and bar tempos (validation summary, MCP song review) for a song whose opening part repeats with a tempo change inside it: the repeat now starts at the song's tempo again, as playback does, instead of carrying the changed tempo on.
- MusicXML imports: titles, artists and track names keep ordinary spaces (they came in as no-break spaces, so searching the library for the title didn't find the song).
- Import notes read correctly for one item ("1 bar … was padded", not "were").
- Browser version: an Ogg backing clip the browser can't decode (Safari) says so instead of calling the file damaged, and a browser without raw-deflate decompression gets an update-your-browser message for compressed zip files.
- FLAC export could write files far larger than the WAV for loud 24-bit stems; it now uses the app's own encoder instead of `flacenc`.
- Tab editor: an edit that changes nothing (typing the same fret again, Transpose by 0, setting a value to what it already was) no longer adds a step that Ctrl+Z seems to skip, re-renders the score, saves a new revision or sends an edit to the band room.
- Recording: messages no longer cover the recording strip and its Stop button, the strip is readable in the light theme, and the message after a take has a button that shows it in Tracks. A take's panel no longer slides over the transport while recording, and "Take saved" isn't red.
- Recording: a dropout (the input falling behind or a driver discontinuity) no longer shifts the rest of a take early; the lost time is filled with silence. Interfaces that only offer 24-bit samples or no default format open, devices without a usable default format are listed, an input whose id changed (another USB port) is found again by its name with its latency offset, and a take that finished after the song was switched no longer replaces that song's other takes.
- Recording: pressing Record right after stopping a take could pause playback instead of starting it, then throw the new take away ("playback stopped too soon") or record it without the song playing. It happened when the player was slow to report the stop, as on a busy computer.
- A backing track that can't be decoded is tried once, instead of again and again while the song is open.
- A desktop backing track whose header gives a sample rate of zero is refused instead of closing the app.
- A damaged take download or practice stats file no longer uses up the memory or breaks the stats panel; a section named like a programming object (“constructor”) no longer does either.
- Shared songs: with several bandmates typing in a long song, the tab no longer falls further and further behind. Edits that arrive while the score is being drawn are shown together in the next drawing, so with five people in a 300-bar song an edit is on screen in about half a second (it could take 20 seconds).
- Shared songs: a very long song (about 1000 bars with 8 tracks) opens for bandmates, instead of "This song does not pass validation."
- Shared songs: a very fast burst of edits is no longer partly held back until the next reconnect. What the server turned away goes again by itself a moment later, in the same order.
- Shared songs: a change too big for the server to store, such as deleting most of a very long song at once or undoing that, is now refused with a message that says to make it in smaller parts. Before, it looked done on your screen but never reached the band.
- Shared songs: when the app had to catch up with the room (it noticed it had missed an edit), it kept showing "online" until the old connection finished closing, about 10 seconds. Meanwhile your edits waited unsent, bandmates saw you as offline, and their carets didn't reach you. It now goes offline at once and reconnects, as after a dropped connection.
- Shared songs: undo and redo no longer write over what someone else, or your other device, changed in the same place, also when that change hadn’t reached you yet; a message says what stayed. Redo could bring your old note back over a bandmate’s newer one.
- Shared songs: a connection that died without saying so (a laptop asleep for an hour, a router that dropped it) is noticed within a minute and replaced, instead of showing an old version of the song as online. When your device loses its network, the app says so at once and stops taking edits, and it reconnects as soon as the network is back.
- Shared songs: edits typed just before the connection dropped are no longer lost when you open another song before it is back; they are sent when it returns.
- Shared songs: undo and redo no longer write over a bandmate's change that was still on its way to you when you pressed it.
- A damaged shared song is opened with the broken values left out or put right, instead of not opening.
- Takes whose name has letters outside Western European ones, curly quotes or emoji can be shared with the band. They used to fail with "Can’t reach the sync server".
- Removing someone from a band also ends its open invite links, so they can't come straight back with one. Make a new link for anyone still to join.
- Shared songs: when the owner removes one song, only that song goes for the band, not every song in it, and the question says so. Leaving a band takes all its songs from your list at once.
- Shared songs: a copy you make, and the copy you keep when you leave the band or a song is taken out of it, has your last edits, and the takes and backing tracks on your computer. A song you share takes its backing tracks along, and your own copy stays if they or the takes can't be copied.
- Share a song you don't have open: it no longer says that only its own songs can be shared.
- The Claude server (MCP) installs itself again at the next start when the app was closed or the computer lost power in the middle of replacing it.
- Updates (Windows app): **Update and restart** now saves unsaved edits, practice time and settings before the installer closes the app, and waits while a take is recording. A download that fails or stalls says so and can be tried again, and a download host that is down gives way to the next.
- Joining a band on a phone: the message after joining says what a phone can do (play, leave a note) instead of pointing at buttons it doesn't have. The band's notes are in the phone's ⋮ menu, and the invitation says that editing needs a tablet or a computer.
- Text boxes for emails, keys and notes have the same background and readable text as the others, in both themes.
- After buying Pro or Bands, the app keeps looking for the purchase for a minute when you come back to it, instead of saying at once that there is none. Looking in on the app while you pay is fine too.
- Updates: an installer is accepted only when its signature names the same version the update announced, as extra protection against a tampered download server.
- Buying Pro or Bands just after signing in can no longer be undone on screen by an older answer from the server arriving late.
- Pro stays on when Windows Credential Manager can't be read at a start, and when the server signs with a newer key than your version of the app knows.
- Restore purchase no longer says "No purchase found" when the purchase is there but this version of the app can't check its signature; it says to update the app.
- Cloud backup: when the songs on a device vanished all at once (cleared storage), their copies could still be deleted from the backup later, once enough new songs had been added. They now stay until you delete them. Songs are also no longer doubled when another account was signed in on the device in between.
- Cloud backup: two devices saving the same song at the same moment keep both versions, instead of one replacing the other without a word. Uploads sent at once stay inside your space, and a take that arrives after its song was deleted is no longer kept.
- Download my data also lists a pending sign-in code, Polar customer ids, a recording quota set by support, and in each room the signed-in devices and the invite links you made.
- Sync server: deleting a room, or an account that owns one (Settings → Account and plan → Delete account, or the admin tools), failed with "Something went wrong" since the daily upkeep was added; and a call to a room that was just deleted answered the same instead of saying the room is gone.
- Sync server: deleting an account also removes its recording quota, the counters that carried its id and the invite links it made, and leaves any room joined or shared while the deletion ran. Restoring a room from a backup takes a deleted account's member out again when the room keeps an owner with an account, and never deletes the room.
- Sync server: a purchase event that arrives after an account was deleted no longer stores its email address again.
- Sync server: it answers when an app closes its connection, so the connection is closed at once. Before, the browser waited about 10 seconds for the answer and then counted it as a lost connection.
- Sync server with accounts: shared takes downloaded from the server came back corrupted (binary audio was read as text on its way through the room gate). They now pass through untouched, without holding the whole file in memory.
- Sync server: a room that didn't change is copied to the backups weekly, as intended, not every day. Handing a room over or a rename of the same length now counts as a change.
- Sync server: someone removed from a band can no longer use up its limits for invites, shared takes and old versions for the rest of the day.
- Escape on a question inside Settings or the invite window (turn off cloud backup, delete a copy, delete the account, remove a bandmate, make a new owner) closes the question, not the whole window.
- Sharing a song with a band whose Bands has ended says so before you press the button.
- Desktop app: closing the window while edits to a shared song haven't reached the band says so once; closing again leaves.
- Browser version: closing or reloading the tab now asks first while edits to a shared song haven't reached the band, instead of dropping them. Restoring a file that isn't a backup says so in plain words.

### Removed

- macOS and Linux desktop builds, for now. 0.13.0 is the last release with them. Use the browser version on those platforms.
- The optional guitar note model (guitar-fl) for Transcribe to tab, and its option in Settings > General > Experimental. Its training data only allows non-commercial use. Transcription uses the built-in Basic Pitch model again; a downloaded copy of the guitar model is deleted when the app next starts.

## [0.13.0] - 2026-12-19

Backing tracks, and the player is now split into Play, Edit and Tracks modes.

### Added

- Backing tracks: import audio clips (decoded and stored with the song), play them in sync with the song, line them up with the tab in the Tracks mode, and get a Backing stem and a mix in WAV export. Works in the browser build too.
- `.fretline` bundles carry the song's backing clips (audio byte for byte); a checkbox on Share leaves them out. Bundle import streams takes and clips to disk instead of reading each file whole.
- Tracks mode lists every song track with its mixer controls, a Synth button and its takes. Selecting a take opens an inspector: play, rename, nudge offset, Auto-align, Use for new takes, Transcribe to tab (Experimental), Export, Delete. Ctrl+Z undoes take changes made there.
- Record from Play or Tracks (Input popover), a Mix popover, a backing clip can be used as a take, and a take can be copied to the clips.
- Edit mode: the caret is remembered per track, Ctrl+PageUp/PageDown cycle the edited track, leaving Edit and coming back keeps caret and undo, and Only this track solos the edited track while editing.
- Ctrl+1/2/3 switch between Play, Edit and Tracks; E returns to the track last edited.

### Changed

- Edit is its own mode and shows only the track chosen from the Edit tab's menu, so it never changes which tracks Play shows. Esc no longer leaves a mode.
- The toolbar's Tracks button is now Track setup, and the dialog no longer has an edit-track choice.

### Fixed

- Custom bends and whammy with 3 or 4 points play every point. A bend up then hold, like `[[0, 0], [30, 4], [60, 4]]`, used to glide across the whole note and sound flat.
- MCP `patch_song`: a `test` op on an object no longer fails when only the key order differs from the song.
- Removing the track being edited moves the caret to the track in its place, with a toast, instead of throwing.

### Notes

- Reinstall the Fretline extension in Claude Desktop (Settings → Claude → Install in Claude Desktop) to get the `patch_song` fix.

## [0.12.0] - 2026-12-17

Multi-select techniques, shared-song edit fixes, and a +N badge for shared participants.

### Changed

- Techniques toggle across the whole selection in Edit mode, and palm mute and let ring follow the whole beat.
- Offline members of a shared song collapse into a +N badge in the library row.

### Fixed

- Shared songs: Claude's edits that add bars are no longer dropped, and the outcome is reported. Reinstall the Fretline extension in Claude Desktop (Settings → Claude → Install in Claude Desktop) to get this fix.

## [0.11.0] - 2026-12-16

Right-click menus, pan and reverb in the mixer, and 5-string bass.

### Added

- 4/5-string bass toggle in the New song and Tracks dialogs, plus 5-string presets (Eb, Drop A, High C). Switching keeps the tuning family.

- Right-click menus in the library (song rows and the list background), opened with right-click, the Menu key, Shift+F10 or a long press. Shift+right-click and text fields keep the native menu.
- Right-click menus in Edit mode: on a note or selection (cut, copy, paste, transpose, length, techniques, bend, delete, properties, loop, play from here, Ask Claude, Harmonize) and a Bar submenu (insert, duplicate, delete, select, tempo/meter/marker, loop). The Menu key opens it at the caret. Right-clicking inside a selection keeps it.
- Library rows: Edit tags… (per-song tags, no history entry) and Show in folder (desktop).
- Shift+L clears the loop, Ctrl+Shift+D duplicates the bar in Edit mode, and each take in the Record panel has an export button (one WAV lined up with the song).
- Pan per track in Tracks (double-click centres). Works for synth tracks, drums and recorded takes, on both audio engines, and in exported audio.
- Song reverb in Tracks, kept with the song. Settings > Audio > Reverb (now "Default reverb") is the default for songs that don't set their own.
- Reverb amount per track in Tracks. Recorded takes, the experimental engine and exports use it; with the standard engine synth tracks share one reverb in playback (the sliders say so).
- Claude's `set_mixer` sets pan, per-track reverb and the song's reverb; `get_app_status` reports them.

### Changed

- Exported mixes now include the reverb you hear (stems stay dry).
- Controls are grouped into labelled clusters, and the app has a logo and favicon. The clipped Take badge is fixed.

### Fixed

- Web: recording no longer fails with "Couldn't open the input: The object can not be found here." when the saved input is gone; it falls back to the default input (and says so), refreshes the device list with names after permission is granted, and shows a clear message for a blocked, missing or busy microphone.

## [0.10.1] - 2026-12-13

Warns when Claude Desktop's Fretline extension is out of date, and recording on drum tracks.

### Changed

- Settings now warns when the Fretline extension installed in Claude Desktop is older than the app, and a toast says so at startup. To get the new warning, reinstall the extension once (Settings → Claude → Install in Claude Desktop).
- `get_app_status` reports the extension and app versions, and the error for an unknown shared-song id is clearer.
- Recording: you can now record takes on drum tracks too (a custom backing track, for example). The tuner and Transcribe to tab are hidden for drums, since they need pitched notes.

## [0.10.0] - 2026-12-13

Live shared songs you edit together with other people, and an experimental Harmonize feature that writes a harmony line for you.

### Added

- Shared songs: a Shared songs group in the library. Share a song and edit it live with others, with name-labelled carets, history, members and privacy controls, notes on bars, and shared takes. Claude can edit the open shared song through the MCP tools. Shared songs sync through a server you run yourself (apps/sync, Cloudflare); its address is set by you in Settings, nothing is built into the app, so the group stays unused until you add one.
- Harmonize (experimental): the app works out the key, scale and chords of each section, and the Harmonize dialog in the tab editor writes a harmony line to a new or existing track. Claude gets `analyze_harmony` and `harmonize` MCP tools and an add_part prompt for writing backing parts.

## [0.9.0] - 2026-12-12

A stage view for practising from the guitar, tablet and phone layouts, undo for deleted takes, and a faster tab editor.

### Added

- Practice mode stage view: large fret numbers you can read from the guitar, beat lights that follow playback, and a big visual count-in. Zooming by hand works on stage, with a Fit button to return to the fitted size; leaving practice mode restores the song's own zoom.
- Tablet and phone layouts. Below 1100px the library opens as a drawer, the Record panel as a sheet and Tracks from the bottom; the transport wraps to two rows, dialogs fit the screen and touch targets are at least 44px. Phones get a reduced player (score, section bar, play, stop, loop and speed) with the rest in an overflow menu. Editing needs a tablet or computer.
- Deleting a recorded take can be undone from the toast. The audio is only removed once the toast expires or the app closes.
- Tab editor: click the fretboard to enter notes; hover box and drag-select on the score; an optional Insert mode; hear each beat as you type it, and Alt+←/→ to step and listen; the note length carries forward (Next length pen); → on the song's last beat adds a bar; a bend type picker; notes a rhythm edit removes flash briefly; key hints on an empty song; the editor's keys in F1 and its commands in Ctrl+K.

### Changed

- Edit on an example song now edits a copy, so the example stays as it was.

## [0.8.0] - 2026-12-11

New views (fretboard, highway), Claude can control playback and the mix, and transcription gets a lot better, behind an experimental switch.

### Added

- Transcription (experimental): a better string and fret choice (fewer wide stretches, chord shapes that keep strings together, open strings that no longer let a line jump positions, one fingering for repeated passages); delay-pedal echoes are dropped; bends (with release) and vibrato are read from each note's pitch contour; and a tuning check notices a take that sounds shifted from the tab (half or whole step down, capo) and offers to transcribe for that tuning.
- Transcription (experimental, desktop): an optional, more accurate guitar note model (guitar-fl, MIT, trained on non-commercial data) that you download from Settings > General > Experimental. It is checked by SHA-256, resumes interrupted downloads and runs locally. Basic Pitch stays the default.
- Browser build: recording takes and the tuner, transcribing takes to tab, and downloading the better sound pack (kept in IndexedDB) all work in the browser.
- Song info in the tab editor (Info button): edit title, artist, description, starting tempo and time signature, each undoable. Tracks dialog: a Custom… tuning option with one pitch field per string.
- Accessibility pass: the system's reduce-motion preference now counts like the setting, and with it the Strip view follows playback a page at a time instead of scrolling continuously. A Skip to score link is the first Tab stop. The zoom control no longer dims its label below AA contrast. axe-core checks run in CI over the main screen, fretboard, highway and Settings in both themes.
- Fretboard panel (F, or Settings > General > Views): a neck under the score showing the notes at the cursor as filled circles in the string's colour with the fret number, and the next notes as hollow circles. Chords are joined by a faint bar. The fret window follows the section being played. "Player's view" puts the lowest string on top.
- Claude can now control playback and the mix: `control_playback` (play/pause, seek, speed, loop range, metronome, count-in, speed trainer), `set_mixer` (mute, solo, volume per track) and `list_takes` (your recorded takes per track). `get_app_status` reports the speed, loop, metronome, trainer and mixer tracks.

### Changed

- Transcribe to tab is now an experimental setting (Settings > General > Experimental), off by default. While off, the button, preview and the web model download are hidden or never run.
- Settings > General > Views > String colours in the tab: fret numbers take their string's colour, the same colours as the fretboard and highway. Each colour is moved just far enough toward the text colour to read at 4.5:1 on the current theme (yellow on the light theme, blue on the dark one).
- Highway view (WebGL2): notes travel toward a strike line, one lane per string in the string's colour, with the fret number on each. Choose it next to Page and Strip, or cycle with V. Bar and beat lines mark the time.

## [0.7.0] - 2026-12-10

### Added

- A web version of the app is deployed to GitHub Pages from main (the browser build: no recording, no MCP bridge, no updater; songs stay in the browser).
- Record panel: **Transcribe to tab** on a take makes a new song with a rough draft tab of what you played and opens it in the editor. Runs locally (Spotify's Basic Pitch model, Apache-2.0). Best on single notes with a clean patch. It filters out most of the notes Basic Pitch adds that weren't played (overtones, ringing notes picked up again, muted-string and fret noise, notes below the take's playing level), and honours the track's capo. Before the draft is made it shows how many notes Strict, Normal and Loose find, and it can use the track's tab as a guide: notes that match the tab are kept even when faint and keep its strings.
- Record panel: a tuner under the input meter. It shows the note, the nearest string of the track's tuning and how many cents off it is.
- Settings > General > Exports > Export format: export recordings as FLAC (lossless, 24-bit) instead of WAV. WAV stays the default.
- Settings > Audio > Compressor: an optional gentle compressor on the whole mix, off by default.
- Settings > Audio > Muted guitar sound: palm-muted and dead notes on guitar tracks use the muted-guitar sound (GM 28), off by default.

### Fixed

- The welcome dialog no longer opens on every launch after you close it. The app saved that it was closed but never read it back.

## [0.6.2] - 2026-12-09

Fixes sharing and exporting songs with many takes.

### Fixed

- Sharing a song with many recorded takes crashed the app to a black screen. The bundle is now written by the app's native side straight from the files on disk, so its size no longer matters for memory, and a failure shows a message instead.
- Export WAV used memory for every track at once; it now handles one track at a time, so songs with many tracks export without crashing.

### Changed

- The Share dialog lists the song's takes with their sizes and the total. By default only the active take of each track is included; All, None or any single take is one click away.

## [0.6.1] - 2026-12-09

The tab editor is on by default, you can choose the export folder, and songs can be shared as one file with their takes.

### Added

- **Share a song as one file**: Library → ⇪ Share saves a `.fretline` bundle (the song plus, optionally, its recorded takes and offsets) to the export folder. Importing a `.fretline` adds it as a new song with its takes.
- **Double-click a `.fretline`** to import it into Fretline, also while the app is running. Fretline now runs as a single instance: launching it again focuses the open window.
- **Export folder setting**: Settings → General → Exports chooses where recording exports go (default `Downloads\Fretline`). Exports and Open folder both use it.

### Changed

- The tab editor is on by default. Settings → General → Editor turns it off. If you had saved the setting as off, it stays off.

### Fixed

- Open folder after an export opened Documents instead of the export folder.
- The song position is kept when an edit re-renders the score.

## [0.6.0] - 2026-12-09

Recording: play along with a song and capture your guitar in the app.

> Recording is untested on real hardware: it still needs verifying with a Line 6 G2X. The tab editor is still a preview, off by default (Settings → General → Experimental → Tab editor).

### Added

- **Recording**: native audio capture from your input device, with a Record panel beside the score (hideable while recording).
- **Takes**: each recording is saved as a take that replaces the synth part for its track on playback.
- **Punch-in**: re-record just a selected range of a take.
- **WAV export** of a recording.

### Fixed

- Horizontal-view scrolling and the view jumping after edits in the editor.
- Looping is only enabled when you toggle it explicitly, never automatically.
- The Record panel layout.

## [0.5.0] - 2026-12-07

The tab editor is complete. It is still a preview, off by default: Settings → General → Experimental → Tab editor.

### Added

- Editor toolbar and status line: note lengths, rests, ties, bends and techniques as buttons; the caret's bar, beat, string and fret; the song's warnings (click one to jump to it); save state.
- **New song** (Ctrl+N, or + next to Import): a blank guitar or bass song that opens in the editor.
- **Inspector** (Enter or Props): beat (chord, pick direction, tremolo, dynamic, text), bar (tempo, time signature, marker; insert, duplicate, delete) and section (rename, repeats, move, add, play again, duplicate, make unique, remove).
- **Tracks** dialog: add or remove guitar and bass tracks, rename, retune (keep frets or keep pitches), capo, and switch which track you edit. Mixer settings follow their track.
- **Selection**: Shift+arrows, Shift+click or Ctrl+A; copy, cut, paste and duplicate (Ctrl+C/X/V/D), Delete clears; pastes into other songs too.
- **Transpose** the selection or note with Ctrl+↑/↓ (Ctrl+Shift for an octave), move notes to the next string at the same pitch with Alt+↑/↓, and loop the selection with Ctrl+L.
- **History** (Ctrl+Shift+H): every revision of a song with who wrote it; restore any of them. After Claude changes the song you have open, the toast offers **Undo**.
- Claude co-editing: Claude sees that you're editing and waits while you have unsaved edits; the new `get_selection` tool lets Claude read the beats you've selected, and **Ask Claude** (Ctrl+Shift+C) copies a prompt about your selection to paste into Claude.

### Changed

- Saved songs are compacted: repeated identical beats are stored once with a count.
- Songs record who changed them last (you or Claude).

## [0.4.3] - 2026-12-07

### Added

- Tab editor (preview, off by default): turn it on in Settings → General → Experimental, then press **E** or **Edit** on a Song JSON song. Edit guitar and bass tabs with the keyboard or a click: frets, techniques, note lengths, ties, undo and redo. Edits save automatically, and each editing session adds one entry to the song's history. **Space** plays from the caret. If Claude changes the song while you edit, your unsaved edits are kept.
- New audio engine (experimental, off by default): Settings → Audio → Experimental switches playback to SpessaSynth, which allows per-track effects. The first one is an amp sim that plays distortion and overdrive tracks as a clean guitar through an amp and cabinet.

### Changed

- The README describes the current app and has new screenshots.
- Settings → Claude always opens the downloaded `fretline.mcpb` with Claude Desktop. If the install dialog doesn't appear, it says why and offers a manual way to install.
- The Windows installer uses the Fretline icon.

## [0.4.2] - 2026-12-06

### Added

- A welcome dialog on first launch that walks through connecting Claude Desktop and downloading better sounds.

## [0.4.1] - 2026-12-06

### Changed

- Settings is reorganised into sidebar sections (General, Audio, Practice, Claude, Shortcuts, Updates) instead of one long scroll, and reopens on the section you used last. On/off settings are switches, two-way choices are buttons, sounds are a list with their own Download and Remove buttons, the latency calibrator sits behind **Calibrate…**, speed trainer defaults read as one sentence, and the manual Claude Desktop config is under **Advanced**. "Display" is now **General**, and the default view says "Strip" like the top bar.

### Added

- Shortcuts settings: a filter box and **Reset all**, with shortcuts grouped like the cheat sheet.
- A setup guide (`docs/setup-guide.md`) for connecting Claude Desktop and installing better sounds.

## [0.4.0] - 2026-12-06

### Added

- Better sounds: Settings → Audio can download GeneralUser GS (31 MB), a fuller General MIDI SoundFont, or add your own `.sf2`/`.sf3`. The installer still ships only the small built-in bank.
- Reverb: Settings → Audio → Reverb adds room to the whole mix. Off by default.
- Claude can change the reverb and switch SoundFonts with the new `set_sound` MCP tool, and `get_app_status` reports the sound settings. The server instructions point Claude at the per-track instrument presets.
- Pick each track's sound in the Tracks popover: seven guitar tones (distortion, overdrive, clean, jazz, muted, steel acoustic, nylon), six basses and six keys/synth sounds. Fretline songs store the choice in the song file, so it carries over when the song is shared; imported files remember it per song.
- New Song JSON instrument presets for Claude: `nylon_guitar`, `jazz_guitar`, `acoustic_bass`, `fretless_bass`, `slap_bass`, `synth_bass`, `electric_piano`, `synth_lead`. Older Fretline versions reject songs that use them.

## [0.3.2] - 2026-12-06

### Fixed

- The Tracks popover no longer shows a horizontal scrollbar.

## [0.3.1] - 2026-12-06

### Changed

- UI redesign: a new top bar and a dock with a section timeline, a tags dropdown and cleaner rows in the library, and a Tracks popover (`X`) that replaces the always-visible mixer bar.

### Fixed

- The playback cursor no longer jumps from beat to beat after bar 1.

## [0.3.0] - 2026-12-06

### Added

- MCP tool `critique_song`: after `create_song`, Claude critiques its own song as a producer (hook, groove, shape) from the text tab and rhythm grids, then revises it. Eval scripts `critic.ts` and `pairwise.ts`.

### Changed

- `review_song` and `critique_song` return text only, because Claude Code shows `structuredContent` instead of the text when both are set.

## [0.2.0] - 2026-12-06

First release with in-app updates: 0.1.0 has no updater, so install 0.2.0 by hand once; later versions arrive from within the app.

### Added

- In-app updates (Tauri updater): signed installers and `latest.json` on each release, a banner with Update and restart / Later / Skip, Settings → Updates.
- README with install, Claude connection, song format overview and screenshots.
- Pull request template and changelog.
- macOS (universal `.dmg`, macOS 11+) and Linux (`.AppImage`, `.deb`) builds in CI and releases, with in-app updates for the macOS app and the AppImage. They are unsigned and have had little hands-on testing.
- Song-quality eval for Claude-written songs (`packages/mcp-server/eval`): headless Claude Code runs, heuristic scoring and a blind LLM judge.
- Validator warnings `W110` (chord symbol doesn't match the notes) and `W112` (vibrato or bend on an open string); `W108` also flags more than two hand-played drum pieces at once.
- Bass tunings matching every guitar tuning preset, listed in the format spec.
- MCP tool `review_song`: a draft or saved song as rhythm grids per bar and track, the guitar's top line and bass by name, section facts and flags (kick lock, bass vs chords, repeats, chorus lift, fills, subdivision, ending).

### Changed

- Authoring guide: rules for drums, bass, guitar parts, arrangement, exercises and a pre-save checklist, from problems the eval found.
- `create_song` and the write tools list warnings with a fix hint in their text result.
- `W104` no longer reports pull-offs written with `h`.
- Authoring guide round 2: write the hook first, melody-first fingerpicking, a chorus-lift recipe, drums on the guitar's subdivision, descriptions that match the notes.

## [0.1.0] - 2026-12-04

First public release.

### Added

- Desktop practice player (Tauri 2 + Svelte 5) rendering tabs with alphaTab and playing them through a SoundFont synth: multi-track mute / solo / volume, tempo from 12.5 % to 200 % without pitch change, A-B and section looping, count-in, metronome.
- Practice tools: speed trainer, per-song practice stats and grading, stats panel.
- Fretline Song JSON v1: schema, strict validator with machine-readable errors, section/pattern/arrangement expansion and conversion to alphaTex (`packages/song-core`).
- MCP server (`packages/mcp-server`) so Claude can create, validate, update, list and open songs and read practice stats.
- Settings → Claude: installs the MCP server as a Claude Desktop extension (`fretline.mcpb`) or a standalone binary for Claude Code, downloaded from the matching GitHub release and checked against `SHA256SUMS`.
- Library with Claude-authored and user songs; file watching picks up songs written by the MCP server.
- Performance benchmarks and a CI regression gate.

### Notes

- Windows x64 only. Installers and binaries are not code-signed, so SmartScreen warns on first run.

[Unreleased]: https://github.com/VilleJokinen/fretline/compare/v0.13.0...HEAD
[0.13.0]: https://github.com/VilleJokinen/fretline/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/VilleJokinen/fretline/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/VilleJokinen/fretline/compare/v0.10.1...v0.11.0
[0.9.0]: https://github.com/VilleJokinen/fretline/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/VilleJokinen/fretline/compare/v0.7.0...v0.8.0
[0.5.0]: https://github.com/VilleJokinen/fretline/compare/v0.4.3...v0.5.0
[0.4.3]: https://github.com/VilleJokinen/fretline/compare/v0.4.2...v0.4.3
[0.4.2]: https://github.com/VilleJokinen/fretline/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/VilleJokinen/fretline/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/VilleJokinen/fretline/compare/v0.3.2...v0.4.0
[0.3.2]: https://github.com/VilleJokinen/fretline/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/VilleJokinen/fretline/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/VilleJokinen/fretline/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/VilleJokinen/fretline/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/VilleJokinen/fretline/releases/tag/v0.1.0
